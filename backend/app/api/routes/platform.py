from datetime import timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import require_superadmin
from app.core.config import settings as app_settings
from app.core.security import hash_password, normalize_email, slugify
from app.core.timeutils import utcnow
from app.db.models import (
    Appointment,
    AuditLog,
    Customer,
    Plan,
    PlatformSetting,
    Professional,
    Subscription,
    SubscriptionPayment,
    Tenant,
    TenantMember,
    User,
)
from app.db.session import get_db
from app.schemas.auth import UserOut
from app.schemas.common import MessageOut
from app.schemas.platform import (
    ManualSubscriptionPaymentIn,
    PlanIn,
    PlanOut,
    PlanUpdateIn,
    PlatformSettingsOut,
    PlatformStatsOut,
    PlatformUserOut,
    SubscriptionOut,
    SubscriptionPaymentOut,
    SubscriptionUpdateIn,
    TenantCreateIn,
    TenantOut,
    TenantUpdateIn,
    UserStatusIn,
)
from app.services.audit import log_audit
from app.services.billing import (
    create_stripe_checkout,
    create_subscription_for_tenant,
    get_latest_subscription,
    get_platform_stats,
    seed_default_plans,
    subscription_out,
)
from app.services.booking import seed_default_business_hours

router = APIRouter(prefix="/platform", tags=["Superadministrador"])


def _tz_valid(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except ZoneInfoNotFoundError:
        return False


def _unique_slug(db: Session, base: str, exclude_id: int | None = None) -> str:
    candidate = base
    index = 2
    while True:
        stmt = select(Tenant.id).where(Tenant.slug == candidate)
        if exclude_id:
            stmt = stmt.where(Tenant.id != exclude_id)
        if not db.scalars(stmt).first():
            return candidate
        candidate = f"{base[:65]}-{index}"
        index += 1


def _tenant_out(db: Session, tenant: Tenant) -> TenantOut:
    sub = get_latest_subscription(db, tenant.id)
    plan = db.get(Plan, sub.plan_id) if sub else None
    profs = (
        db.scalar(
            select(func.count(Professional.id)).where(
                Professional.tenant_id == tenant.id, Professional.deleted_at.is_(None)
            )
        )
        or 0
    )
    customers = (
        db.scalar(
            select(func.count(Customer.id)).where(
                Customer.tenant_id == tenant.id, Customer.deleted_at.is_(None)
            )
        )
        or 0
    )
    appointments = (
        db.scalar(select(func.count(Appointment.id)).where(Appointment.tenant_id == tenant.id)) or 0
    )
    return TenantOut(
        id=tenant.id,
        name=tenant.name,
        slug=tenant.slug,
        description=tenant.description,
        logo_url=tenant.logo_url,
        phone=tenant.phone,
        whatsapp=tenant.whatsapp,
        email=tenant.email,
        address=tenant.address,
        city=tenant.city,
        state=tenant.state,
        postal_code=tenant.postal_code,
        timezone=tenant.timezone,
        status=tenant.status,
        plan_id=sub.plan_id if sub else None,
        plan_name=plan.name if plan else None,
        subscription_status=sub.status if sub else None,
        professionals_count=profs,
        customers_count=customers,
        appointments_count=appointments,
        created_at=tenant.created_at,
    )


@router.get("/stats", response_model=PlatformStatsOut)
def platform_stats(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return get_platform_stats(db)


@router.get("/tenants")
def list_tenants(
    search: str | None = None,
    status: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    stmt = select(Tenant).where(Tenant.deleted_at.is_(None))
    if search:
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(Tenant.name).like(pattern), func.lower(Tenant.slug).like(pattern)))
    if status:
        stmt = stmt.where(Tenant.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    tenants = db.scalars(
        stmt.order_by(Tenant.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    ).all()
    items = [_tenant_out(db, t).model_dump(mode="json") for t in tenants]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/tenants", response_model=TenantOut, status_code=201)
def create_tenant(
    data: TenantCreateIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    if not _tz_valid(data.timezone):
        raise HTTPException(status_code=422, detail="Fuso horário inválido")
    plan = (
        db.get(Plan, data.plan_id)
        if data.plan_id
        else db.scalars(
            select(Plan).where(Plan.is_active.is_(True)).order_by(Plan.price_cents, Plan.id).limit(1)
        ).first()
    )
    if not plan or not plan.is_active:
        raise HTTPException(
            status_code=422, detail="Selecione um plano ativo. Cadastre um plano antes de criar a barbearia."
        )
    slug = _unique_slug(db, data.slug or slugify(data.name))
    email = normalize_email(str(data.owner_email)) or ""
    owner = db.scalars(select(User).where(User.email == email)).first()
    if not owner:
        owner = User(
            name=data.owner_name.strip(),
            email=email,
            phone=data.owner_phone,
            password_hash=hash_password(data.owner_password),
            platform_role="user",
            is_active=True,
        )
        db.add(owner)
        db.flush()
    tenant = Tenant(
        name=data.name.strip(),
        slug=slug,
        description=data.description,
        logo_url=data.logo_url,
        phone=data.phone,
        whatsapp=data.whatsapp,
        email=str(data.email) if data.email else None,
        address=data.address,
        city=data.city,
        state=data.state.upper() if data.state else None,
        postal_code=data.postal_code,
        timezone=data.timezone,
        status="active",
        settings={
            "booking_rules": {
                "booking_min_advance_minutes": 60,
                "booking_max_advance_days": 60,
                "cancellation_min_hours": 2,
                "allow_customer_cancel": True,
                "slot_step_minutes": 30,
                "auto_confirm_booking": True,
            }
        },
    )
    db.add(tenant)
    db.flush()
    seed_default_business_hours(db, tenant.id)
    db.add(TenantMember(tenant_id=tenant.id, user_id=owner.id, role="owner", is_active=True))
    create_subscription_for_tenant(db, tenant.id, plan)
    log_audit(
        db,
        "tenant.created",
        actor=admin,
        entity_type="tenant",
        entity_id=tenant.id,
        meta={"name": tenant.name, "slug": tenant.slug, "plan": plan.name, "owner": owner.email},
        ip_address=None,
    )
    db.commit()
    db.refresh(tenant)
    return _tenant_out(db, tenant)


@router.get("/tenants/{tenant_id}", response_model=TenantOut)
def get_tenant(tenant_id: int, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    return _tenant_out(db, tenant)


@router.patch("/tenants/{tenant_id}", response_model=TenantOut)
def update_tenant(
    tenant_id: int,
    data: TenantUpdateIn,
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    changes = data.model_dump(exclude_unset=True)
    if "slug" in changes and changes["slug"] and changes["slug"] != tenant.slug:
        changes["slug"] = _unique_slug(db, changes["slug"], exclude_id=tenant.id)
    if "timezone" in changes and changes["timezone"] and not _tz_valid(changes["timezone"]):
        raise HTTPException(status_code=422, detail="Fuso horário inválido")
    for key, value in changes.items():
        if key in {"email", "state"} and value is not None:
            value = str(value).lower() if key == "email" else str(value).upper()
        setattr(tenant, key, value)
    log_audit(
        db,
        "tenant.updated",
        tenant_id=tenant.id,
        actor=admin,
        entity_type="tenant",
        entity_id=tenant.id,
        meta={"fields": list(changes)},
    )
    db.commit()
    return _tenant_out(db, tenant)


@router.get("/plans", response_model=list[PlanOut])
def list_plans(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    return db.scalars(select(Plan).order_by(Plan.price_cents, Plan.id)).all()


@router.post("/plans", response_model=PlanOut, status_code=201)
def create_plan(data: PlanIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    slug = slugify(data.slug or data.name)
    if db.scalars(select(Plan.id).where(Plan.slug == slug)).first():
        raise HTTPException(status_code=409, detail="Já existe um plano com este identificador")
    plan = Plan(**data.model_dump(exclude={"slug"}), slug=slug)
    db.add(plan)
    db.flush()
    log_audit(
        db, "plan.created", actor=admin, entity_type="plan", entity_id=plan.id, meta={"name": plan.name}
    )
    db.commit()
    db.refresh(plan)
    return plan


@router.patch("/plans/{plan_id}", response_model=PlanOut)
def update_plan(
    plan_id: int, data: PlanUpdateIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    plan = db.get(Plan, plan_id)
    if not plan:
        raise HTTPException(status_code=404, detail="Plano não encontrado")
    changes = data.model_dump(exclude_unset=True)
    if "slug" in changes and changes["slug"]:
        new_slug = slugify(changes["slug"])
        clash = db.scalars(select(Plan.id).where(Plan.slug == new_slug, Plan.id != plan.id)).first()
        if clash:
            raise HTTPException(status_code=409, detail="Já existe um plano com este identificador")
        changes["slug"] = new_slug
    for key, value in changes.items():
        setattr(plan, key, value)
    log_audit(
        db, "plan.updated", actor=admin, entity_type="plan", entity_id=plan.id, meta={"fields": list(changes)}
    )
    db.commit()
    db.refresh(plan)
    return plan


def _latest_subscriptions(db: Session, tenant_id: int | None = None) -> list[Subscription]:
    latest_ids = select(func.max(Subscription.id)).group_by(Subscription.tenant_id)
    stmt = select(Subscription).where(Subscription.id.in_(latest_ids))
    if tenant_id:
        stmt = stmt.where(Subscription.tenant_id == tenant_id)
    return list(db.scalars(stmt.order_by(Subscription.id.desc())).all())


@router.get("/subscriptions", response_model=list[SubscriptionOut])
def list_subscriptions(
    status: str | None = None, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    subs = _latest_subscriptions(db)
    if status:
        subs = [s for s in subs if s.status == status]
    return [subscription_out(db, s) for s in subs]


@router.patch("/subscriptions/{tenant_id}", response_model=SubscriptionOut)
def update_subscription(
    tenant_id: int,
    data: SubscriptionUpdateIn,
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    sub = get_latest_subscription(db, tenant_id)
    if not sub:
        raise HTTPException(status_code=404, detail="Assinatura não encontrada")
    changes = data.model_dump(exclude_unset=True)
    if "plan_id" in changes and changes["plan_id"]:
        plan = db.get(Plan, changes["plan_id"])
        if not plan:
            raise HTTPException(status_code=404, detail="Plano não encontrado")
        sub.plan_id = plan.id
    for key in (
        "status",
        "trial_ends_at",
        "current_period_start",
        "current_period_end",
        "cancel_at_period_end",
        "gateway",
    ):
        if key in changes:
            setattr(sub, key, changes[key])
    if sub.status == "active" and (not sub.current_period_start or not sub.current_period_end):
        now = utcnow()
        sub.current_period_start = now
        sub.current_period_end = now + timedelta(days=30)
    if sub.status == "cancelled" and not sub.cancelled_at:
        sub.cancelled_at = utcnow()
    log_audit(
        db,
        "subscription.updated",
        tenant_id=tenant_id,
        actor=admin,
        entity_type="subscription",
        entity_id=sub.id,
        meta={"fields": list(changes)},
    )
    db.commit()
    return subscription_out(db, sub)


@router.post("/subscriptions/{tenant_id}/checkout")
def subscription_checkout(
    tenant_id: int, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    sub = get_latest_subscription(db, tenant_id)
    if not sub:
        raise HTTPException(status_code=404, detail="Assinatura não encontrada")
    plan = db.get(Plan, sub.plan_id)
    base = app_settings.frontend_url.rstrip("/")
    return create_stripe_checkout(
        db,
        tenant,
        plan,
        f"{base}/plataforma/assinaturas?checkout=success",
        f"{base}/plataforma/assinaturas?checkout=cancelled",
    )


@router.get("/subscription-payments")
def list_subscription_payments(
    tenant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    stmt = select(SubscriptionPayment)
    if tenant_id:
        stmt = stmt.where(SubscriptionPayment.tenant_id == tenant_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(SubscriptionPayment.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    ).all()
    tenants = (
        {
            t.id: t.name
            for t in db.scalars(select(Tenant).where(Tenant.id.in_({r.tenant_id for r in rows}))).all()
        }
        if rows
        else {}
    )
    items = []
    for row in rows:
        item = SubscriptionPaymentOut.model_validate(row).model_dump(mode="json")
        item["tenant_name"] = tenants.get(row.tenant_id, "")
        items.append(item)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/subscription-payments", response_model=SubscriptionPaymentOut, status_code=201)
def record_subscription_payment(
    data: ManualSubscriptionPaymentIn,
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    tenant = db.get(Tenant, data.tenant_id)
    if not tenant or tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    sub = (
        db.get(Subscription, data.subscription_id)
        if data.subscription_id
        else get_latest_subscription(db, data.tenant_id)
    )
    if data.subscription_id and (not sub or sub.tenant_id != data.tenant_id):
        raise HTTPException(status_code=404, detail="Assinatura não encontrada")
    now = utcnow()
    payment = SubscriptionPayment(
        tenant_id=data.tenant_id,
        subscription_id=sub.id if sub else None,
        amount_cents=data.amount_cents,
        status=data.status,
        gateway="manual",
        gateway_ref=data.gateway_ref,
        period_start=data.period_start,
        period_end=data.period_end,
        paid_at=data.paid_at or (now if data.status == "paid" else None),
    )
    db.add(payment)
    if sub and data.status == "paid":
        sub.status = "active"
        sub.cancelled_at = None
        sub.current_period_start = data.period_start or sub.current_period_start or now
        sub.current_period_end = data.period_end or sub.current_period_end or (now + timedelta(days=30))
    db.flush()
    log_audit(
        db,
        "subscription_payment.recorded",
        tenant_id=data.tenant_id,
        actor=admin,
        entity_type="subscription_payment",
        entity_id=payment.id,
        meta={"amount_cents": data.amount_cents, "status": data.status},
    )
    db.commit()
    db.refresh(payment)
    out = SubscriptionPaymentOut.model_validate(payment).model_dump()
    out["tenant_name"] = tenant.name
    return out


@router.get("/users")
def list_users(
    search: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    stmt = select(User)
    if search:
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(User.name).like(pattern), func.lower(User.email).like(pattern)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    users = db.scalars(
        stmt.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    ).all()
    counts = (
        dict(
            db.execute(
                select(TenantMember.user_id, func.count(TenantMember.id))
                .where(TenantMember.user_id.in_([u.id for u in users]))
                .group_by(TenantMember.user_id)
            ).all()
        )
        if users
        else {}
    )
    items = [
        PlatformUserOut(
            id=u.id,
            name=u.name,
            email=u.email,
            phone=u.phone,
            platform_role=u.platform_role,
            is_active=u.is_active,
            tenant_count=counts.get(u.id, 0),
            last_login_at=u.last_login_at,
            created_at=u.created_at,
        ).model_dump(mode="json")
        for u in users
    ]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.patch("/users/{user_id}/status", response_model=UserOut)
def set_user_status(
    user_id: int, data: UserStatusIn, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Usuário não encontrado")
    if user.id == admin.id and not data.is_active:
        raise HTTPException(status_code=400, detail="Você não pode desativar sua própria conta")
    if user.platform_role == "superadmin" and not data.is_active:
        raise HTTPException(
            status_code=400, detail="Não é permitido desativar outro superadministrador por este painel"
        )
    user.is_active = data.is_active
    log_audit(
        db,
        "user.status_changed",
        actor=admin,
        entity_type="user",
        entity_id=user.id,
        meta={"is_active": data.is_active},
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/audit-logs")
def list_audit_logs(
    tenant_id: int | None = None,
    action: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    admin: User = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog)
    if tenant_id:
        stmt = stmt.where(AuditLog.tenant_id == tenant_id)
    if action:
        stmt = stmt.where(AuditLog.action.like(f"{action}%"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    items = [
        {
            "id": r.id,
            "tenant_id": r.tenant_id,
            "actor_email": r.actor_email,
            "action": r.action,
            "entity_type": r.entity_type,
            "entity_id": r.entity_id,
            "meta": r.meta or {},
            "ip_address": r.ip_address,
            "created_at": r.created_at,
        }
        for r in rows
    ]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/settings", response_model=PlatformSettingsOut)
def get_platform_settings(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    row = db.get(PlatformSetting, "platform")
    value = row.value if row else {}
    return PlatformSettingsOut(
        platform_name=value.get("platform_name", "BarbaFlow"),
        support_email=value.get("support_email"),
        defaults=value.get("defaults", {}),
    )


@router.put("/settings", response_model=PlatformSettingsOut)
def update_platform_settings(
    data: PlatformSettingsOut, admin: User = Depends(require_superadmin), db: Session = Depends(get_db)
):
    row = db.get(PlatformSetting, "platform")
    value = {
        "platform_name": data.platform_name.strip() or "BarbaFlow",
        "support_email": data.support_email,
        "defaults": data.defaults,
    }
    if row:
        row.value = value
        row.updated_by_user_id = admin.id
    else:
        db.add(PlatformSetting(key="platform", value=value, updated_by_user_id=admin.id))
    log_audit(
        db,
        "platform_settings.updated",
        actor=admin,
        entity_type="platform_setting",
        entity_id="platform",
        meta={"fields": list(value)},
    )
    db.commit()
    return PlatformSettingsOut(**value)


@router.post("/plans/seed-defaults", response_model=MessageOut)
def seed_plans(admin: User = Depends(require_superadmin), db: Session = Depends(get_db)):
    created = seed_default_plans(db)
    log_audit(db, "plans.default_seeded", actor=admin, entity_type="plan", meta={"created": created})
    db.commit()
    return {"message": f"{created} plano(s) padrão criado(s)"}
