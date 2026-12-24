from datetime import date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.core.security import hash_token, new_opaque_token, new_reference
from app.core.timeutils import (
    local_to_utc_naive,
    minutes_from_midnight,
    period_bounds_utc,
    utc_naive_to_local,
    utcnow,
)
from app.db.models import (
    Appointment,
    AppointmentStatusHistory,
    BusinessHours,
    Professional,
    ProfessionalSchedule,
    ProfessionalService,
    ScheduleBlock,
    Service,
    Tenant,
)
from app.schemas.barber import BookingRules

BLOCKING_STATUSES = ("pending", "confirmed", "in_progress")
ACTIVE_OVERLAP_EXCLUDED = ("cancelled", "no_show")
VALID_STATUSES = ("pending", "confirmed", "in_progress", "completed", "cancelled", "no_show")
STATUS_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "pending": ("confirmed", "cancelled", "no_show"),
    "confirmed": ("in_progress", "completed", "cancelled", "no_show"),
    "in_progress": ("completed", "cancelled", "no_show"),
    "completed": (),
    "cancelled": (),
    "no_show": (),
}


def get_booking_rules(tenant: Tenant) -> BookingRules:
    raw = (tenant.settings or {}).get("booking_rules", {})
    return BookingRules(**{k: v for k, v in raw.items() if k in BookingRules.model_fields})


def seed_default_business_hours(db: Session, tenant_id: int) -> None:
    for weekday in range(7):
        if weekday <= 4:
            row = BusinessHours(
                tenant_id=tenant_id,
                weekday=weekday,
                is_open=True,
                open_time=time(9, 0),
                close_time=time(19, 0),
                break_start=time(12, 0),
                break_end=time(13, 0),
            )
        elif weekday == 5:
            row = BusinessHours(
                tenant_id=tenant_id,
                weekday=weekday,
                is_open=True,
                open_time=time(9, 0),
                close_time=time(14, 0),
                break_start=None,
                break_end=None,
            )
        else:
            row = BusinessHours(
                tenant_id=tenant_id,
                weekday=weekday,
                is_open=False,
                open_time=time(9, 0),
                close_time=time(19, 0),
                break_start=None,
                break_end=None,
            )
        db.add(row)


def seed_professional_schedule(db: Session, tenant_id: int, professional_id: int) -> None:
    hours = {
        h.weekday: h
        for h in db.scalars(select(BusinessHours).where(BusinessHours.tenant_id == tenant_id)).all()
    }
    for weekday in range(7):
        h = hours.get(weekday)
        row = ProfessionalSchedule(
            tenant_id=tenant_id,
            professional_id=professional_id,
            weekday=weekday,
            is_available=bool(h.is_open) if h else False,
            start_time=h.open_time if h else time(9, 0),
            end_time=h.close_time if h else time(19, 0),
            break_start=h.break_start if h else None,
            break_end=h.break_end if h else None,
        )
        db.add(row)


def _get_hours_for_day(db: Session, tenant: Tenant, professional_id: int, weekday: int) -> dict | None:
    business = db.scalars(
        select(BusinessHours).where(BusinessHours.tenant_id == tenant.id, BusinessHours.weekday == weekday)
    ).first()
    if not business or not business.is_open:
        return None
    schedule = db.scalars(
        select(ProfessionalSchedule).where(
            ProfessionalSchedule.tenant_id == tenant.id,
            ProfessionalSchedule.professional_id == professional_id,
            ProfessionalSchedule.weekday == weekday,
        )
    ).first()
    if schedule is not None:
        if not schedule.is_available:
            return None
        start = max(schedule.start_time, business.open_time)
        end = min(schedule.end_time, business.close_time)
        if start >= end:
            return None
        break_start = schedule.break_start if schedule.break_start else business.break_start
        break_end = schedule.break_end if schedule.break_end else business.break_end
        if break_start and break_end and (break_end <= start or break_start >= end):
            break_start = break_end = None
        return {"start": start, "end": end, "break_start": break_start, "break_end": break_end}
    return {
        "start": business.open_time,
        "end": business.close_time,
        "break_start": business.break_start,
        "break_end": business.break_end,
    }


def _overlaps(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return a_start < b_end and a_end > b_start


def _existing_appointments(
    db: Session,
    tenant_id: int,
    professional_id: int,
    start_at: datetime,
    end_at: datetime,
    exclude_id: int | None = None,
) -> list[Appointment]:
    stmt = select(Appointment).where(
        Appointment.tenant_id == tenant_id,
        Appointment.professional_id == professional_id,
        Appointment.status.notin_(ACTIVE_OVERLAP_EXCLUDED),
        Appointment.start_at < end_at,
        Appointment.end_at > start_at,
    )
    if exclude_id:
        stmt = stmt.where(Appointment.id != exclude_id)
    return list(db.scalars(stmt).all())


def _blocks_for_range(
    db: Session, tenant_id: int, professional_id: int, start_at: datetime, end_at: datetime
) -> list[ScheduleBlock]:
    return list(
        db.scalars(
            select(ScheduleBlock).where(
                ScheduleBlock.tenant_id == tenant_id,
                or_(
                    ScheduleBlock.professional_id == professional_id, ScheduleBlock.professional_id.is_(None)
                ),
                ScheduleBlock.start_at < end_at,
                ScheduleBlock.end_at > start_at,
            )
        ).all()
    )


def get_public_tenant(db: Session, slug: str) -> Tenant:
    tenant = db.scalars(
        select(Tenant).where(Tenant.slug == slug.lower(), Tenant.deleted_at.is_(None))
    ).first()
    if not tenant or tenant.status != "active":
        raise HTTPException(status_code=404, detail="Barbearia não encontrada ou indisponível")
    return tenant


def get_professional_for_service(
    db: Session, tenant_id: int, professional_id: int, service_id: int
) -> tuple[Professional, Service]:
    professional = db.scalars(
        select(Professional).where(
            Professional.id == professional_id,
            Professional.tenant_id == tenant_id,
            Professional.deleted_at.is_(None),
            Professional.is_active.is_(True),
        )
    ).first()
    if not professional:
        raise HTTPException(status_code=404, detail="Profissional não encontrado")
    service = db.scalars(
        select(Service).where(
            Service.id == service_id,
            Service.tenant_id == tenant_id,
            Service.deleted_at.is_(None),
            Service.is_active.is_(True),
        )
    ).first()
    if not service:
        raise HTTPException(status_code=404, detail="Serviço não encontrado")
    link = db.scalars(
        select(ProfessionalService).where(
            ProfessionalService.tenant_id == tenant_id,
            ProfessionalService.professional_id == professional_id,
            ProfessionalService.service_id == service_id,
        )
    ).first()
    if not link:
        raise HTTPException(status_code=422, detail="Este profissional não realiza o serviço selecionado")
    return professional, service


def compute_slots(
    db: Session,
    tenant: Tenant,
    service: Service,
    professional_id: int,
    day: date,
    now: datetime | None = None,
) -> list[dict]:
    rules = get_booking_rules(tenant)
    now = now or utcnow()
    local_now = utc_naive_to_local(now, tenant.timezone)
    local_today = local_now.date()
    if day < local_today:
        return []
    if day > local_today + timedelta(days=rules.booking_max_advance_days):
        return []
    hours = _get_hours_for_day(db, tenant, professional_id, day.weekday())
    if not hours:
        return []
    day_start, day_end = period_bounds_utc(day, day, tenant.timezone)
    blocks = _blocks_for_range(db, tenant.id, professional_id, day_start, day_end)
    appointments = _existing_appointments(db, tenant.id, professional_id, day_start, day_end)
    open_min = minutes_from_midnight(hours["start"])
    close_min = minutes_from_midnight(hours["end"])
    break_start = minutes_from_midnight(hours["break_start"]) if hours["break_start"] else None
    break_end = minutes_from_midnight(hours["break_end"]) if hours["break_end"] else None
    duration = service.duration_minutes
    earliest = now + timedelta(minutes=rules.booking_min_advance_minutes)
    slots: list[dict] = []
    for minute in range(open_min, close_min - duration + 1, rules.slot_step_minutes):
        slot_end_min = minute + duration
        if break_start is not None and break_end is not None:
            if minute < break_end and slot_end_min > break_start:
                continue
        clock = time(minute // 60, minute % 60)
        start_at = local_to_utc_naive(day, clock, tenant.timezone)
        end_at = start_at + timedelta(minutes=duration)
        if start_at < earliest:
            continue
        if any(_overlaps(start_at, end_at, b.start_at, b.end_at) for b in blocks):
            continue
        if any(_overlaps(start_at, end_at, a.start_at, a.end_at) for a in appointments):
            continue
        slots.append({"start_at": start_at, "end_at": end_at, "label": clock.strftime("%H:%M")})
    return slots


def validate_booking_slot(
    db: Session,
    tenant: Tenant,
    service: Service,
    professional: Professional,
    start_at: datetime,
    *,
    for_public: bool = True,
    exclude_appointment_id: int | None = None,
) -> datetime:
    rules = get_booking_rules(tenant)
    now = utcnow()
    local_start = utc_naive_to_local(start_at, tenant.timezone)
    local_end = utc_naive_to_local(start_at + timedelta(minutes=service.duration_minutes), tenant.timezone)
    if local_end.date() != local_start.date():
        raise HTTPException(status_code=422, detail="O atendimento não pode ultrapassar a meia-noite")
    if for_public:
        if start_at < now + timedelta(minutes=rules.booking_min_advance_minutes):
            raise HTTPException(
                status_code=422, detail="Horário indisponível: antecedência mínima não respeitada"
            )
        if local_start.date() > utc_naive_to_local(now, tenant.timezone).date() + timedelta(
            days=rules.booking_max_advance_days
        ):
            raise HTTPException(status_code=422, detail="Data além do limite de agendamento")
    elif start_at < now.replace(second=0, microsecond=0) - timedelta(minutes=1):
        raise HTTPException(status_code=422, detail="Não é possível agendar em datas passadas")
    hours = _get_hours_for_day(db, tenant, professional.id, local_start.weekday())
    if not hours:
        raise HTTPException(status_code=422, detail="Barbearia ou profissional indisponível neste dia")
    start_min = minutes_from_midnight(local_start.time())
    end_min = minutes_from_midnight(local_end.time())
    if end_min == 0 and local_end.date() > local_start.date():
        end_min = 24 * 60
    if start_min < minutes_from_midnight(hours["start"]) or end_min > minutes_from_midnight(hours["end"]):
        raise HTTPException(status_code=422, detail="Horário fora do expediente")
    if hours["break_start"] and hours["break_end"]:
        b_start = minutes_from_midnight(hours["break_start"])
        b_end = minutes_from_midnight(hours["break_end"])
        if start_min < b_end and end_min > b_start:
            raise HTTPException(status_code=422, detail="Horário coincide com o intervalo do profissional")
    end_at = start_at + timedelta(minutes=service.duration_minutes)
    blocks = _blocks_for_range(db, tenant.id, professional.id, start_at, end_at)
    if blocks:
        raise HTTPException(status_code=409, detail="Horário bloqueado na agenda")
    conflicts = _existing_appointments(
        db, tenant.id, professional.id, start_at, end_at, exclude_appointment_id
    )
    if conflicts:
        raise HTTPException(status_code=409, detail="Horário já ocupado para este profissional")
    return end_at


def lock_professional(db: Session, tenant_id: int, professional_id: int) -> None:
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        db.execute(
            text("SELECT id FROM professionals WHERE id = :pid AND tenant_id = :tid FOR UPDATE"),
            {"pid": professional_id, "tid": tenant_id},
        )


def unique_reference(db: Session) -> str:
    for _ in range(20):
        ref = new_reference()
        if not db.scalars(select(Appointment.id).where(Appointment.reference == ref)).first():
            return ref
    raise HTTPException(status_code=500, detail="Não foi possível gerar referência única")


def create_appointment(
    db: Session,
    *,
    tenant: Tenant,
    service: Service,
    professional: Professional,
    customer_id: int,
    start_at: datetime,
    end_at: datetime,
    status: str,
    source: str,
    notes: str | None,
    actor_id: int | None,
) -> tuple[Appointment, str]:
    manage_token = new_opaque_token(32)
    appointment = Appointment(
        tenant_id=tenant.id,
        customer_id=customer_id,
        professional_id=professional.id,
        service_id=service.id,
        start_at=start_at,
        end_at=end_at,
        price_cents=service.price_cents,
        status=status,
        source=source,
        reference=unique_reference(db),
        manage_token_hash=hash_token(manage_token),
        notes=notes,
        created_by_user_id=actor_id,
    )
    db.add(appointment)
    try:
        db.flush()
    except Exception as exc:  # IntegrityError from overlap trigger/constraint
        db.rollback()
        from sqlalchemy.exc import IntegrityError

        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="Horário já ocupado para este profissional") from exc
        raise
    db.add(
        AppointmentStatusHistory(
            tenant_id=tenant.id,
            appointment_id=appointment.id,
            from_status=None,
            to_status=status,
            changed_by_user_id=actor_id,
            note="Agendamento criado",
        )
    )
    return appointment, manage_token
