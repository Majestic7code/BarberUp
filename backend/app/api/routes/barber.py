from datetime import date
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, client_ip, require_tenant
from app.core.timeutils import (
    month_bounds,
    period_bounds_utc,
    utc_naive_to_local,
    utcnow,
    week_bounds,
)
from app.db.models import (
    Appointment,
    AuditLog,
    BusinessHours,
    Payment,
    ProfessionalSchedule,
    ScheduleBlock,
    Tenant,
)
from app.db.session import get_db
from app.schemas.barber import (
    AuditLogOut,
    BarbershopOut,
    BarbershopUpdateIn,
    BookingRules,
    BusinessHourOut,
    BusinessHoursUpdateIn,
    DashboardOut,
    PeriodSummary,
    ProfessionalScheduleOut,
    ProfessionalScheduleUpdateIn,
    ScheduleBlockIn,
    ScheduleBlockOut,
    TodaySummary,
)
from app.schemas.common import MessageOut
from app.services.audit import log_audit
from app.services.barber_helpers import (
    barber_professional_ids,
    owned_block,
    owned_professional,
    serialize_appointments,
    serialize_barbershop,
    serialize_block,
)

router = APIRouter(prefix="/barber", tags=["Painel da barbearia"])
WRITE = ("owner", "manager")
NO_SHOW_OR_CANCEL = ("cancelled", "no_show")


def _tz_valid(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except ZoneInfoNotFoundError:
        return False


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(
    period: str = Query(default="month", pattern="^(today|week|month|custom)$"),
    date_from: date | None = None,
    date_to: date | None = None,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    tenant = ctx.tenant
    now = utcnow()
    local_today = utc_naive_to_local(now, tenant.timezone).date()
    today_start, today_end = period_bounds_utc(local_today, local_today, tenant.timezone)
    own_ids = barber_professional_ids(db, ctx) if ctx.role == "barber" else None

    def _scope(stmt):
        if own_ids is not None:
            return stmt.where(Appointment.professional_id.in_(own_ids))
        return stmt

    def _paid_total(range_start, range_end) -> int:
        stmt = select(func.coalesce(func.sum(Payment.amount_cents), 0)).where(
            Payment.tenant_id == tenant.id,
            Payment.status == "paid",
            Payment.paid_at >= range_start,
            Payment.paid_at < range_end,
        )
        if own_ids is not None:
            stmt = stmt.join(Appointment, Appointment.id == Payment.appointment_id).where(
                Appointment.tenant_id == tenant.id,
                Appointment.professional_id.in_(own_ids),
            )
        return int(db.scalar(stmt) or 0)

    today_rows = list(
        db.scalars(
            _scope(
                select(Appointment).where(
                    Appointment.tenant_id == tenant.id,
                    Appointment.start_at >= today_start,
                    Appointment.start_at < today_end,
                )
            )
            .order_by(Appointment.start_at)
        ).all()
    )
    today_serialized = serialize_appointments(db, today_rows)
    counts = {
        status: 0 for status in ("pending", "confirmed", "in_progress", "completed", "cancelled", "no_show")
    }
    for row in today_rows:
        counts[row.status] = counts.get(row.status, 0) + 1
    today_expected = sum(r.price_cents for r in today_rows if r.status not in NO_SHOW_OR_CANCEL)
    today_received = _paid_total(today_start, today_end)
    today_summary = TodaySummary(
        date=local_today.isoformat(),
        total=len(today_rows),
        pending=counts["pending"],
        confirmed=counts["confirmed"],
        in_progress=counts["in_progress"],
        completed=counts["completed"],
        cancelled=counts["cancelled"],
        no_show=counts["no_show"],
        expected_revenue_cents=int(today_expected),
        received_cents=int(today_received),
    )

    upcoming_rows = list(
        db.scalars(
            _scope(
                select(Appointment).where(
                    Appointment.tenant_id == tenant.id,
                    Appointment.start_at >= now,
                    Appointment.status.in_(("pending", "confirmed")),
                )
            )
            .order_by(Appointment.start_at)
            .limit(5)
        ).all()
    )
    upcoming = serialize_appointments(db, upcoming_rows)

    if period == "custom":
        if not date_from or not date_to:
            raise HTTPException(
                status_code=422, detail="Informe date_from e date_to para o período personalizado"
            )
        if date_to < date_from:
            raise HTTPException(status_code=422, detail="date_to deve ser igual ou posterior a date_from")
        if (date_to - date_from).days > 366:
            raise HTTPException(status_code=422, detail="Período máximo de 366 dias")
        start_day, end_day = date_from, date_to
    elif period == "today":
        start_day = end_day = local_today
    elif period == "week":
        start_day, end_day = week_bounds(local_today)
    else:
        start_day, end_day = month_bounds(local_today)
    start_utc, end_utc = period_bounds_utc(start_day, end_day, tenant.timezone)

    grouped = db.execute(
        _scope(
            select(
                Appointment.status,
                func.count(Appointment.id),
                func.coalesce(func.sum(Appointment.price_cents), 0),
            ).where(
                Appointment.tenant_id == tenant.id,
                Appointment.start_at >= start_utc,
                Appointment.start_at < end_utc,
            )
        ).group_by(Appointment.status)
    ).all()
    period_counts = {status: int(count) for status, count, _ in grouped}
    total = sum(period_counts.values())
    expected = sum(int(value) for status, _, value in grouped if status not in NO_SHOW_OR_CANCEL)
    received = _paid_total(start_utc, end_utc)
    served = (
        db.scalar(
            _scope(
                select(func.count(func.distinct(Appointment.customer_id))).where(
                    Appointment.tenant_id == tenant.id,
                    Appointment.status == "completed",
                    Appointment.start_at >= start_utc,
                    Appointment.start_at < end_utc,
                )
            )
        )
        or 0
    )
    cancelled = period_counts.get("cancelled", 0)
    period_summary = PeriodSummary(
        date_from=start_day.isoformat(),
        date_to=end_day.isoformat(),
        total_appointments=total,
        completed=period_counts.get("completed", 0),
        cancelled=cancelled,
        no_show=period_counts.get("no_show", 0),
        pending=period_counts.get("pending", 0),
        confirmed=period_counts.get("confirmed", 0),
        cancellation_rate=round((cancelled / total * 100) if total else 0, 1),
        expected_revenue_cents=int(expected),
        received_cents=int(received),
        unique_customers_served=int(served),
    )
    month_first, month_last = month_bounds(local_today)
    month_start, month_end = period_bounds_utc(month_first, month_last, tenant.timezone)
    month_revenue = _paid_total(month_start, month_end)
    return {
        "today": today_summary,
        "today_appointments": today_serialized,
        "next_appointment": upcoming[0] if upcoming else None,
        "upcoming": upcoming,
        "period": period_summary,
        "month_revenue_cents": int(month_revenue),
    }


@router.get("/barbershop", response_model=BarbershopOut)
def get_barbershop(ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)):
    return serialize_barbershop(ctx.tenant)


@router.patch("/barbershop", response_model=BarbershopOut)
def update_barbershop(
    data: BarbershopUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    tenant = ctx.tenant
    changes = data.model_dump(exclude_unset=True)
    booking_rules = changes.pop("booking_rules", None)
    if "timezone" in changes and changes["timezone"] and not _tz_valid(changes["timezone"]):
        raise HTTPException(status_code=422, detail="Fuso horário inválido")
    if "slug" in changes and changes["slug"] and changes["slug"] != tenant.slug:
        clash = db.scalars(
            select(Tenant.id).where(Tenant.slug == changes["slug"], Tenant.id != tenant.id)
        ).first()
        if clash:
            raise HTTPException(status_code=409, detail="Este endereço público já está em uso")
    if "email" in changes and changes["email"] is not None:
        changes["email"] = str(changes["email"]).lower()
    if "state" in changes and changes["state"]:
        changes["state"] = changes["state"].upper()
    for key, value in changes.items():
        setattr(tenant, key, value)
    if booking_rules is not None:
        settings = dict(tenant.settings or {})
        settings["booking_rules"] = BookingRules(**booking_rules).model_dump()
        tenant.settings = settings
    log_audit(
        db,
        "barbershop.updated",
        tenant_id=tenant.id,
        actor=ctx.user,
        entity_type="tenant",
        entity_id=tenant.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(tenant)
    return serialize_barbershop(tenant)


@router.get("/business-hours", response_model=list[BusinessHourOut])
def get_business_hours(ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(BusinessHours).where(BusinessHours.tenant_id == ctx.tenant.id).order_by(BusinessHours.weekday)
    ).all()
    return [
        BusinessHourOut(
            weekday=r.weekday,
            is_open=r.is_open,
            open_time=r.open_time.strftime("%H:%M"),
            close_time=r.close_time.strftime("%H:%M"),
            break_start=r.break_start.strftime("%H:%M") if r.break_start else None,
            break_end=r.break_end.strftime("%H:%M") if r.break_end else None,
        )
        for r in rows
    ]


@router.put("/business-hours", response_model=list[BusinessHourOut])
def update_business_hours(
    data: BusinessHoursUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    rows = {
        r.weekday: r
        for r in db.scalars(select(BusinessHours).where(BusinessHours.tenant_id == ctx.tenant.id)).all()
    }
    for day in data.days:
        row = rows.get(day.weekday)
        if not row:
            row = BusinessHours(tenant_id=ctx.tenant.id, weekday=day.weekday)
            db.add(row)
        row.is_open = day.is_open
        row.open_time = _time(day.open_time)
        row.close_time = _time(day.close_time)
        row.break_start = _time(day.break_start) if day.break_start else None
        row.break_end = _time(day.break_end) if day.break_end else None
    log_audit(
        db,
        "business_hours.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="business_hours",
        ip_address=client_ip(request),
    )
    db.commit()
    return get_business_hours(ctx=ctx, db=db)


def _time(value: str):
    from datetime import time

    hour, minute = value.split(":")
    return time(int(hour), int(minute))


@router.get("/professionals/{professional_id}/schedule", response_model=list[ProfessionalScheduleOut])
def get_professional_schedule(
    professional_id: int, ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    professional = owned_professional(db, ctx, professional_id)
    rows = db.scalars(
        select(ProfessionalSchedule)
        .where(
            ProfessionalSchedule.tenant_id == ctx.tenant.id,
            ProfessionalSchedule.professional_id == professional.id,
        )
        .order_by(ProfessionalSchedule.weekday)
    ).all()
    return [
        ProfessionalScheduleOut(
            professional_id=r.professional_id,
            weekday=r.weekday,
            is_available=r.is_available,
            start_time=r.start_time.strftime("%H:%M"),
            end_time=r.end_time.strftime("%H:%M"),
            break_start=r.break_start.strftime("%H:%M") if r.break_start else None,
            break_end=r.break_end.strftime("%H:%M") if r.break_end else None,
        )
        for r in rows
    ]


@router.put("/professionals/{professional_id}/schedule", response_model=list[ProfessionalScheduleOut])
def update_professional_schedule(
    professional_id: int,
    data: ProfessionalScheduleUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    professional = owned_professional(db, ctx, professional_id)
    rows = {
        r.weekday: r
        for r in db.scalars(
            select(ProfessionalSchedule).where(ProfessionalSchedule.professional_id == professional.id)
        ).all()
    }
    for day in data.days:
        row = rows.get(day.weekday)
        if not row:
            row = ProfessionalSchedule(
                tenant_id=ctx.tenant.id, professional_id=professional.id, weekday=day.weekday
            )
            db.add(row)
        row.is_available = day.is_available
        row.start_time = _time(day.start_time)
        row.end_time = _time(day.end_time)
        row.break_start = _time(day.break_start) if day.break_start else None
        row.break_end = _time(day.break_end) if day.break_end else None
    log_audit(
        db,
        "professional_schedule.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="professional",
        entity_id=professional.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return get_professional_schedule(professional_id, ctx=ctx, db=db)


@router.get("/schedule-blocks", response_model=list[ScheduleBlockOut])
def list_schedule_blocks(
    date_from: date | None = None,
    date_to: date | None = None,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(ScheduleBlock).where(ScheduleBlock.tenant_id == ctx.tenant.id)
    if ctx.role == "barber":
        own_ids = barber_professional_ids(db, ctx)
        stmt = stmt.where(
            or_(ScheduleBlock.professional_id.is_(None), ScheduleBlock.professional_id.in_(own_ids))
        )
    if date_from:
        stmt = stmt.where(
            ScheduleBlock.end_at >= period_bounds_utc(date_from, date_from, ctx.tenant.timezone)[0]
        )
    if date_to:
        stmt = stmt.where(
            ScheduleBlock.start_at < period_bounds_utc(date_to, date_to, ctx.tenant.timezone)[1]
        )
    rows = db.scalars(stmt.order_by(ScheduleBlock.start_at)).all()
    return [serialize_block(db, row) for row in rows]


@router.post("/schedule-blocks", response_model=ScheduleBlockOut, status_code=201)
def create_schedule_block(
    data: ScheduleBlockIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    if data.professional_id is not None:
        owned_professional(db, ctx, data.professional_id)
    if data.end_at <= utcnow():
        raise HTTPException(status_code=422, detail="Não é possível criar bloqueio que já terminou")
    conflict_stmt = select(func.count(Appointment.id)).where(
        Appointment.tenant_id == ctx.tenant.id,
        Appointment.status.in_(("pending", "confirmed", "in_progress")),
        Appointment.start_at < data.end_at,
        Appointment.end_at > data.start_at,
    )
    if data.professional_id is not None:
        conflict_stmt = conflict_stmt.where(Appointment.professional_id == data.professional_id)
    conflicts = db.scalar(conflict_stmt) or 0
    if conflicts:
        raise HTTPException(
            status_code=409,
            detail=f"Existem {conflicts} agendamento(s) ativo(s) neste período. Reagende ou cancele antes de bloquear.",
        )
    block = ScheduleBlock(
        tenant_id=ctx.tenant.id,
        professional_id=data.professional_id,
        start_at=data.start_at,
        end_at=data.end_at,
        reason=data.reason,
        created_by_user_id=ctx.user.id,
    )
    db.add(block)
    db.flush()
    log_audit(
        db,
        "schedule_block.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="schedule_block",
        entity_id=block.id,
        meta={
            "professional_id": data.professional_id,
            "start_at": data.start_at.isoformat(),
            "end_at": data.end_at.isoformat(),
        },
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_block(db, block)


@router.delete("/schedule-blocks/{block_id}", response_model=MessageOut)
def delete_schedule_block(
    block_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    block = owned_block(db, ctx, block_id)
    db.delete(block)
    log_audit(
        db,
        "schedule_block.deleted",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="schedule_block",
        entity_id=block_id,
        ip_address=client_ip(request),
    )
    db.commit()
    return {"message": "Bloqueio removido"}


@router.get("/audit-logs")
def list_audit_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    ctx: TenantContext = Depends(require_tenant("owner")),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog).where(AuditLog.tenant_id == ctx.tenant.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [AuditLogOut.model_validate(r).model_dump(mode="json") for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
