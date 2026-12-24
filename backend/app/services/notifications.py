import logging
import smtplib
from datetime import timedelta
from email.message import EmailMessage

import httpx
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import normalize_phone
from app.core.timeutils import utc_naive_to_local, utcnow
from app.db.models import Appointment, Customer, Notification, Professional, Service, Tenant

logger = logging.getLogger("barbaflow.notifications")

EVENT_TITLES = {
    "booking_created": "Agendamento recebido",
    "booking_confirmed": "Agendamento confirmado",
    "booking_cancelled": "Agendamento cancelado",
    "booking_rescheduled": "Horário alterado",
    "booking_reminder": "Lembrete de atendimento",
    "new_appointment": "Novo agendamento",
}


def _provider_for(channel: str) -> str:
    return "whatsapp_cloud" if channel == "whatsapp" else "smtp"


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
) -> Notification:
    provider = _provider_for(channel)
    configured = settings.whatsapp_enabled if channel == "whatsapp" else settings.smtp_enabled
    notification = Notification(
        tenant_id=tenant_id,
        appointment_id=appointment_id,
        type=type,
        channel=channel,
        recipient=recipient,
        subject=subject,
        body=body,
        status="pending" if configured else "not_configured",
        provider=provider,
        next_attempt_at=utcnow() if configured else None,
    )
    db.add(notification)
    return notification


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


def notify_event(db: Session, tenant: Tenant, appointment: Appointment, event: str) -> list[Notification]:
    created: list[Notification] = []
    body, subject = _build_message(db, appointment, event)
    customer = db.get(Customer, appointment.customer_id)
    if event == "new_appointment":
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
    if customer.consent_whatsapp and customer.phone:
        created.append(
            enqueue_notification(
                db,
                tenant_id=tenant.id,
                type=event,
                channel="whatsapp",
                recipient=customer.phone,
                subject=None,
                body=body,
                appointment_id=appointment.id,
            )
        )
    if customer.email and (
        not customer.consent_whatsapp
        or event in {"booking_confirmed", "booking_cancelled", "booking_rescheduled"}
    ):
        created.append(
            enqueue_notification(
                db,
                tenant_id=tenant.id,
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


def _send_whatsapp(notification: Notification) -> str:
    if not settings.whatsapp_enabled:
        raise RuntimeError("WhatsApp não configurado")
    digits = normalize_phone(notification.recipient)
    if len(digits) <= 11:
        digits = "55" + digits
    url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    response = httpx.post(
        url,
        headers={"Authorization": f"Bearer {settings.whatsapp_token}", "Content-Type": "application/json"},
        json={
            "messaging_product": "whatsapp",
            "to": digits,
            "type": "text",
            "text": {"body": notification.body},
        },
        timeout=15,
    )
    response.raise_for_status()
    data = response.json()
    return str((data.get("messages") or [{}])[0].get("id") or "accepted")


def deliver_notification(db: Session, notification: Notification) -> Notification:
    if notification.status != "pending":
        return notification
    if notification.provider == "smtp" and not settings.smtp_enabled:
        notification.status = "not_configured"
        return notification
    if notification.provider == "whatsapp_cloud" and not settings.whatsapp_enabled:
        notification.status = "not_configured"
        return notification
    notification.attempts += 1
    try:
        message_id = (
            _send_email(notification) if notification.provider == "smtp" else _send_whatsapp(notification)
        )
        notification.status = "sent"
        notification.sent_at = utcnow()
        notification.provider_message_id = message_id
        notification.last_error = None
    except Exception as exc:
        logger.warning("Notification delivery failed id=%s: %s", notification.id, str(exc)[:200])
        notification.last_error = str(exc)[:500]
        if notification.attempts >= notification.max_attempts:
            notification.status = "failed"
        else:
            notification.next_attempt_at = utcnow() + timedelta(minutes=2**notification.attempts)
    return notification


def process_pending(db: Session, limit: int = 100) -> dict[str, int]:
    now = utcnow()
    rows = db.scalars(
        select(Notification)
        .where(
            Notification.status == "pending",
            or_(Notification.next_attempt_at.is_(None), Notification.next_attempt_at <= now),
        )
        .order_by(Notification.id)
        .limit(limit)
    ).all()
    result = {"processed": len(rows), "sent": 0, "failed": 0, "pending": 0}
    for row in rows:
        deliver_notification(db, row)
        if row.status == "sent":
            result["sent"] += 1
        elif row.status == "failed":
            result["failed"] += 1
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
    return {
        "whatsapp_configured": settings.whatsapp_enabled,
        "email_configured": settings.smtp_enabled,
        "stripe_configured": settings.stripe_enabled,
        "mode": "configured" if (settings.whatsapp_enabled or settings.smtp_enabled) else "not_configured",
        "pending_count": counts.get("pending", 0),
        "not_configured_count": counts.get("not_configured", 0),
        "sent_count": counts.get("sent", 0),
        "failed_count": counts.get("failed", 0),
    }
