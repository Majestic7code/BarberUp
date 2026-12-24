from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, client_ip, require_tenant
from app.core.security import normalize_phone
from app.core.timeutils import period_bounds_utc, utcnow
from app.db.models import (
    Appointment,
    AppointmentStatusHistory,
    Customer,
    User,
)
from app.db.session import get_db
from app.schemas.barber import (
    AppointmentCreateIn,
    AppointmentHistoryOut,
    AppointmentListOut,
    AppointmentOut,
    AppointmentStatusIn,
    AppointmentUpdateIn,
)
from app.services.audit import log_audit
from app.services.barber_helpers import (
    barber_professional_ids,
    find_or_create_booking_customer,
    owned_appointment,
    owned_customer,
    serialize_appointments,
)
from app.services.booking import (
    STATUS_TRANSITIONS,
    create_appointment,
    get_professional_for_service,
    lock_professional,
    validate_booking_slot,
)
from app.services.notifications import notify_event

router = APIRouter(prefix="/barber/appointments", tags=["Agendamentos"])


def _barber_scope_ids(db: Session, ctx: TenantContext) -> list[int] | None:
    """Para o papel barber, devolve apenas os profissionais vinculados ao usuário logado."""
    if ctx.role != "barber":
        return None
    return barber_professional_ids(db, ctx)


def _ensure_appointment_access(db: Session, ctx: TenantContext, appointment: Appointment) -> None:
    scope = _barber_scope_ids(db, ctx)
    if scope is not None and appointment.professional_id not in scope:
        # 404 evita revelar a existência de atendimentos de outros profissionais.
        raise HTTPException(status_code=404, detail="Agendamento não encontrado")


def _ensure_professional_allowed(db: Session, ctx: TenantContext, professional_id: int) -> None:
    scope = _barber_scope_ids(db, ctx)
    if scope is not None and professional_id not in scope:
        raise HTTPException(
            status_code=403, detail="Você só pode gerenciar atendimentos do seu próprio expediente"
        )


@router.get("", response_model=AppointmentListOut)
def list_appointments(
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    professional_id: int | None = None,
    customer_id: int | None = None,
    search: str | None = None,
    order: str = Query(default="asc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(Appointment).where(Appointment.tenant_id == ctx.tenant.id)
    scope = _barber_scope_ids(db, ctx)
    if scope is not None:
        stmt = stmt.where(Appointment.professional_id.in_(scope))
    if date_from:
        stmt = stmt.where(
            Appointment.start_at >= period_bounds_utc(date_from, date_from, ctx.tenant.timezone)[0]
        )
    if date_to:
        stmt = stmt.where(Appointment.start_at < period_bounds_utc(date_to, date_to, ctx.tenant.timezone)[1])
    if date_from and date_to and (date_to - date_from).days > 366:
        raise HTTPException(status_code=422, detail="Período máximo de 366 dias")
    if status:
        wanted = [s.strip() for s in status.split(",") if s.strip()]
        allowed = {"pending", "confirmed", "in_progress", "completed", "cancelled", "no_show"}
        if any(s not in allowed for s in wanted):
            raise HTTPException(status_code=422, detail="Status inválido")
        stmt = stmt.where(Appointment.status.in_(wanted))
    if professional_id:
        stmt = stmt.where(Appointment.professional_id == professional_id)
    if customer_id:
        stmt = stmt.where(Appointment.customer_id == customer_id)
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        digits = normalize_phone(search)
        stmt = stmt.join(Customer, Customer.id == Appointment.customer_id).where(
            or_(
                func.lower(Customer.name).like(pattern),
                Customer.phone.like(f"%{digits}%") if digits else func.lower(Customer.name).like(pattern),
                func.lower(Appointment.reference).like(pattern),
            )
        )
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    ordering = Appointment.start_at.asc() if order == "asc" else Appointment.start_at.desc()
    rows = list(
        db.scalars(
            stmt.order_by(ordering, Appointment.id).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {"items": serialize_appointments(db, rows), "total": total, "page": page, "page_size": page_size}


@router.get("/{appointment_id}", response_model=AppointmentOut)
def get_appointment(
    appointment_id: int, ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    appointment = owned_appointment(db, ctx, appointment_id)
    _ensure_appointment_access(db, ctx, appointment)
    return serialize_appointments(db, [appointment])[0]


@router.get("/{appointment_id}/history", response_model=list[AppointmentHistoryOut])
def appointment_history(
    appointment_id: int, ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    appointment = owned_appointment(db, ctx, appointment_id)
    _ensure_appointment_access(db, ctx, appointment)
    rows = list(
        db.scalars(
            select(AppointmentStatusHistory)
            .where(
                AppointmentStatusHistory.tenant_id == ctx.tenant.id,
                AppointmentStatusHistory.appointment_id == appointment.id,
            )
            .order_by(AppointmentStatusHistory.created_at, AppointmentStatusHistory.id)
        ).all()
    )
    user_ids = {r.changed_by_user_id for r in rows if r.changed_by_user_id}
    users = (
        {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()}
        if user_ids
        else {}
    )
    return [
        AppointmentHistoryOut(
            id=r.id,
            from_status=r.from_status,
            to_status=r.to_status,
            changed_by_name=users.get(r.changed_by_user_id),
            note=r.note,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post("", response_model=AppointmentOut, status_code=201)
def create_manual_appointment(
    data: AppointmentCreateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    _ensure_professional_allowed(db, ctx, data.professional_id)
    professional, service = get_professional_for_service(
        db, ctx.tenant.id, data.professional_id, data.service_id
    )
    if data.customer_id is not None:
        customer = owned_customer(db, ctx, data.customer_id)
        if customer.anonymized_at is not None:
            raise HTTPException(status_code=422, detail="Cliente anonimizado não pode ser agendado")
        if ctx.role == "barber":
            own_ids = _barber_scope_ids(db, ctx) or []
            visible = db.scalars(
                select(Appointment.id)
                .where(
                    Appointment.tenant_id == ctx.tenant.id,
                    Appointment.customer_id == customer.id,
                    Appointment.professional_id.in_(own_ids),
                )
                .limit(1)
            ).first()
            if not visible:
                raise HTTPException(status_code=404, detail="Cliente não encontrado")
    else:
        customer = find_or_create_booking_customer(
            db,
            ctx.tenant.id,
            name=data.customer_name or "",
            phone=data.customer_phone or "",
            email=str(data.customer_email) if data.customer_email else None,
            consent_marketing=data.customer_consent_marketing,
            consent_email=data.customer_consent_email,
            actor_id=ctx.user.id,
        )
    lock_professional(db, ctx.tenant.id, professional.id)
    try:
        end_at = validate_booking_slot(db, ctx.tenant, service, professional, data.start_at, for_public=False)
    except HTTPException:
        db.rollback()
        raise
    try:
        appointment, _ = create_appointment(
            db,
            tenant=ctx.tenant,
            service=service,
            professional=professional,
            customer_id=customer.id,
            start_at=data.start_at,
            end_at=end_at,
            status=data.status,
            source="panel",
            notes=data.notes,
            actor_id=ctx.user.id,
        )
    except HTTPException:
        raise
    notify_event(
        db,
        ctx.tenant,
        appointment,
        "booking_confirmed" if appointment.status == "confirmed" else "booking_created",
    )
    log_audit(
        db,
        "appointment.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"reference": appointment.reference, "start_at": appointment.start_at.isoformat()},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_appointments(db, [appointment])[0]


@router.patch("/{appointment_id}", response_model=AppointmentOut)
def update_appointment(
    appointment_id: int,
    data: AppointmentUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    appointment = owned_appointment(db, ctx, appointment_id)
    _ensure_appointment_access(db, ctx, appointment)
    if appointment.status in ("completed", "cancelled", "no_show"):
        raise HTTPException(
            status_code=409,
            detail="Agendamentos concluídos, cancelados ou não comparecidos não podem ser editados",
        )
    changes = data.model_dump(exclude_unset=True)
    new_professional_id = changes.get("professional_id", appointment.professional_id)
    new_service_id = changes.get("service_id", appointment.service_id)
    new_start = changes.get("start_at", appointment.start_at)
    time_or_resource_changed = (
        new_professional_id != appointment.professional_id
        or new_service_id != appointment.service_id
        or new_start != appointment.start_at
    )
    if time_or_resource_changed:
        _ensure_professional_allowed(db, ctx, new_professional_id)
        professional, service = get_professional_for_service(
            db, ctx.tenant.id, new_professional_id, new_service_id
        )
        lock_professional(db, ctx.tenant.id, professional.id)
        try:
            end_at = validate_booking_slot(
                db,
                ctx.tenant,
                service,
                professional,
                new_start,
                for_public=False,
                exclude_appointment_id=appointment.id,
            )
        except HTTPException:
            db.rollback()
            raise
        old_start = appointment.start_at
        old_status = appointment.status
        appointment.professional_id = professional.id
        appointment.service_id = service.id
        appointment.start_at = new_start
        appointment.end_at = end_at
        appointment.price_cents = service.price_cents
        db.add(
            AppointmentStatusHistory(
                tenant_id=ctx.tenant.id,
                appointment_id=appointment.id,
                from_status=old_status,
                to_status=old_status,
                changed_by_user_id=ctx.user.id,
                note="Agendamento reagendado/editado",
            )
        )
    if "notes" in changes:
        appointment.notes = changes["notes"]
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Horário já ocupado para este profissional") from None
    if time_or_resource_changed and appointment.start_at != old_start:
        notify_event(db, ctx.tenant, appointment, "booking_rescheduled")
    log_audit(
        db,
        "appointment.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_appointments(db, [appointment])[0]


@router.patch("/{appointment_id}/status", response_model=AppointmentOut)
def update_appointment_status(
    appointment_id: int,
    data: AppointmentStatusIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    appointment = owned_appointment(db, ctx, appointment_id)
    _ensure_appointment_access(db, ctx, appointment)
    current = appointment.status
    if data.status == current:
        return serialize_appointments(db, [appointment])[0]
    if data.status not in STATUS_TRANSITIONS.get(current, ()):
        raise HTTPException(
            status_code=409, detail=f"Não é possível alterar o status de '{current}' para '{data.status}'"
        )
    appointment.status = data.status
    now = utcnow()
    if data.status == "cancelled":
        appointment.cancelled_at = now
        appointment.cancellation_reason = (data.reason or data.note or "Cancelado")[:255]
    elif data.status == "completed":
        appointment.completed_at = now
    db.add(
        AppointmentStatusHistory(
            tenant_id=ctx.tenant.id,
            appointment_id=appointment.id,
            from_status=current,
            to_status=data.status,
            changed_by_user_id=ctx.user.id,
            note=(data.note or data.reason or None),
        )
    )
    if data.status == "confirmed":
        notify_event(db, ctx.tenant, appointment, "booking_confirmed")
    elif data.status == "cancelled":
        notify_event(db, ctx.tenant, appointment, "booking_cancelled")
    log_audit(
        db,
        "appointment.status_changed",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="appointment",
        entity_id=appointment.id,
        meta={"from": current, "to": data.status, "reason": data.reason},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_appointments(db, [appointment])[0]
