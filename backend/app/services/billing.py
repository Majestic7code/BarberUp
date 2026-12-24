"""Regras operacionais de tenant e estatísticas da plataforma.

Não há cobrança, checkout ou assinatura nesta fase do produto: o acesso das
barbearias é controlado apenas pelo status operacional do tenant
(`active` / `suspended` / `cancelled` / `deleted_at`).
"""

from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import Appointment, Tenant, User


def ensure_tenant_operational(tenant: Tenant) -> None:
    if tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    if tenant.status != "active":
        raise HTTPException(
            status_code=403, detail="Barbearia suspensa. Procure o administrador da plataforma."
        )


def get_platform_stats(db: Session) -> dict[str, Any]:
    tenants = db.scalars(select(Tenant).where(Tenant.deleted_at.is_(None))).all()
    return {
        "tenants_total": len(tenants),
        "tenants_active": sum(1 for t in tenants if t.status == "active"),
        "tenants_suspended": sum(1 for t in tenants if t.status != "active"),
        "users_total": db.scalar(select(func.count(User.id))) or 0,
        "customers_total": db.scalar(select(func.count(func.distinct(Appointment.customer_id)))) or 0,
        "appointments_total": db.scalar(select(func.count(Appointment.id))) or 0,
    }
