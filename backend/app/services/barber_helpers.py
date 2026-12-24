from fastapi import HTTPException
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.api.deps import TenantContext
from app.core.security import normalize_email, normalize_phone
from app.db.models import (
    Appointment,
    Customer,
    Expense,
    Payment,
    Professional,
    ProfessionalService,
    ScheduleBlock,
    Service,
)
from app.schemas.barber import (
    AppointmentOut,
    BarbershopOut,
    CustomerOut,
    PaymentOut,
    ProfessionalOut,
    ScheduleBlockOut,
    ServiceOut,
)
from app.services.booking import get_booking_rules


def barber_professional_ids(db: Session, ctx: TenantContext) -> list[int]:
    """IDs de profissionais ativos vinculados ao usuário logado (para restringir o papel barber)."""
    return list(
        db.scalars(
            select(Professional.id).where(
                Professional.tenant_id == ctx.tenant.id,
                Professional.user_id == ctx.user.id,
                Professional.deleted_at.is_(None),
                Professional.is_active.is_(True),
            )
        ).all()
    )


def owned_service(db: Session, ctx: TenantContext, service_id: int) -> Service:
    row = db.scalars(
        select(Service).where(
            Service.id == service_id, Service.tenant_id == ctx.tenant.id, Service.deleted_at.is_(None)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Serviço não encontrado")
    return row


def owned_professional(db: Session, ctx: TenantContext, professional_id: int) -> Professional:
    row = db.scalars(
        select(Professional).where(
            Professional.id == professional_id,
            Professional.tenant_id == ctx.tenant.id,
            Professional.deleted_at.is_(None),
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Profissional não encontrado")
    return row


def owned_customer(db: Session, ctx: TenantContext, customer_id: int) -> Customer:
    row = db.scalars(
        select(Customer).where(
            Customer.id == customer_id, Customer.tenant_id == ctx.tenant.id, Customer.deleted_at.is_(None)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")
    return row


def owned_appointment(db: Session, ctx: TenantContext, appointment_id: int) -> Appointment:
    row = db.scalars(
        select(Appointment).where(Appointment.id == appointment_id, Appointment.tenant_id == ctx.tenant.id)
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Agendamento não encontrado")
    return row


def owned_payment(db: Session, ctx: TenantContext, payment_id: int) -> Payment:
    row = db.scalars(
        select(Payment).where(Payment.id == payment_id, Payment.tenant_id == ctx.tenant.id)
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Pagamento não encontrado")
    return row


def owned_expense(db: Session, ctx: TenantContext, expense_id: int) -> Expense:
    row = db.scalars(
        select(Expense).where(Expense.id == expense_id, Expense.tenant_id == ctx.tenant.id)
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Despesa não encontrada")
    return row


def owned_block(db: Session, ctx: TenantContext, block_id: int) -> ScheduleBlock:
    row = db.scalars(
        select(ScheduleBlock).where(ScheduleBlock.id == block_id, ScheduleBlock.tenant_id == ctx.tenant.id)
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Bloqueio não encontrado")
    return row


def serialize_services(db: Session, services: list[Service]) -> list[ServiceOut]:
    if not services:
        return []
    ids = [s.id for s in services]
    rows = db.execute(
        select(ProfessionalService.service_id, ProfessionalService.professional_id).where(
            ProfessionalService.tenant_id == services[0].tenant_id, ProfessionalService.service_id.in_(ids)
        )
    ).all()
    by_service: dict[int, list[int]] = {}
    for service_id, professional_id in rows:
        by_service.setdefault(service_id, []).append(professional_id)
    return [
        ServiceOut(
            id=s.id,
            name=s.name,
            description=s.description,
            category=s.category,
            price_cents=s.price_cents,
            duration_minutes=s.duration_minutes,
            is_active=s.is_active,
            sort_order=s.sort_order,
            professional_ids=by_service.get(s.id, []),
        )
        for s in services
    ]


def serialize_professionals(db: Session, professionals: list[Professional]) -> list[ProfessionalOut]:
    if not professionals:
        return []
    ids = [p.id for p in professionals]
    rows = db.execute(
        select(ProfessionalService.professional_id, ProfessionalService.service_id).where(
            ProfessionalService.tenant_id == professionals[0].tenant_id,
            ProfessionalService.professional_id.in_(ids),
        )
    ).all()
    by_prof: dict[int, list[int]] = {}
    for professional_id, service_id in rows:
        by_prof.setdefault(professional_id, []).append(service_id)
    return [
        ProfessionalOut(
            id=p.id,
            name=p.name,
            bio=p.bio,
            avatar_url=p.avatar_url,
            phone=p.phone,
            email=p.email,
            is_active=p.is_active,
            sort_order=p.sort_order,
            service_ids=by_prof.get(p.id, []),
        )
        for p in professionals
    ]


def serialize_customers(db: Session, customers: list[Customer]) -> list[CustomerOut]:
    if not customers:
        return []
    tenant_id = customers[0].tenant_id
    ids = [c.id for c in customers]
    stats_rows = db.execute(
        select(
            Appointment.customer_id,
            func.count(Appointment.id),
            func.sum(case((Appointment.status == "completed", 1), else_=0)),
            func.max(case((Appointment.status == "completed", Appointment.start_at), else_=None)),
        )
        .where(Appointment.tenant_id == tenant_id, Appointment.customer_id.in_(ids))
        .group_by(Appointment.customer_id)
    ).all()
    stats = {
        row[0]: {"total": row[1] or 0, "completed": int(row[2] or 0), "last": row[3]} for row in stats_rows
    }
    paid_rows = db.execute(
        select(Appointment.customer_id, func.coalesce(func.sum(Payment.amount_cents), 0))
        .join(Appointment, Appointment.id == Payment.appointment_id)
        .where(Payment.tenant_id == tenant_id, Payment.status == "paid", Appointment.customer_id.in_(ids))
        .group_by(Appointment.customer_id)
    ).all()
    paid = {row[0]: int(row[1] or 0) for row in paid_rows}
    result = []
    for c in customers:
        s = stats.get(c.id, {"total": 0, "completed": 0, "last": None})
        result.append(
            CustomerOut(
                id=c.id,
                user_id=c.user_id,
                name=c.name,
                email=c.email,
                phone=c.phone,
                notes=c.notes,
                consent_marketing=c.consent_marketing,
                consent_email=c.consent_email,
                anonymized_at=c.anonymized_at,
                created_at=c.created_at,
                updated_at=c.updated_at,
                appointments_count=s["total"],
                completed_count=s["completed"],
                last_visit_at=s["last"],
                total_spent_cents=paid.get(c.id, 0),
            )
        )
    return result


def serialize_appointments(db: Session, appointments: list[Appointment]) -> list[AppointmentOut]:
    if not appointments:
        return []
    tenant_id = appointments[0].tenant_id
    customer_ids = {a.customer_id for a in appointments}
    professional_ids = {a.professional_id for a in appointments}
    service_ids = {a.service_id for a in appointments}
    appointment_ids = [a.id for a in appointments]
    customers = {
        c.id: c
        for c in db.scalars(
            select(Customer).where(Customer.tenant_id == tenant_id, Customer.id.in_(customer_ids))
        ).all()
    }
    professionals = {
        p.id: p
        for p in db.scalars(
            select(Professional).where(
                Professional.tenant_id == tenant_id, Professional.id.in_(professional_ids)
            )
        ).all()
    }
    services = {
        s.id: s
        for s in db.scalars(
            select(Service).where(Service.tenant_id == tenant_id, Service.id.in_(service_ids))
        ).all()
    }
    paid = dict(
        db.execute(
            select(Payment.appointment_id, func.coalesce(func.sum(Payment.amount_cents), 0))
            .where(
                Payment.tenant_id == tenant_id,
                Payment.appointment_id.in_(appointment_ids),
                Payment.status == "paid",
            )
            .group_by(Payment.appointment_id)
        ).all()
    )
    result = []
    for a in appointments:
        c = customers.get(a.customer_id)
        p = professionals.get(a.professional_id)
        s = services.get(a.service_id)
        result.append(
            AppointmentOut(
                id=a.id,
                reference=a.reference,
                customer={
                    "id": a.customer_id,
                    "name": c.name if c else "Cliente removido",
                    "phone": c.phone if c else "",
                    "email": c.email if c else None,
                },
                professional={"id": a.professional_id, "name": p.name if p else "Profissional removido"},
                service={
                    "id": a.service_id,
                    "name": s.name if s else "Serviço removido",
                    "duration_minutes": s.duration_minutes if s else 0,
                    "price_cents": s.price_cents if s else a.price_cents,
                    "category": s.category if s else None,
                },
                start_at=a.start_at,
                end_at=a.end_at,
                price_cents=a.price_cents,
                status=a.status,
                source=a.source,
                notes=a.notes,
                cancellation_reason=a.cancellation_reason,
                cancelled_at=a.cancelled_at,
                completed_at=a.completed_at,
                created_at=a.created_at,
                updated_at=a.updated_at,
                paid_cents=int(paid.get(a.id, 0)),
            )
        )
    return result


def serialize_payments(db: Session, payments: list[Payment]) -> list[PaymentOut]:
    if not payments:
        return []
    tenant_id = payments[0].tenant_id
    appt_ids = {p.appointment_id for p in payments if p.appointment_id}
    appts = (
        {
            a.id: a
            for a in db.scalars(
                select(Appointment).where(Appointment.tenant_id == tenant_id, Appointment.id.in_(appt_ids))
            ).all()
        }
        if appt_ids
        else {}
    )
    customer_ids = {p.customer_id for p in payments if p.customer_id} | {
        a.customer_id for a in appts.values()
    }
    customers = (
        {
            c.id: c
            for c in db.scalars(
                select(Customer).where(Customer.tenant_id == tenant_id, Customer.id.in_(customer_ids))
            ).all()
        }
        if customer_ids
        else {}
    )
    result = []
    for p in payments:
        appt = appts.get(p.appointment_id) if p.appointment_id else None
        customer_id = p.customer_id or (appt.customer_id if appt else None)
        result.append(
            PaymentOut(
                id=p.id,
                appointment_id=p.appointment_id,
                appointment_reference=appt.reference if appt else None,
                customer_id=customer_id,
                customer_name=customers[customer_id].name if customer_id in customers else None,
                amount_cents=p.amount_cents,
                method=p.method,
                status=p.status,
                paid_at=p.paid_at,
                notes=p.notes,
                created_at=p.created_at,
            )
        )
    return result


def serialize_block(db: Session, block: ScheduleBlock) -> ScheduleBlockOut:
    professional = db.get(Professional, block.professional_id) if block.professional_id else None
    return ScheduleBlockOut(
        id=block.id,
        professional_id=block.professional_id,
        professional_name=professional.name if professional else None,
        start_at=block.start_at,
        end_at=block.end_at,
        reason=block.reason,
    )


def serialize_barbershop(tenant) -> BarbershopOut:
    return BarbershopOut(
        id=tenant.id,
        name=tenant.name,
        slug=tenant.slug,
        description=tenant.description,
        logo_url=tenant.logo_url,
        phone=tenant.phone,
        email=tenant.email,
        address=tenant.address,
        city=tenant.city,
        state=tenant.state,
        postal_code=tenant.postal_code,
        timezone=tenant.timezone,
        status=tenant.status,
        booking_rules=get_booking_rules(tenant),
    )


def find_or_create_booking_customer(
    db: Session,
    tenant_id: int,
    *,
    name: str,
    phone: str,
    email: str | None,
    consent_marketing: bool = False,
    consent_email: bool = True,
    actor_id: int | None = None,
) -> Customer:
    normalized_phone = normalize_phone(phone)
    normalized_email = normalize_email(email)
    customer = db.scalars(
        select(Customer).where(Customer.tenant_id == tenant_id, Customer.phone == normalized_phone)
    ).first()
    if customer:
        if customer.anonymized_at is not None:
            customer.name = name.strip()
            customer.email = normalized_email
            customer.anonymized_at = None
            customer.deleted_at = None
            customer.consent_marketing = consent_marketing
            customer.consent_email = consent_email
        else:
            if not customer.email and normalized_email:
                customer.email = normalized_email
            if consent_marketing:
                customer.consent_marketing = True
            if consent_email:
                customer.consent_email = True
        return customer
    customer = Customer(
        tenant_id=tenant_id,
        name=name.strip(),
        phone=normalized_phone,
        email=normalized_email,
        consent_marketing=consent_marketing,
        consent_email=consent_email,
        created_by_user_id=actor_id,
    )
    db.add(customer)
    db.flush()
    return customer
