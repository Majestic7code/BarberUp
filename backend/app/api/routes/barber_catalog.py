from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, client_ip, require_tenant
from app.core.security import normalize_email, normalize_phone
from app.core.timeutils import utcnow
from app.db.models import (
    Appointment,
    Customer,
    Professional,
    ProfessionalService,
    Service,
    TenantMember,
)
from app.db.session import get_db
from app.schemas.barber import (
    AppointmentOut,
    CustomerCreateIn,
    CustomerOut,
    CustomerUpdateIn,
    ProfessionalIn,
    ProfessionalOut,
    ProfessionalUpdateIn,
    ServiceIn,
    ServiceOut,
    ServiceUpdateIn,
)
from app.schemas.common import MessageOut
from app.services.audit import log_audit
from app.services.barber_helpers import (
    barber_professional_ids,
    owned_customer,
    owned_professional,
    owned_service,
    serialize_appointments,
    serialize_customers,
    serialize_professionals,
    serialize_services,
)
from app.services.booking import seed_professional_schedule

router = APIRouter(prefix="/barber", tags=["Painel da barbearia"])
WRITE = ("owner", "manager")


def _validate_professional_ids(db: Session, ctx: TenantContext, ids: list[int]) -> list[int]:
    unique_ids = list(dict.fromkeys(ids))
    if not unique_ids:
        return []
    found = set(
        db.scalars(
            select(Professional.id).where(
                Professional.tenant_id == ctx.tenant.id,
                Professional.deleted_at.is_(None),
                Professional.id.in_(unique_ids),
            )
        ).all()
    )
    if found != set(unique_ids):
        raise HTTPException(status_code=422, detail="Profissional inválido para esta barbearia")
    return unique_ids


def _validate_service_ids(db: Session, ctx: TenantContext, ids: list[int]) -> list[int]:
    unique_ids = list(dict.fromkeys(ids))
    if not unique_ids:
        return []
    found = set(
        db.scalars(
            select(Service.id).where(
                Service.tenant_id == ctx.tenant.id, Service.deleted_at.is_(None), Service.id.in_(unique_ids)
            )
        ).all()
    )
    if found != set(unique_ids):
        raise HTTPException(status_code=422, detail="Serviço inválido para esta barbearia")
    return unique_ids


# ---------------------------------------------------------------- Services
@router.get("/services", response_model=list[ServiceOut])
def list_services(
    include_inactive: bool = False,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(Service).where(Service.tenant_id == ctx.tenant.id, Service.deleted_at.is_(None))
    if not include_inactive:
        stmt = stmt.where(Service.is_active.is_(True))
    services = list(db.scalars(stmt.order_by(Service.sort_order, Service.name)).all())
    return serialize_services(db, services)


@router.post("/services", response_model=ServiceOut, status_code=201)
def create_service(
    data: ServiceIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    name = data.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Informe o nome do serviço")
    # A constraint UNIQUE (tenant_id, name) cobre também serviços removidos (soft delete),
    # que permanecem referenciados pelo histórico de atendimentos.
    duplicate = db.scalars(
        select(Service.id).where(
            Service.tenant_id == ctx.tenant.id,
            func.lower(Service.name) == name.lower(),
        )
    ).first()
    if duplicate:
        raise HTTPException(status_code=409, detail="Já existe um serviço com este nome")
    service = Service(
        tenant_id=ctx.tenant.id,
        name=name,
        description=data.description,
        category=data.category,
        price_cents=data.price_cents,
        duration_minutes=data.duration_minutes,
        is_active=data.is_active,
        sort_order=data.sort_order,
    )
    db.add(service)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Já existe um serviço com este nome") from None
    if data.professional_ids is None:
        professional_ids = list(
            db.scalars(
                select(Professional.id).where(
                    Professional.tenant_id == ctx.tenant.id,
                    Professional.deleted_at.is_(None),
                    Professional.is_active.is_(True),
                )
            ).all()
        )
    else:
        professional_ids = _validate_professional_ids(db, ctx, data.professional_ids)
    for professional_id in professional_ids:
        db.add(
            ProfessionalService(
                tenant_id=ctx.tenant.id, professional_id=professional_id, service_id=service.id
            )
        )
    log_audit(
        db,
        "service.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="service",
        entity_id=service.id,
        meta={"name": name, "price_cents": data.price_cents},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_services(db, [service])[0]


@router.patch("/services/{service_id}", response_model=ServiceOut)
def update_service(
    service_id: int,
    data: ServiceUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    service = owned_service(db, ctx, service_id)
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"]:
        new_name = changes["name"].strip()
        if not new_name:
            raise HTTPException(status_code=422, detail="Informe o nome do serviço")
        duplicate = db.scalars(
            select(Service.id).where(
                Service.tenant_id == ctx.tenant.id,
                func.lower(Service.name) == new_name.lower(),
                Service.id != service.id,
            )
        ).first()
        if duplicate:
            raise HTTPException(status_code=409, detail="Já existe um serviço com este nome")
        changes["name"] = new_name
    professional_ids = changes.pop("professional_ids", None)
    for key, value in changes.items():
        setattr(service, key, value)
    if professional_ids is not None:
        valid_ids = _validate_professional_ids(db, ctx, professional_ids)
        existing = db.scalars(
            select(ProfessionalService).where(
                ProfessionalService.tenant_id == ctx.tenant.id, ProfessionalService.service_id == service.id
            )
        ).all()
        for link in existing:
            db.delete(link)
        db.flush()
        for professional_id in valid_ids:
            db.add(
                ProfessionalService(
                    tenant_id=ctx.tenant.id, professional_id=professional_id, service_id=service.id
                )
            )
    log_audit(
        db,
        "service.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="service",
        entity_id=service.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Já existe um serviço com este nome") from None
    return serialize_services(db, [service])[0]


@router.delete("/services/{service_id}", response_model=MessageOut)
def delete_service(
    service_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    service = owned_service(db, ctx, service_id)
    future = db.scalars(
        select(Appointment.id)
        .where(
            Appointment.tenant_id == ctx.tenant.id,
            Appointment.service_id == service.id,
            Appointment.status.in_(("pending", "confirmed", "in_progress")),
            Appointment.start_at >= utcnow(),
        )
        .limit(1)
    ).first()
    if future:
        raise HTTPException(
            status_code=409, detail="Serviço possui agendamentos futuros. Desative-o em vez de excluir."
        )
    service.deleted_at = utcnow()
    service.is_active = False
    db.execute(
        ProfessionalService.__table__.delete().where(
            ProfessionalService.tenant_id == ctx.tenant.id, ProfessionalService.service_id == service.id
        )
    )
    log_audit(
        db,
        "service.deleted",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="service",
        entity_id=service.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return {"message": "Serviço removido"}


# ---------------------------------------------------------------- Professionals
def _sync_barber_membership(db: Session, ctx: TenantContext, professional: Professional, active: bool) -> None:
    """Ativar/desativar um profissional reflete no vínculo de acesso do barbeiro vinculado."""
    if not professional.user_id:
        return
    member = db.scalars(
        select(TenantMember).where(
            TenantMember.tenant_id == ctx.tenant.id,
            TenantMember.user_id == professional.user_id,
            TenantMember.role == "barber",
        )
    ).first()
    if member:
        member.is_active = active


@router.get("/me/professional", response_model=ProfessionalOut | None)
def my_professional(
    ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    """Profissional vinculado ao usuário logado (usado pelo painel do papel barber)."""
    if ctx.role != "barber":
        return None
    professional = db.scalars(
        select(Professional)
        .where(
            Professional.tenant_id == ctx.tenant.id,
            Professional.user_id == ctx.user.id,
            Professional.deleted_at.is_(None),
        )
        .order_by(Professional.id)
        .limit(1)
    ).first()
    return serialize_professionals(db, [professional])[0] if professional else None


@router.get("/professionals", response_model=list[ProfessionalOut])
def list_professionals(
    include_inactive: bool = False,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(Professional).where(
        Professional.tenant_id == ctx.tenant.id, Professional.deleted_at.is_(None)
    )
    if not include_inactive:
        stmt = stmt.where(Professional.is_active.is_(True))
    rows = list(db.scalars(stmt.order_by(Professional.sort_order, Professional.name)).all())
    return serialize_professionals(db, rows)


@router.post("/professionals", response_model=ProfessionalOut, status_code=201)
def create_professional(
    data: ProfessionalIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    service_ids = _validate_service_ids(db, ctx, data.service_ids)
    professional = Professional(
        tenant_id=ctx.tenant.id,
        name=data.name.strip(),
        bio=data.bio,
        avatar_url=data.avatar_url,
        phone=data.phone,
        email=str(data.email) if data.email else None,
        is_active=data.is_active,
        sort_order=data.sort_order,
    )
    db.add(professional)
    db.flush()
    for service_id in service_ids:
        db.add(
            ProfessionalService(
                tenant_id=ctx.tenant.id, professional_id=professional.id, service_id=service_id
            )
        )
    seed_professional_schedule(db, ctx.tenant.id, professional.id)
    log_audit(
        db,
        "professional.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="professional",
        entity_id=professional.id,
        meta={"name": professional.name},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_professionals(db, [professional])[0]


@router.patch("/professionals/{professional_id}", response_model=ProfessionalOut)
def update_professional(
    professional_id: int,
    data: ProfessionalUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    professional = owned_professional(db, ctx, professional_id)
    changes = data.model_dump(exclude_unset=True)
    service_ids = changes.pop("service_ids", None)
    if "email" in changes and changes["email"] is not None:
        changes["email"] = str(changes["email"])
    for key, value in changes.items():
        setattr(professional, key, value)
    if "is_active" in changes:
        _sync_barber_membership(db, ctx, professional, bool(changes["is_active"]))
    if service_ids is not None:
        valid_ids = _validate_service_ids(db, ctx, service_ids)
        existing = db.scalars(
            select(ProfessionalService).where(
                ProfessionalService.tenant_id == ctx.tenant.id,
                ProfessionalService.professional_id == professional.id,
            )
        ).all()
        for link in existing:
            db.delete(link)
        db.flush()
        for service_id in valid_ids:
            db.add(
                ProfessionalService(
                    tenant_id=ctx.tenant.id, professional_id=professional.id, service_id=service_id
                )
            )
    log_audit(
        db,
        "professional.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="professional",
        entity_id=professional.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_professionals(db, [professional])[0]


@router.delete("/professionals/{professional_id}", response_model=MessageOut)
def delete_professional(
    professional_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    professional = owned_professional(db, ctx, professional_id)
    future = db.scalars(
        select(Appointment.id)
        .where(
            Appointment.tenant_id == ctx.tenant.id,
            Appointment.professional_id == professional.id,
            Appointment.status.in_(("pending", "confirmed", "in_progress")),
            Appointment.start_at >= utcnow(),
        )
        .limit(1)
    ).first()
    if future:
        raise HTTPException(
            status_code=409, detail="Profissional possui agendamentos futuros. Desative-o em vez de excluir."
        )
    professional.deleted_at = utcnow()
    professional.is_active = False
    _sync_barber_membership(db, ctx, professional, False)
    db.execute(
        ProfessionalService.__table__.delete().where(
            ProfessionalService.tenant_id == ctx.tenant.id,
            ProfessionalService.professional_id == professional.id,
        )
    )
    log_audit(
        db,
        "professional.deleted",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="professional",
        entity_id=professional.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return {"message": "Profissional removido"}


# ---------------------------------------------------------------- Customers
def _ensure_customer_visible(db: Session, ctx: TenantContext, customer: Customer) -> None:
    """Barbeiro só acessa clientes com os quais já tem atendimento no próprio expediente."""
    if ctx.role != "barber":
        return
    own_ids = barber_professional_ids(db, ctx)
    exists = db.scalars(
        select(Appointment.id)
        .where(
            Appointment.tenant_id == ctx.tenant.id,
            Appointment.customer_id == customer.id,
            Appointment.professional_id.in_(own_ids),
        )
        .limit(1)
    ).first()
    if not exists:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")


@router.get("/customers")
def list_customers(
    search: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(Customer).where(Customer.tenant_id == ctx.tenant.id, Customer.deleted_at.is_(None))
    if ctx.role == "barber":
        own_ids = barber_professional_ids(db, ctx)
        stmt = stmt.where(
            Customer.id.in_(
                select(Appointment.customer_id).where(
                    Appointment.tenant_id == ctx.tenant.id,
                    Appointment.professional_id.in_(own_ids),
                )
            )
        )
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        digits = normalize_phone(search)
        conditions = [
            func.lower(Customer.name).like(pattern),
            func.lower(func.coalesce(Customer.email, "")).like(pattern),
        ]
        if digits:
            conditions.append(Customer.phone.like(f"%{digits}%"))
        stmt = stmt.where(or_(*conditions))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(
        db.scalars(stmt.order_by(Customer.name).offset((page - 1) * page_size).limit(page_size)).all()
    )
    return {
        "items": [c.model_dump(mode="json") for c in serialize_customers(db, rows)],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/customers", response_model=CustomerOut, status_code=201)
def create_customer(
    data: CustomerCreateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    phone = normalize_phone(data.phone)
    existing = db.scalars(
        select(Customer).where(Customer.tenant_id == ctx.tenant.id, Customer.phone == phone)
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="Já existe um cliente com este telefone")
    customer = Customer(
        tenant_id=ctx.tenant.id,
        name=data.name.strip(),
        email=normalize_email(str(data.email)) if data.email else None,
        phone=phone,
        notes=data.notes,
        consent_marketing=data.consent_marketing,
        consent_email=data.consent_email,
        created_by_user_id=ctx.user.id,
    )
    db.add(customer)
    db.flush()
    log_audit(
        db,
        "customer.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="customer",
        entity_id=customer.id,
        meta={"name": customer.name},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_customers(db, [customer])[0]


@router.get("/customers/{customer_id}", response_model=CustomerOut)
def get_customer(
    customer_id: int, ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    customer = owned_customer(db, ctx, customer_id)
    _ensure_customer_visible(db, ctx, customer)
    return serialize_customers(db, [customer])[0]


@router.get("/customers/{customer_id}/appointments", response_model=list[AppointmentOut])
def customer_appointments(
    customer_id: int,
    limit: int = Query(default=50, ge=1, le=200),
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    customer = owned_customer(db, ctx, customer_id)
    _ensure_customer_visible(db, ctx, customer)
    rows = list(
        db.scalars(
            select(Appointment)
            .where(Appointment.tenant_id == ctx.tenant.id, Appointment.customer_id == customer.id)
            .order_by(Appointment.start_at.desc())
            .limit(limit)
        ).all()
    )
    return serialize_appointments(db, rows)


@router.patch("/customers/{customer_id}", response_model=CustomerOut)
def update_customer(
    customer_id: int,
    data: CustomerUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    customer = owned_customer(db, ctx, customer_id)
    changes = data.model_dump(exclude_unset=True)
    if "phone" in changes and changes["phone"]:
        new_phone = normalize_phone(changes["phone"])
        clash = db.scalars(
            select(Customer.id).where(
                Customer.tenant_id == ctx.tenant.id, Customer.phone == new_phone, Customer.id != customer.id
            )
        ).first()
        if clash:
            raise HTTPException(status_code=409, detail="Já existe um cliente com este telefone")
        changes["phone"] = new_phone
    if "email" in changes and changes["email"] is not None:
        changes["email"] = normalize_email(str(changes["email"]))
    if "name" in changes and changes["name"]:
        changes["name"] = changes["name"].strip()
    for key, value in changes.items():
        setattr(customer, key, value)
    log_audit(
        db,
        "customer.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="customer",
        entity_id=customer.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_customers(db, [customer])[0]


@router.get("/customers/{customer_id}/export")
def export_customer_data(
    customer_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    customer = owned_customer(db, ctx, customer_id)
    appointments = list(
        db.scalars(
            select(Appointment)
            .where(Appointment.tenant_id == ctx.tenant.id, Appointment.customer_id == customer.id)
            .order_by(Appointment.start_at.desc())
        ).all()
    )
    log_audit(
        db,
        "customer.data_exported",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="customer",
        entity_id=customer.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return {
        "customer": serialize_customers(db, [customer])[0].model_dump(mode="json"),
        "appointments": [
            {
                "reference": a.reference,
                "start_at": a.start_at.isoformat() + "Z",
                "end_at": a.end_at.isoformat() + "Z",
                "status": a.status,
                "price_cents": a.price_cents,
                "notes": a.notes,
            }
            for a in appointments
        ],
        "exported_at": utcnow().isoformat() + "Z",
    }


@router.post("/customers/{customer_id}/anonymize", response_model=MessageOut)
def anonymize_customer(
    customer_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    customer = owned_customer(db, ctx, customer_id)
    if customer.anonymized_at is not None:
        return {"message": "Cliente já anonimizado"}
    customer.name = "Cliente anonimizado"
    customer.email = None
    customer.phone = f"anon-{ctx.tenant.id}-{customer.id}-{utcnow().strftime('%Y%m%d%H%M%S')}"
    customer.notes = None
    customer.consent_marketing = False
    customer.consent_email = False
    customer.user_id = None
    customer.anonymized_at = utcnow()
    log_audit(
        db,
        "customer.anonymized",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="customer",
        entity_id=customer.id,
        ip_address=client_ip(request),
    )
    db.commit()
    return {"message": "Dados pessoais anonimizados conforme a LGPD"}
