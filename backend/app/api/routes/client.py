from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import client_ip, has_active_membership, require_client
from app.api.routes.auth import _create_refresh_token, _set_refresh_cookie, authenticate_user
from app.core.security import create_access_token, hash_password, normalize_email, normalize_phone
from app.core.timeutils import utcnow
from app.db.models import (
    Appointment,
    AppointmentStatusHistory,
    Customer,
    Notification,
    Tenant,
    User,
)
from app.db.session import get_db
from app.schemas.auth import AuthOut, LoginIn, UserOut
from app.schemas.barber import NotificationOut
from app.schemas.client import (
    ClientAppointmentOut,
    ClientBookingIn,
    ClientCancelIn,
    ClientMeOut,
    ClientRegisterIn,
    ClientRescheduleIn,
    ClientShopOut,
)
from app.services.audit import log_audit
from app.services.booking import (
    create_appointment,
    get_booking_rules,
    get_professional_for_service,
    get_public_tenant,
    lock_professional,
    validate_booking_slot,
)
from app.services.notifications import notify_event

router = APIRouter(prefix="/client", tags=["Área do cliente"])


# ------------------------------------------------------------------ helpers
def link_client_customer(
    db: Session, tenant: Tenant, user: User, *, consent_marketing: bool = False, consent_email: bool = True
) -> Customer:
    """Obtém/cria o registro de Customer do cliente autenticado dentro do tenant.

    O vínculo é sempre pelo telefone normalizado (identificador do cliente na
    barbearia) e nunca reatribui um registro já vinculado a outra conta.
    """
    phone = normalize_phone(user.phone or "")
    if len(phone) < 10 or len(phone) > 15:
        raise HTTPException(
            status_code=422, detail="Cadastre um telefone válido no seu perfil para agendar"
        )
    email = normalize_email(user.email)
    customer = db.scalars(
        select(Customer).where(
            Customer.tenant_id == tenant.id,
            Customer.user_id == user.id,
            Customer.deleted_at.is_(None),
        )
    ).first()
    if customer is not None:
        if customer.anonymized_at is not None:
            customer.anonymized_at = None
            customer.name = user.name.strip()
            customer.email = email
            customer.consent_marketing = consent_marketing
            customer.consent_email = consent_email
        else:
            if not customer.email and email:
                customer.email = email
            if consent_marketing:
                customer.consent_marketing = True
        return customer

    by_phone = db.scalars(
        select(Customer).where(Customer.tenant_id == tenant.id, Customer.phone == phone)
    ).first()
    if by_phone is not None:
        if by_phone.user_id is not None and by_phone.user_id != user.id:
            raise HTTPException(
                status_code=409,
                detail="Este telefone já está vinculado a outra conta de cliente nesta barbearia",
            )
        stored_email = normalize_email(by_phone.email)
        if by_phone.user_id is None and stored_email and stored_email != email:
            # Evita sequestrar o histórico de um cliente existente apenas com o telefone.
            raise HTTPException(
                status_code=409,
                detail="Este telefone já está cadastrado com outro e-mail nesta barbearia",
            )
        if by_phone.anonymized_at is not None or by_phone.deleted_at is not None:
            by_phone.anonymized_at = None
            by_phone.deleted_at = None
            by_phone.name = user.name.strip()
            by_phone.email = email
            by_phone.consent_marketing = consent_marketing
            by_phone.consent_email = consent_email
        else:
            if email and not by_phone.email:
                by_phone.email = email
            if consent_marketing:
                by_phone.consent_marketing = True
        by_phone.user_id = user.id
        return by_phone

    customer = Customer(
        tenant_id=tenant.id,
        user_id=user.id,
        name=user.name.strip(),
        phone=phone,
        email=email,
        consent_marketing=consent_marketing,
        consent_email=consent_email,
    )
    db.add(customer)
    db.flush()
    return customer


def _client_appointment(db: Session, user: User, appointment_id: int) -> Appointment:
    appointment = db.scalars(
        select(Appointment)
        .join(Customer, Customer.id == Appointment.customer_id)
        .where(
            Appointment.id == appointment_id,
            Customer.user_id == user.id,
            Customer.tenant_id == Appointment.tenant_id,
            Customer.deleted_at.is_(None),
        )
    ).first()
    if appointment is None:
        # Mesmo retorno para id inexistente ou de outro cliente (evita enumeração/IDOR).
        raise HTTPException(status_code=404, detail="Agendamento não encontrado")
    return appointment


def _serialize_client_appointment(db: Session, appointment: Appointment) -> ClientAppointmentOut:
    from app.db.models import Professional, Service

    tenant = db.get(Tenant, appointment.tenant_id)
    customer = db.get(Customer, appointment.customer_id)
    service = db.get(Service, appointment.service_id)
    professional = db.get(Professional, appointment.professional_id)
    rules = get_booking_rules(tenant)
    can_change = bool(
        rules.allow_customer_cancel
        and appointment.status in ("pending", "confirmed")
        and appointment.start_at > utcnow() + timedelta(hours=rules.cancellation_min_hours)
    )
    return ClientAppointmentOut(
        id=appointment.id,
        reference=appointment.reference,
        status=appointment.status,
        start_at=appointment.start_at,
        end_at=appointment.end_at,
        price_cents=appointment.price_cents,
        service_id=appointment.service_id,
        service_name=service.name if service else "Serviço",
        service_duration_minutes=service.duration_minutes if service else 0,
        professional_id=appointment.professional_id,
        professional_name=professional.name if professional else "Profissional",
        tenant_id=tenant.id,
        tenant_name=tenant.name,
        tenant_slug=tenant.slug,
        logo_url=tenant.logo_url,
        timezone=tenant.timezone,
        customer_name=customer.name if customer else "Cliente",
        customer_phone=customer.phone if customer else "",
        notes=appointment.notes,
        cancellation_reason=appointment.cancellation_reason,
        can_cancel=can_change,
        can_reschedule=can_change,
        cancellation_min_hours=rules.cancellation_min_hours,
        created_at=appointment.created_at,
    )


def _unread_count(db: Session, user_id: int) -> int:
    return (
        db.scalar(
            select(func.count(Notification.id)).where(
                Notification.user_id == user_id,
                Notification.channel == "in_app",
                Notification.read_at.is_(None),
            )
        )
        or 0
    )


def _serialize_notification(db: Session, row: Notification, tenant_cache: dict[int, str | None]) -> dict:
    tenant_name = None
    if row.tenant_id is not None:
        if row.tenant_id not in tenant_cache:
            tenant = db.get(Tenant, row.tenant_id)
            tenant_cache[row.tenant_id] = tenant.name if tenant else None
        tenant_name = tenant_cache[row.tenant_id]
    payload = NotificationOut.model_validate(row).model_dump(mode="json")
    payload["tenant_name"] = tenant_name
    return payload


def _own_notification(db: Session, user: User, notification_id: int) -> Notification:
    row = db.scalars(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == user.id,
            Notification.channel == "in_app",
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Notificação não encontrada")
    return row


# ------------------------------------------------------------------ auth / conta
@router.post("/register", response_model=AuthOut, status_code=201)
def client_register(
    data: ClientRegisterIn, request: Request, response: Response, db: Session = Depends(get_db)
):
    email = normalize_email(str(data.email))
    phone = normalize_phone(data.phone)
    tenant: Tenant | None = None
    if data.shop_slug:
        tenant = get_public_tenant(db, data.shop_slug)
    if db.scalars(select(User.id).where(User.email == email)).first():
        raise HTTPException(status_code=409, detail="Já existe uma conta com este e-mail")
    user = User(
        name=data.name.strip(),
        email=email,
        phone=phone,
        password_hash=hash_password(data.password),
        platform_role="user",
        is_active=True,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Já existe uma conta com este e-mail") from None
    if tenant is not None:
        link_client_customer(db, tenant, user)
    raw, _ = _create_refresh_token(db, user, request)
    log_audit(
        db,
        "client.registered",
        tenant_id=tenant.id if tenant else None,
        actor=user,
        entity_type="user",
        entity_id=user.id,
        meta={"shop_slug": data.shop_slug},
        ip_address=client_ip(request),
    )
    db.commit()
    _set_refresh_cookie(response, raw)
    return {
        "access_token": create_access_token(user.id, user.platform_role),
        "token_type": "bearer",
        "user": UserOut.model_validate(user),
        "tenants": [],
    }


@router.post("/login", response_model=AuthOut)
def client_login(data: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    user = authenticate_user(db, str(data.email), data.password, request)
    if user.platform_role != "user" or has_active_membership(db, user.id):
        db.commit()
        raise HTTPException(
            status_code=403,
            detail="Esta conta é de equipe da plataforma ou de barbearia. Use o acesso da equipe.",
        )
    raw, _ = _create_refresh_token(db, user, request)
    log_audit(
        db, "client.login", actor=user, entity_type="user", entity_id=user.id, ip_address=client_ip(request)
    )
    db.commit()
    _set_refresh_cookie(response, raw)
    return {
        "access_token": create_access_token(user.id, user.platform_role),
        "token_type": "bearer",
        "user": UserOut.model_validate(user),
        "tenants": [],
    }


@router.get("/me", response_model=ClientMeOut)
def client_me(user: User = Depends(require_client), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Customer, Tenant)
        .join(Tenant, Tenant.id == Customer.tenant_id)
        .where(
            Customer.user_id == user.id,
            Customer.tenant_id == Tenant.id,
            Customer.deleted_at.is_(None),
            Customer.anonymized_at.is_(None),
            Tenant.deleted_at.is_(None),
        )
        .order_by(Customer.id)
    ).all()
    shops = [
        ClientShopOut(
            tenant_id=tenant.id,
            name=tenant.name,
            slug=tenant.slug,
            customer_id=customer.id,
            logo_url=tenant.logo_url,
            city=tenant.city,
            state=tenant.state,
        )
        for customer, tenant in rows
    ]
    return {"user": UserOut.model_validate(user), "shops": shops}


# ------------------------------------------------------------------ agendamentos
@router.get("/appointments", response_model=list[ClientAppointmentOut])
def list_client_appointments(
    tenant_slug: str | None = None,
    user: User = Depends(require_client),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Appointment)
        .join(Customer, Customer.id == Appointment.customer_id)
        .join(Tenant, Tenant.id == Appointment.tenant_id)
        .where(
            Customer.user_id == user.id,
            Customer.tenant_id == Appointment.tenant_id,
            Customer.deleted_at.is_(None),
            Tenant.deleted_at.is_(None),
        )
    )
    if tenant_slug:
        stmt = stmt.where(Tenant.slug == tenant_slug.strip().lower())
    rows = db.scalars(
        stmt.order_by(Appointment.start_at.desc(), Appointment.id.desc()).limit(300)
    ).all()
    return [_serialize_client_appointment(db, row) for row in rows]


@router.post("/appointments", response_model=ClientAppointmentOut, status_code=201)
def create_client_appointment(
    data: ClientBookingIn,
    request: Request,
    user: User = Depends(require_client),
    db: Session = Depends(get_db),
):
    tenant = get_public_tenant(db, data.tenant_slug)
    professional, service = get_professional_for_service(
        db, tenant.id, data.professional_id, data.service_id
    )
    rules = get_booking_rules(tenant)
    customer = link_client_customer(db, tenant, user)
    lock_professional(db, tenant.id, professional.id)
    try:
        end_at = validate_booking_slot(db, tenant, service, professional, data.start_at, for_public=True)
    except HTTPException:
        db.rollback()
        raise
    status_value = "confirmed" if rules.auto_confirm_booking else "pending"
    appointment, _ = create_appointment(
        db,
        tenant=tenant,
        service=service,
        professional=professional,
        customer_id=customer.id,
        start_at=data.start_at,
        end_at=end_at,
        status=status_value,
        source="client",
        notes=data.notes,
        actor_id=user.id,
    )
    notify_event(db, tenant, appointment, "booking_confirmed" if status_value == "confirmed" else "booking_created")
    notify_event(db, tenant, appointment, "new_appointment")
    log_audit(
        db,
        "appointment.client_created",
        tenant_id=tenant.id,
        actor=user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"reference": appointment.reference, "start_at": appointment.start_at.isoformat()},
        ip_address=client_ip(request),
    )
    db.commit()
    return _serialize_client_appointment(db, appointment)


@router.post("/appointments/{appointment_id}/cancel", response_model=ClientAppointmentOut)
def cancel_client_appointment(
    appointment_id: int,
    request: Request,
    data: ClientCancelIn | None = None,
    user: User = Depends(require_client),
    db: Session = Depends(get_db),
):
    appointment = _client_appointment(db, user, appointment_id)
    tenant = db.get(Tenant, appointment.tenant_id)
    rules = get_booking_rules(tenant)
    if appointment.status not in ("pending", "confirmed"):
        raise HTTPException(status_code=409, detail="Este agendamento não pode mais ser cancelado")
    if not rules.allow_customer_cancel:
        raise HTTPException(
            status_code=409,
            detail="Cancelamento pelo cliente não está habilitado nesta barbearia. Entre em contato.",
        )
    if appointment.start_at <= utcnow() + timedelta(hours=rules.cancellation_min_hours):
        raise HTTPException(
            status_code=409,
            detail=f"Cancelamento permitido somente com {rules.cancellation_min_hours}h de antecedência. Entre em contato com a barbearia.",
        )
    reason = data.reason if data else None
    current = appointment.status
    appointment.status = "cancelled"
    appointment.cancelled_at = utcnow()
    appointment.cancellation_reason = (
        "Cancelado pelo cliente" + (f": {reason}" if reason else "")
    )[:255]
    db.add(
        AppointmentStatusHistory(
            tenant_id=appointment.tenant_id,
            appointment_id=appointment.id,
            from_status=current,
            to_status="cancelled",
            changed_by_user_id=user.id,
            note=(reason or "Cancelado pelo cliente")[:255],
        )
    )
    notify_event(db, tenant, appointment, "booking_cancelled")
    log_audit(
        db,
        "appointment.client_cancelled",
        tenant_id=appointment.tenant_id,
        actor=user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"reference": appointment.reference},
        ip_address=client_ip(request),
    )
    db.commit()
    return _serialize_client_appointment(db, appointment)


@router.post("/appointments/{appointment_id}/reschedule", response_model=ClientAppointmentOut)
def reschedule_client_appointment(
    appointment_id: int,
    data: ClientRescheduleIn,
    request: Request,
    user: User = Depends(require_client),
    db: Session = Depends(get_db),
):
    appointment = _client_appointment(db, user, appointment_id)
    tenant = db.get(Tenant, appointment.tenant_id)
    rules = get_booking_rules(tenant)
    if appointment.status not in ("pending", "confirmed"):
        raise HTTPException(status_code=409, detail="Este agendamento não pode mais ser alterado")
    if not rules.allow_customer_cancel:
        raise HTTPException(
            status_code=409,
            detail="Alterações pelo cliente não estão habilitadas nesta barbearia. Entre em contato.",
        )
    if appointment.start_at <= utcnow() + timedelta(hours=rules.cancellation_min_hours):
        raise HTTPException(
            status_code=409,
            detail=f"Alterações permitidas somente com {rules.cancellation_min_hours}h de antecedência. Entre em contato com a barbearia.",
        )
    if data.start_at == appointment.start_at:
        raise HTTPException(status_code=422, detail="Escolha um horário diferente do atual")
    professional, service = get_professional_for_service(
        db, tenant.id, appointment.professional_id, appointment.service_id
    )
    lock_professional(db, tenant.id, professional.id)
    try:
        end_at = validate_booking_slot(
            db,
            tenant,
            service,
            professional,
            data.start_at,
            for_public=True,
            exclude_appointment_id=appointment.id,
        )
    except HTTPException:
        db.rollback()
        raise
    old_start = appointment.start_at
    current = appointment.status
    appointment.start_at = data.start_at
    appointment.end_at = end_at
    appointment.price_cents = service.price_cents
    db.add(
        AppointmentStatusHistory(
            tenant_id=appointment.tenant_id,
            appointment_id=appointment.id,
            from_status=current,
            to_status=current,
            changed_by_user_id=user.id,
            note="Reagendado pelo cliente",
        )
    )
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Horário já ocupado para este profissional") from None
    notify_event(db, tenant, appointment, "booking_rescheduled")
    log_audit(
        db,
        "appointment.client_rescheduled",
        tenant_id=appointment.tenant_id,
        actor=user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={
            "reference": appointment.reference,
            "from": old_start.isoformat(),
            "to": data.start_at.isoformat(),
        },
        ip_address=client_ip(request),
    )
    db.commit()
    return _serialize_client_appointment(db, appointment)


# ------------------------------------------------------------------ notificações
@router.get("/notifications")
def list_client_notifications(
    unread_only: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    user: User = Depends(require_client),
    db: Session = Depends(get_db),
):
    stmt = select(Notification).where(
        Notification.user_id == user.id, Notification.channel == "in_app"
    )
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    cache: dict[int, str | None] = {}
    return {
        "items": [_serialize_notification(db, row, cache) for row in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "unread": _unread_count(db, user.id),
    }


@router.get("/notifications/unread-count")
def client_notifications_unread_count(
    user: User = Depends(require_client), db: Session = Depends(get_db)
):
    return {"unread": _unread_count(db, user.id)}


@router.post("/notifications/read-all")
def mark_all_client_notifications_read(
    user: User = Depends(require_client), db: Session = Depends(get_db)
):
    rows = db.scalars(
        select(Notification).where(
            Notification.user_id == user.id,
            Notification.channel == "in_app",
            Notification.read_at.is_(None),
        )
    ).all()
    now = utcnow()
    for row in rows:
        row.read_at = now
    db.commit()
    return {"updated": len(rows), "unread": 0}


@router.post("/notifications/{notification_id}/read")
def mark_client_notification_read(
    notification_id: int, user: User = Depends(require_client), db: Session = Depends(get_db)
):
    row = _own_notification(db, user, notification_id)
    if row.read_at is None:
        row.read_at = utcnow()
        db.commit()
    cache: dict[int, str | None] = {}
    return _serialize_notification(db, row, cache)
