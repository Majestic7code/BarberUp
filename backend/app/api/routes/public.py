from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import client_ip
from app.core.config import settings
from app.core.security import hash_token, new_opaque_token, normalize_email, normalize_phone
from app.core.timeutils import utcnow
from app.db.models import (
    Appointment,
    AppointmentStatusHistory,
    BusinessHours,
    Customer,
    Professional,
    ProfessionalService,
    Service,
    Tenant,
)
from app.db.session import get_db
from app.schemas.public import (
    AvailabilityOut,
    ManageCancelIn,
    ManageLookupIn,
    ManageUpdateTokenIn,
    PublicAppointmentCreatedOut,
    PublicAppointmentCreateIn,
    PublicAppointmentOut,
    PublicBusinessHourOut,
    PublicProfessionalOut,
    PublicServiceOut,
    PublicTenantOut,
    PublicTenantSummaryOut,
)
from app.services.audit import log_audit
from app.services.barber_helpers import find_or_create_booking_customer
from app.services.booking import (
    compute_slots,
    create_appointment,
    get_booking_rules,
    get_professional_for_service,
    get_public_tenant,
    lock_professional,
    validate_booking_slot,
)
from app.services.notifications import notify_event

router = APIRouter(prefix="/public", tags=["Público"])


@router.get("/tenants", response_model=list[PublicTenantSummaryOut])
def search_public_tenants(
    search: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Busca barbearias ativas para clientes encontrarem onde agendar."""
    stmt = select(Tenant).where(Tenant.deleted_at.is_(None), Tenant.status == "active")
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Tenant.name).like(pattern),
                func.lower(Tenant.slug).like(pattern),
                func.lower(func.coalesce(Tenant.city, "")).like(pattern),
            )
        )
    rows = db.scalars(
        stmt.order_by(Tenant.name).limit(limit)
    ).all()
    return [
        PublicTenantSummaryOut(
            name=t.name,
            slug=t.slug,
            description=t.description,
            logo_url=t.logo_url,
            city=t.city,
            state=t.state,
        )
        for t in rows
    ]


@router.get("/tenants/{slug}", response_model=PublicTenantOut)
def public_tenant(slug: str, db: Session = Depends(get_db)):
    tenant = get_public_tenant(db, slug)
    hours = db.scalars(
        select(BusinessHours).where(BusinessHours.tenant_id == tenant.id).order_by(BusinessHours.weekday)
    ).all()
    services = list(
        db.scalars(
            select(Service)
            .where(Service.tenant_id == tenant.id, Service.deleted_at.is_(None), Service.is_active.is_(True))
            .order_by(Service.sort_order, Service.name)
        ).all()
    )
    professionals = list(
        db.scalars(
            select(Professional)
            .where(
                Professional.tenant_id == tenant.id,
                Professional.deleted_at.is_(None),
                Professional.is_active.is_(True),
            )
            .order_by(Professional.sort_order, Professional.name)
        ).all()
    )
    active_service_ids = {s.id for s in services}
    links = (
        db.execute(
            select(ProfessionalService.professional_id, ProfessionalService.service_id).where(
                ProfessionalService.tenant_id == tenant.id,
                ProfessionalService.professional_id.in_([p.id for p in professionals]),
            )
        ).all()
        if professionals
        else []
    )
    by_prof: dict[int, list[int]] = {}
    for professional_id, service_id in links:
        if service_id in active_service_ids:
            by_prof.setdefault(professional_id, []).append(service_id)
    return PublicTenantOut(
        name=tenant.name,
        slug=tenant.slug,
        description=tenant.description,
        logo_url=tenant.logo_url,
        phone=tenant.phone,
        email=tenant.email,
        address=tenant.address,
        city=tenant.city,
        state=tenant.state,
        timezone=tenant.timezone,
        booking_rules=get_booking_rules(tenant),
        business_hours=[
            PublicBusinessHourOut(
                weekday=h.weekday,
                is_open=h.is_open,
                open_time=h.open_time.strftime("%H:%M") if h.is_open else None,
                close_time=h.close_time.strftime("%H:%M") if h.is_open else None,
            )
            for h in hours
        ],
        services=[PublicServiceOut.model_validate(s) for s in services],
        professionals=[
            PublicProfessionalOut(
                id=p.id,
                name=p.name,
                bio=p.bio,
                avatar_url=p.avatar_url,
                service_ids=[sid for sid in by_prof.get(p.id, []) if sid in active_service_ids],
            )
            for p in professionals
            if by_prof.get(p.id)
        ],
    )


@router.get("/tenants/{slug}/availability", response_model=AvailabilityOut)
def public_availability(
    slug: str,
    service_id: int = Query(...),
    professional_id: int = Query(...),
    date: date = Query(...),
    db: Session = Depends(get_db),
):
    tenant = get_public_tenant(db, slug)
    _, service = get_professional_for_service(db, tenant.id, professional_id, service_id)
    slots = compute_slots(db, tenant, service, professional_id, date)
    return {
        "date": date.isoformat(),
        "timezone": tenant.timezone,
        "service_id": service.id,
        "professional_id": professional_id,
        "slots": [{"start_at": s["start_at"], "end_at": s["end_at"], "label": s["label"]} for s in slots],
    }


@router.post("/tenants/{slug}/appointments", response_model=PublicAppointmentCreatedOut, status_code=201)
def public_book(slug: str, data: PublicAppointmentCreateIn, request: Request, db: Session = Depends(get_db)):
    tenant = get_public_tenant(db, slug)
    professional, service = get_professional_for_service(db, tenant.id, data.professional_id, data.service_id)
    rules = get_booking_rules(tenant)
    lock_professional(db, tenant.id, professional.id)
    customer = find_or_create_booking_customer(
        db,
        tenant.id,
        name=data.customer_name,
        phone=data.customer_phone,
        email=str(data.customer_email) if data.customer_email else None,
        consent_marketing=data.consent_marketing,
        consent_email=data.consent_email,
    )
    try:
        end_at = validate_booking_slot(db, tenant, service, professional, data.start_at, for_public=True)
    except HTTPException:
        db.rollback()
        raise
    status = "confirmed" if rules.auto_confirm_booking else "pending"
    appointment, manage_token = create_appointment(
        db,
        tenant=tenant,
        service=service,
        professional=professional,
        customer_id=customer.id,
        start_at=data.start_at,
        end_at=end_at,
        status=status,
        source="public",
        notes=data.notes,
        actor_id=None,
    )
    customer_name = customer.name
    notify_event(db, tenant, appointment, "booking_confirmed" if status == "confirmed" else "booking_created")
    notify_event(db, tenant, appointment, "new_appointment")
    log_audit(
        db,
        "appointment.public_created",
        tenant_id=tenant.id,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"reference": appointment.reference, "start_at": appointment.start_at.isoformat()},
        ip_address=client_ip(request),
    )
    db.commit()
    manage_url = f"{settings.public_base_url.rstrip('/')}/meus-agendamentos?token={manage_token}"
    return PublicAppointmentCreatedOut(
        id=appointment.id,
        reference=appointment.reference,
        status=appointment.status,
        start_at=appointment.start_at,
        end_at=appointment.end_at,
        price_cents=appointment.price_cents,
        service_name=service.name,
        professional_name=professional.name,
        customer_name=customer_name,
        customer_phone=customer.phone,
        tenant_name=tenant.name,
        tenant_slug=tenant.slug,
        timezone=tenant.timezone,
        manage_token=manage_token,
        manage_url=manage_url,
    )


def _serialize_public(
    db: Session, appointment: Appointment, token: str | None = None, include_token: bool = False
) -> PublicAppointmentOut:
    tenant = db.get(Tenant, appointment.tenant_id)
    customer = db.get(Customer, appointment.customer_id)
    service = db.get(Service, appointment.service_id)
    professional = db.get(Professional, appointment.professional_id)
    rules = get_booking_rules(tenant)
    now = utcnow()
    can_cancel = bool(
        rules.allow_customer_cancel
        and appointment.status in ("pending", "confirmed")
        and appointment.start_at > now + timedelta(hours=rules.cancellation_min_hours)
    )
    return PublicAppointmentOut(
        id=appointment.id,
        reference=appointment.reference,
        status=appointment.status,
        start_at=appointment.start_at,
        end_at=appointment.end_at,
        price_cents=appointment.price_cents,
        service_name=service.name if service else "Serviço",
        service_duration_minutes=service.duration_minutes if service else 0,
        professional_name=professional.name if professional else "Profissional",
        customer_name=customer.name if customer else "Cliente",
        customer_phone=customer.phone if customer else "",
        tenant_name=tenant.name,
        tenant_slug=tenant.slug,
        logo_url=tenant.logo_url,
        timezone=tenant.timezone,
        can_cancel=can_cancel,
        cancellation_min_hours=rules.cancellation_min_hours,
        notes=appointment.notes,
        manage_token=token if include_token else None,
    )


def _appointment_by_token(db: Session, token: str) -> Appointment:
    appointment = db.scalars(
        select(Appointment).where(Appointment.manage_token_hash == hash_token(token))
    ).first()
    if not appointment:
        raise HTTPException(status_code=404, detail="Link de gerenciamento inválido ou expirado")
    return appointment


@router.get("/appointments/manage", response_model=PublicAppointmentOut)
def manage_get(token: str = Query(..., min_length=16, max_length=200), db: Session = Depends(get_db)):
    appointment = _appointment_by_token(db, token)
    return _serialize_public(db, appointment)


@router.post("/appointments/manage/cancel", response_model=PublicAppointmentOut)
def manage_cancel(data: ManageCancelIn, request: Request, db: Session = Depends(get_db)):
    appointment = _appointment_by_token(db, data.token)
    tenant = db.get(Tenant, appointment.tenant_id)
    rules = get_booking_rules(tenant)
    if appointment.status not in ("pending", "confirmed"):
        raise HTTPException(status_code=409, detail="Este agendamento não pode mais ser cancelado")
    if not rules.allow_customer_cancel:
        raise HTTPException(
            status_code=409,
            detail="Cancelamento pelo cliente não está habilitado nesta barbearia. Entre em contato.",
        )
    cutoff = utcnow() + timedelta(hours=rules.cancellation_min_hours)
    if appointment.start_at <= cutoff:
        raise HTTPException(
            status_code=409,
            detail=f"Cancelamento permitido somente com {rules.cancellation_min_hours}h de antecedência. Entre em contato com a barbearia.",
        )
    current = appointment.status
    appointment.status = "cancelled"
    appointment.cancelled_at = utcnow()
    appointment.cancellation_reason = (
        "Cancelado pelo cliente" + (f": {data.reason}" if data.reason else "")
    )[:255]
    db.add(
        AppointmentStatusHistory(
            tenant_id=appointment.tenant_id,
            appointment_id=appointment.id,
            from_status=current,
            to_status="cancelled",
            changed_by_user_id=None,
            note=(data.reason or "Cancelado pelo cliente")[:255],
        )
    )
    notify_event(db, tenant, appointment, "booking_cancelled")
    log_audit(
        db,
        "appointment.public_cancelled",
        tenant_id=appointment.tenant_id,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"reference": appointment.reference},
        ip_address=client_ip(request),
    )
    db.commit()
    return _serialize_public(db, appointment)


@router.patch("/appointments/manage", response_model=PublicAppointmentOut)
def manage_update(data: ManageUpdateTokenIn, request: Request, db: Session = Depends(get_db)):
    appointment = _appointment_by_token(db, data.token)
    customer = db.get(Customer, appointment.customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")
    changes = data.model_dump(exclude_unset=True)
    changes.pop("token", None)
    if "name" in changes and changes["name"]:
        customer.name = changes["name"].strip()
    if "email" in changes:
        customer.email = normalize_email(str(changes["email"])) if changes["email"] else None
    for key in ("consent_marketing", "consent_email"):
        if key in changes and changes[key] is not None:
            setattr(customer, key, changes[key])
    log_audit(
        db,
        "appointment.public_customer_updated",
        tenant_id=appointment.tenant_id,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"fields": [k for k in changes if k != "token"]},
        ip_address=client_ip(request),
    )
    db.commit()
    return _serialize_public(db, appointment)


@router.post("/appointments/lookup", response_model=list[PublicAppointmentOut])
def lookup_appointments(data: ManageLookupIn, request: Request, db: Session = Depends(get_db)):
    reference = data.reference.strip().upper()
    phone = normalize_phone(data.phone)
    appointment = db.scalars(select(Appointment).where(Appointment.reference == reference)).first()
    customer = db.get(Customer, appointment.customer_id) if appointment else None
    if not appointment or not customer or customer.phone != phone:
        raise HTTPException(
            status_code=404, detail="Agendamento não encontrado. Confira o telefone e o código."
        )
    rows = list(
        db.scalars(
            select(Appointment)
            .where(Appointment.tenant_id == appointment.tenant_id, Appointment.customer_id == customer.id)
            .order_by(Appointment.start_at.desc())
            .limit(100)
        ).all()
    )
    results = []
    for row in rows:
        new_token = new_opaque_token(32)
        row.manage_token_hash = hash_token(new_token)
        results.append(_serialize_public(db, row, token=new_token, include_token=True))
    log_audit(
        db,
        "appointment.public_lookup",
        tenant_id=appointment.tenant_id,
        entity_type="customer",
        entity_id=customer.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return results
