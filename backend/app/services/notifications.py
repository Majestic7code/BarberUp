import logging
import smtplib
from datetime import timedelta
from email.message import EmailMessage

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutils import utc_naive_to_local, utcnow
from app.db.models import (
    Appointment,
    Customer,
    Notification,
    Professional,
    Service,
    Tenant,
    TenantMember,
    User,
)

logger = logging.getLogger("barbaflow.notifications")

EVENT_TITLES = {
    "booking_created": "Agendamento recebido",
    "booking_confirmed": "Agendamento confirmado",
    "booking_cancelled": "Agendamento cancelado",
    "booking_rescheduled": "Horário alterado",
    "booking_reminder": "Lembrete de atendimento",
    "new_appointment": "Novo agendamento",
}

# Eventos transacionais são enviados por e-mail mesmo sem consentimento de marketing.
TRANSACTIONAL_EVENTS = {"booking_confirmed", "booking_cancelled", "booking_rescheduled", "password_reset"}


def enqueue_notification(
    db: Session,
    *,
    tenant_id: int | None,
    type: str,
    channel: str,
    recipient: str,
    subject: str | None,
    body: str,
    appointment_id: int | None = None,
    user_id: int | None = None,
) -> Notification:
    """Registra uma notificação na fila (e-mail SMTP) ou como item in-app.

    Nada é marcado como enviado sem um envio real: sem SMTP configurado o
    registro nasce como ``not_configured``. Itens in-app são persistidos
    independentemente do SMTP e ficam disponíveis na central do usuário.
    """
    if channel == "email":
        notification = Notification(
            tenant_id=tenant_id,
            user_id=user_id,
            appointment_id=appointment_id,
            type=type,
            channel="email",
            recipient=recipient,
            subject=subject,
            body=body,
            status="pending" if settings.smtp_enabled else "not_configured",
            provider="smtp",
            next_attempt_at=utcnow() if settings.smtp_enabled else None,
        )
    else:
        now = utcnow()
        notification = Notification(
            tenant_id=tenant_id,
            user_id=user_id,
            appointment_id=appointment_id,
            type=type,
            channel="in_app",
            recipient=recipient,
            subject=subject,
            body=body,
            status="delivered",
            provider="in_app",
            sent_at=now,
        )
    db.add(notification)
    return notification


def _create_in_app(
    db: Session,
    *,
    tenant_id: int | None,
    user_id: int,
    type: str,
    recipient: str,
    subject: str | None,
    body: str,
    appointment_id: int | None = None,
) -> Notification:
    return enqueue_notification(
        db,
        tenant_id=tenant_id,
        user_id=user_id,
        type=type,
        channel="in_app",
        recipient=recipient[:200] or f"user:{user_id}",
        subject=subject,
        body=body,
        appointment_id=appointment_id,
    )


def _describe_appointment(db: Session, appointment: Appointment) -> tuple[str, str, str, str]:
    customer = db.get(Customer, appointment.customer_id)
    service = db.get(Service, appointment.service_id)
    professional = db.get(Professional, appointment.professional_id)
    tenant = db.get(Tenant, appointment.tenant_id)
    local_start = utc_naive_to_local(appointment.start_at, tenant.timezone if tenant else None)
    when = local_start.strftime("%d/%m/%Y às %H:%M")
    return (
        when,
        service.name if service else "Serviço",
        professional.name if professional else "Profissional",
        customer.name if customer else "Cliente",
    )


def _build_message(db: Session, appointment: Appointment, event: str) -> tuple[str, str]:
    when, service_name, professional_name, customer_name = _describe_appointment(db, appointment)
    tenant = db.get(Tenant, appointment.tenant_id)
    shop = tenant.name if tenant else "BarbaFlow"
    formatted = {
        "booking_created": f"Olá, {customer_name}! Seu agendamento na {shop} foi recebido para {when} — {service_name} com {professional_name}. Código: {appointment.reference}.",
        "booking_confirmed": f"Olá, {customer_name}! Seu agendamento na {shop} está confirmado para {when} — {service_name} com {professional_name}. Código: {appointment.reference}.",
        "booking_cancelled": f"Olá, {customer_name}. Seu agendamento de {when} na {shop} foi cancelado. Código: {appointment.reference}.",
        "booking_rescheduled": f"Olá, {customer_name}! Seu agendamento na {shop} foi reagendado para {when} — {service_name} com {professional_name}. Código: {appointment.reference}.",
        "booking_reminder": f"Lembrete: {customer_name}, seu atendimento na {shop} é {when} — {service_name} com {professional_name}. Código: {appointment.reference}.",
    }
    if event == "new_appointment":
        return (
            f"Novo agendamento: {customer_name} — {service_name} com {professional_name}, {when}. Código {appointment.reference}.",
            f"Novo agendamento — {shop}",
        )
    subject_map = {
        "booking_created": "Agendamento recebido",
        "booking_confirmed": "Agendamento confirmado",
        "booking_cancelled": "Agendamento cancelado",
        "booking_rescheduled": "Horário alterado",
        "booking_reminder": "Lembrete de atendimento",
    }
    return formatted.get(event, formatted["booking_created"]), subject_map.get(event, "BarbaFlow")


def _tenant_staff(db: Session, tenant_id: int) -> list[User]:
    return list(
        db.scalars(
            select(User)
            .join(TenantMember, TenantMember.user_id == User.id)
            .where(
                TenantMember.tenant_id == tenant_id,
                TenantMember.is_active.is_(True),
                TenantMember.role.in_(("owner", "manager", "barber")),
                User.is_active.is_(True),
            )
            .distinct()
            .order_by(User.id)
        ).all()
    )


def notify_event(db: Session, tenant: Tenant, appointment: Appointment, event: str) -> list[Notification]:
    created: list[Notification] = []
    body, subject = _build_message(db, appointment, event)
    customer = db.get(Customer, appointment.customer_id)

    if event == "new_appointment":
        # Alerta in-app para toda a equipe ativa da barbearia (dono, gerente e barbeiros).
        for staff in _tenant_staff(db, tenant.id):
            created.append(
                _create_in_app(
                    db,
                    tenant_id=tenant.id,
                    user_id=staff.id,
                    type=event,
                    recipient=staff.email,
                    subject=subject,
                    body=body,
                    appointment_id=appointment.id,
                )
            )
        if tenant.email:
            created.append(
                enqueue_notification(
                    db,
                    tenant_id=tenant.id,
                    type=event,
                    channel="email",
                    recipient=tenant.email,
                    subject=subject,
                    body=body,
                    appointment_id=appointment.id,
                )
            )
        return created

    if not customer:
        return created

    customer_user_id: int | None = None
    if customer.user_id is not None:
        linked_user = db.get(User, customer.user_id)
        if linked_user is not None and linked_user.is_active:
            customer_user_id = linked_user.id
            created.append(
                _create_in_app(
                    db,
                    tenant_id=tenant.id,
                    user_id=linked_user.id,
                    type=event,
                    recipient=linked_user.email,
                    subject=subject,
                    body=body,
                    appointment_id=appointment.id,
                )
            )

    wants_email = bool(customer.email) and (
        customer.consent_email or event in TRANSACTIONAL_EVENTS
    )
    if wants_email:
        created.append(
            enqueue_notification(
                db,
                tenant_id=tenant.id,
                user_id=customer_user_id,
                type=event,
                channel="email",
                recipient=customer.email,
                subject=subject,
                body=body,
                appointment_id=appointment.id,
            )
        )
    return created


def _send_email(notification: Notification) -> str:
    if not settings.smtp_enabled:
        raise RuntimeError("SMTP não configurado")
    message = EmailMessage()
    message["Subject"] = notification.subject or "BarbaFlow"
    message["From"] = settings.smtp_from
    message["To"] = notification.recipient
    message.set_content(notification.body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls()
        if settings.smtp_user and settings.smtp_password:
            smtp.login(settings.smtp_user, settings.smtp_password)
        smtp.send_message(message)
    return "smtp-accepted"


def deliver_notification(db: Session, notification: Notification) -> Notification:
    if notification.status != "pending":
        return notification
    if notification.channel != "email" or notification.provider != "smtp":
        # Itens in-app não passam pela fila de e-mail.
        return notification
    if not settings.smtp_enabled:
        notification.status = "not_configured"
        notification.next_attempt_at = None
        return notification
    notification.attempts += 1
    try:
        message_id = _send_email(notification)
        notification.status = "sent"
        notification.sent_at = utcnow()
        notification.provider_message_id = message_id
        notification.last_error = None
        notification.next_attempt_at = None
    except Exception as exc:
        logger.warning("Notification delivery failed id=%s: %s", notification.id, str(exc)[:200])
        notification.last_error = str(exc)[:500]
        if notification.attempts >= notification.max_attempts:
            notification.status = "failed"
            notification.next_attempt_at = None
        else:
            notification.next_attempt_at = utcnow() + timedelta(minutes=2**notification.attempts)
    return notification


def process_pending(db: Session, limit: int = 100, tenant_id: int | None = None) -> dict[str, int]:
    now = utcnow()
    stmt = select(Notification).where(
        Notification.status == "pending",
        Notification.channel == "email",
        or_(Notification.next_attempt_at.is_(None), Notification.next_attempt_at <= now),
    )
    if tenant_id is not None:
        # Isola a fila por barbearia, mas permite processar avisos globais de conta (ex.: redefinição de senha).
        stmt = stmt.where(or_(Notification.tenant_id == tenant_id, Notification.tenant_id.is_(None)))
    rows = db.scalars(stmt.order_by(Notification.id).limit(limit)).all()
    result = {"processed": len(rows), "sent": 0, "failed": 0, "pending": 0, "not_configured": 0}
    for row in rows:
        deliver_notification(db, row)
        if row.status == "sent":
            result["sent"] += 1
        elif row.status == "failed":
            result["failed"] += 1
        elif row.status == "not_configured":
            result["not_configured"] += 1
        else:
            result["pending"] += 1
    db.commit()
    return result


def enqueue_reminders(db: Session, tenant_id: int | None = None) -> int:
    now = utcnow()
    stmt = select(Appointment).where(
        Appointment.status.in_(("pending", "confirmed")),
        Appointment.start_at > now,
        Appointment.start_at <= now + timedelta(hours=24),
        Appointment.reminded_at.is_(None),
    )
    if tenant_id:
        stmt = stmt.where(Appointment.tenant_id == tenant_id)
    count = 0
    for appointment in db.scalars(stmt.limit(500)).all():
        tenant = db.get(Tenant, appointment.tenant_id)
        if not tenant:
            continue
        notify_event(db, tenant, appointment, "booking_reminder")
        appointment.reminded_at = now
        count += 1
    db.commit()
    return count


def provider_status(db: Session, tenant_id: int | None = None) -> dict:
    stmt = select(Notification.status, func.count(Notification.id)).group_by(Notification.status)
    if tenant_id is not None:
        stmt = stmt.where(Notification.tenant_id == tenant_id)
    counts = dict(db.execute(stmt).all())
    in_app_stmt = select(func.count(Notification.id)).where(Notification.channel == "in_app")
    if tenant_id is not None:
        in_app_stmt = in_app_stmt.where(Notification.tenant_id == tenant_id)
    in_app_count = db.scalar(in_app_stmt) or 0
    return {
        "email_configured": settings.smtp_enabled,
        "mode": "configured" if settings.smtp_enabled else "not_configured",
        "pending_count": counts.get("pending", 0),
        "not_configured_count": counts.get("not_configured", 0),
        "sent_count": counts.get("sent", 0),
        "failed_count": counts.get("failed", 0),
        "in_app_count": int(in_app_count),
    }
