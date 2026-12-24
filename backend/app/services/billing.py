import hashlib
import hmac
import time
from datetime import UTC, timedelta
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutils import month_bounds, period_bounds_utc, utcnow
from app.db.models import (
    Appointment,
    Plan,
    Professional,
    Service,
    Subscription,
    SubscriptionPayment,
    Tenant,
    TenantMember,
    User,
    WebhookEvent,
)

DEFAULT_PLANS = [
    {
        "name": "Essencial",
        "slug": "essencial",
        "description": "Para barbearias que estão começando.",
        "price_cents": 7990,
        "billing_interval": "monthly",
        "max_professionals": 2,
        "max_services": 15,
        "max_appointments_per_month": 300,
        "trial_days": 7,
        "features": ["Agenda completa", "Página pública", "Financeiro básico"],
    },
    {
        "name": "Profissional",
        "slug": "profissional",
        "description": "Gestão completa para barbearias em crescimento.",
        "price_cents": 14990,
        "billing_interval": "monthly",
        "max_professionals": 5,
        "max_services": 50,
        "max_appointments_per_month": 1200,
        "trial_days": 7,
        "features": [
            "Agenda completa",
            "Página pública",
            "Financeiro e relatórios",
            "Notificações",
            "Equipe",
        ],
    },
    {
        "name": "Premium",
        "slug": "premium",
        "description": "Para redes e barbearias de alto volume.",
        "price_cents": 24990,
        "billing_interval": "monthly",
        "max_professionals": 20,
        "max_services": 200,
        "max_appointments_per_month": 10000,
        "trial_days": 14,
        "features": [
            "Tudo do Profissional",
            "Equipe ampliada",
            "Relatórios avançados",
            "Suporte prioritário",
        ],
    },
]


def seed_default_plans(db: Session) -> int:
    created = 0
    for data in DEFAULT_PLANS:
        if not db.scalars(select(Plan).where(Plan.slug == data["slug"])).first():
            db.add(Plan(**data))
            created += 1
    db.commit()
    return created


def get_latest_subscription(db: Session, tenant_id: int) -> Subscription | None:
    return db.scalars(
        select(Subscription)
        .where(Subscription.tenant_id == tenant_id)
        .order_by(Subscription.id.desc())
        .limit(1)
    ).first()


def ensure_tenant_operational(tenant: Tenant) -> None:
    if tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    if tenant.status != "active":
        raise HTTPException(
            status_code=403, detail="Barbearia suspensa. Procure o administrador da plataforma."
        )


def ensure_subscription_writable(db: Session, tenant: Tenant) -> Subscription:
    ensure_tenant_operational(tenant)
    subscription = get_latest_subscription(db, tenant.id)
    if not subscription:
        raise HTTPException(status_code=403, detail="Nenhuma assinatura ativa para esta barbearia")
    if (
        subscription.status == "trialing"
        and subscription.trial_ends_at
        and subscription.trial_ends_at < utcnow()
    ):
        raise HTTPException(
            status_code=402, detail="Período de teste encerrado. Regularize a assinatura para continuar."
        )
    if subscription.status not in ("trialing", "active"):
        raise HTTPException(
            status_code=402, detail="Assinatura inativa. Regularize o pagamento para continuar."
        )
    return subscription


def _count_active_professionals(db: Session, tenant_id: int) -> int:
    return (
        db.scalar(
            select(func.count(Professional.id)).where(
                Professional.tenant_id == tenant_id,
                Professional.deleted_at.is_(None),
                Professional.is_active.is_(True),
            )
        )
        or 0
    )


def _count_active_services(db: Session, tenant_id: int) -> int:
    return (
        db.scalar(
            select(func.count(Service.id)).where(
                Service.tenant_id == tenant_id, Service.deleted_at.is_(None), Service.is_active.is_(True)
            )
        )
        or 0
    )


def _count_monthly_appointments(db: Session, tenant: Tenant) -> int:
    now_local = utcnow()
    from app.core.timeutils import utc_naive_to_local

    local_today = utc_naive_to_local(now_local, tenant.timezone).date()
    first, last = month_bounds(local_today)
    start_utc, end_utc = period_bounds_utc(first, last, tenant.timezone)
    return (
        db.scalar(
            select(func.count(Appointment.id)).where(
                Appointment.tenant_id == tenant.id,
                Appointment.start_at >= start_utc,
                Appointment.start_at < end_utc,
                Appointment.status != "cancelled",
            )
        )
        or 0
    )


def check_plan_limit(db: Session, tenant: Tenant, resource: str, adding: int = 1) -> None:
    subscription = ensure_subscription_writable(db, tenant)
    plan = db.get(Plan, subscription.plan_id)
    if not plan:
        raise HTTPException(status_code=403, detail="Plano da assinatura não encontrado")
    if resource == "professionals":
        used, limit, label = (
            _count_active_professionals(db, tenant.id),
            plan.max_professionals,
            "profissionais ativos",
        )
    elif resource == "services":
        used, limit, label = _count_active_services(db, tenant.id), plan.max_services, "serviços ativos"
    elif resource == "appointments":
        used, limit, label = (
            _count_monthly_appointments(db, tenant),
            plan.max_appointments_per_month,
            "agendamentos no mês",
        )
    else:
        return
    if used + adding > limit:
        raise HTTPException(
            status_code=403,
            detail=f"Limite do plano {plan.name} atingido: {limit} {label}. Faça upgrade para continuar.",
        )


def get_platform_stats(db: Session) -> dict[str, Any]:
    tenants = db.scalars(select(Tenant).where(Tenant.deleted_at.is_(None))).all()
    subs = db.scalars(select(Subscription).order_by(Subscription.id)).all()
    latest_by_tenant: dict[int, Subscription] = {}
    for sub in subs:
        latest_by_tenant[sub.tenant_id] = sub
    active = sum(1 for s in latest_by_tenant.values() if s.status == "active")
    trialing = sum(1 for s in latest_by_tenant.values() if s.status == "trialing")
    past_due = sum(1 for s in latest_by_tenant.values() if s.status == "past_due")
    cancelled = sum(1 for t_id, s in latest_by_tenant.items() if s.status in ("cancelled", "suspended"))
    mrr = 0
    for sub in latest_by_tenant.values():
        if sub.status in ("active", "trialing"):
            plan = db.get(Plan, sub.plan_id)
            if plan and plan.billing_interval == "monthly":
                mrr += plan.price_cents
            elif plan:
                mrr += round(plan.price_cents / 12)
    received = (
        db.scalar(
            select(func.coalesce(func.sum(SubscriptionPayment.amount_cents), 0)).where(
                SubscriptionPayment.status == "paid"
            )
        )
        or 0
    )
    return {
        "tenants_total": len(tenants),
        "tenants_active": sum(1 for t in tenants if t.status == "active"),
        "tenants_suspended": sum(1 for t in tenants if t.status != "active"),
        "users_total": db.scalar(select(func.count(User.id))) or 0,
        "customers_total": db.scalar(select(func.count(func.distinct(Appointment.customer_id)))) or 0,
        "appointments_total": db.scalar(select(func.count(Appointment.id))) or 0,
        "subscriptions_active": active,
        "subscriptions_trialing": trialing,
        "subscriptions_past_due": past_due,
        "subscriptions_cancelled": cancelled,
        "mrr_cents": int(mrr),
        "revenue_received_cents": int(received),
    }


def subscription_out(db: Session, sub: Subscription) -> dict:
    tenant = db.get(Tenant, sub.tenant_id)
    plan = db.get(Plan, sub.plan_id)
    return {
        "id": sub.id,
        "tenant_id": sub.tenant_id,
        "tenant_name": tenant.name if tenant else "",
        "plan_id": sub.plan_id,
        "plan_name": plan.name if plan else "",
        "status": sub.status,
        "price_cents": plan.price_cents if plan else 0,
        "billing_interval": plan.billing_interval if plan else "monthly",
        "started_at": sub.started_at,
        "trial_ends_at": sub.trial_ends_at,
        "current_period_start": sub.current_period_start,
        "current_period_end": sub.current_period_end,
        "cancel_at_period_end": sub.cancel_at_period_end,
        "gateway": sub.gateway,
        "gateway_subscription_id": sub.gateway_subscription_id,
    }


def create_subscription_for_tenant(
    db: Session, tenant_id: int, plan: Plan, gateway: str = "manual"
) -> Subscription:
    now = utcnow()
    trial_ends = now + timedelta(days=plan.trial_days) if plan.trial_days > 0 else None
    sub = Subscription(
        tenant_id=tenant_id,
        plan_id=plan.id,
        status="trialing" if trial_ends else "active",
        started_at=now,
        trial_ends_at=trial_ends,
        current_period_start=now,
        current_period_end=trial_ends or (now + timedelta(days=30)),
        gateway=gateway,
    )
    db.add(sub)
    db.flush()
    return sub


def create_stripe_checkout(
    db: Session, tenant: Tenant, plan: Plan, success_url: str, cancel_url: str
) -> dict:
    if not settings.stripe_enabled:
        raise HTTPException(
            status_code=503,
            detail="Pagamento online não configurado. Configure STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET.",
        )
    sub = get_latest_subscription(db, tenant.id)
    data: dict[str, Any] = {
        "mode": "subscription",
        "success_url": success_url,
        "cancel_url": cancel_url,
        "client_reference_id": f"tenant:{tenant.id}",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "brl",
        "line_items[0][price_data][unit_amount]": str(plan.price_cents),
        "line_items[0][price_data][recurring][interval]": plan.billing_interval,
        "line_items[0][price_data][product_data][name]": f"BarbaFlow — Plano {plan.name}",
        "metadata[tenant_id]": str(tenant.id),
        "subscription_data[metadata][tenant_id]": str(tenant.id),
    }
    if sub:
        data["metadata[subscription_id]"] = str(sub.id)
        data["subscription_data[metadata][subscription_id]"] = str(sub.id)
        if sub.gateway_customer_id:
            data["customer"] = sub.gateway_customer_id
    elif tenant.email:
        data["customer_email"] = tenant.email
    try:
        response = httpx.post(
            "https://api.stripe.com/v1/checkout/sessions",
            auth=(settings.stripe_secret_key, ""),
            data=data,
            timeout=20,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Falha ao comunicar com o gateway de pagamento") from exc
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail="Gateway de pagamento recusou a solicitação")
    body = response.json()
    return {"checkout_url": body.get("url"), "session_id": body.get("id")}


def verify_stripe_signature(payload: bytes, signature_header: str | None, tolerance: int = 300) -> bool:
    if not settings.stripe_webhook_secret or not signature_header:
        return False
    parts = {}
    for item in signature_header.split(","):
        if "=" in item:
            key, value = item.split("=", 1)
            parts.setdefault(key.strip(), []).append(value.strip())
    timestamps = parts.get("t", [])
    signatures = parts.get("v1", [])
    if not timestamps or not signatures:
        return False
    try:
        timestamp = int(timestamps[0])
    except ValueError:
        return False
    if abs(time.time() - timestamp) > tolerance:
        return False
    signed = f"{timestamp}.".encode() + payload
    expected = hmac.new(settings.stripe_webhook_secret.encode(), signed, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, candidate) for candidate in signatures)


def _stripe_status(status: str | None) -> str:
    return {
        "active": "active",
        "trialing": "trialing",
        "past_due": "past_due",
        "canceled": "cancelled",
        "unpaid": "past_due",
        "incomplete": "past_due",
        "incomplete_expired": "cancelled",
    }.get(status or "", "past_due")


def process_stripe_event(db: Session, event: dict) -> WebhookEvent:
    event_id = str(event.get("id") or "")
    event_type = str(event.get("type") or "")
    if not event_id or not event_type:
        raise HTTPException(status_code=400, detail="Evento inválido")
    existing = db.scalars(
        select(WebhookEvent).where(WebhookEvent.provider == "stripe", WebhookEvent.event_id == event_id)
    ).first()
    if existing and existing.processed:
        return existing
    record = existing or WebhookEvent(
        provider="stripe", event_id=event_id, event_type=event_type, payload=event
    )
    if not existing:
        db.add(record)
        try:
            db.flush()
        except Exception:
            db.rollback()
            raise
    obj = (event.get("data") or {}).get("object") or {}
    now = utcnow()
    try:
        if event_type == "checkout.session.completed":
            metadata = obj.get("metadata") or {}
            tenant_id = int(metadata.get("tenant_id") or 0)
            sub_id = int(metadata.get("subscription_id") or 0)
            sub = db.get(Subscription, sub_id) if sub_id else get_latest_subscription(db, tenant_id)
            if sub and sub.tenant_id == tenant_id:
                sub.status = "active"
                sub.gateway = "stripe"
                sub.gateway_customer_id = obj.get("customer")
                sub.gateway_subscription_id = obj.get("subscription")
                if obj.get("payment_status") == "paid":
                    amount = int(obj.get("amount_total") or 0)
                    ref = str(obj.get("id"))
                    if not db.scalars(
                        select(SubscriptionPayment).where(SubscriptionPayment.gateway_ref == ref)
                    ).first():
                        db.add(
                            SubscriptionPayment(
                                tenant_id=sub.tenant_id,
                                subscription_id=sub.id,
                                amount_cents=amount,
                                status="paid",
                                gateway="stripe",
                                gateway_ref=ref,
                                paid_at=now,
                            )
                        )
        elif event_type in ("invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed"):
            sub = db.scalars(
                select(Subscription).where(Subscription.gateway_subscription_id == obj.get("subscription"))
            ).first()
            if sub:
                if event_type == "invoice.payment_failed":
                    sub.status = "past_due"
                else:
                    sub.status = "active"
                    if obj.get("period_start"):
                        sub.current_period_start = _from_ts(obj.get("period_start"))
                    if obj.get("period_end"):
                        sub.current_period_end = _from_ts(obj.get("period_end"))
                ref = str(obj.get("id"))
                if not db.scalars(
                    select(SubscriptionPayment).where(SubscriptionPayment.gateway_ref == ref)
                ).first():
                    db.add(
                        SubscriptionPayment(
                            tenant_id=sub.tenant_id,
                            subscription_id=sub.id,
                            amount_cents=int(obj.get("amount_paid") or obj.get("amount_due") or 0),
                            currency=str(obj.get("currency") or "brl").upper(),
                            status="failed" if event_type == "invoice.payment_failed" else "paid",
                            gateway="stripe",
                            gateway_ref=ref,
                            paid_at=utcnow() if event_type != "invoice.payment_failed" else None,
                            period_start=_from_ts(obj.get("period_start")),
                            period_end=_from_ts(obj.get("period_end")),
                        )
                    )
        elif event_type in ("customer.subscription.updated", "customer.subscription.deleted"):
            sub = db.scalars(
                select(Subscription).where(Subscription.gateway_subscription_id == obj.get("id"))
            ).first()
            if sub:
                if event_type == "customer.subscription.deleted":
                    sub.status = "cancelled"
                    sub.cancelled_at = now
                else:
                    sub.status = _stripe_status(obj.get("status"))
                    sub.cancel_at_period_end = bool(obj.get("cancel_at_period_end"))
                    period_end = obj.get("current_period_end")
                    if not period_end and obj.get("items", {}).get("data"):
                        period_end = obj["items"]["data"][0].get("current_period_end")
                    if period_end:
                        sub.current_period_end = _from_ts(period_end)
        record.processed = True
        record.processed_at = utcnow()
        record.error = None
        db.commit()
    except Exception as exc:
        db.rollback()
        failed = db.scalars(
            select(WebhookEvent).where(WebhookEvent.provider == "stripe", WebhookEvent.event_id == event_id)
        ).first()
        if failed:
            failed.error = str(exc)[:500]
            db.commit()
        raise
    return record


def _from_ts(value: Any):
    if value is None:
        return None
    try:
        from datetime import datetime

        return datetime.fromtimestamp(int(value), tz=UTC).replace(tzinfo=None)
    except (TypeError, ValueError):
        return None


def tenant_admin_count(db: Session, tenant_id: int) -> int:
    return (
        db.scalar(
            select(func.count(TenantMember.id)).where(
                TenantMember.tenant_id == tenant_id, TenantMember.is_active.is_(True)
            )
        )
        or 0
    )
