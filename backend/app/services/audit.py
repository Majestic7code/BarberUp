from typing import Any

from sqlalchemy.orm import Session

from app.db.models import AuditLog, User


def log_audit(
    db: Session,
    action: str,
    *,
    tenant_id: int | None = None,
    actor: User | None = None,
    entity_type: str | None = None,
    entity_id: int | str | None = None,
    meta: dict[str, Any] | None = None,
    ip_address: str | None = None,
) -> AuditLog:
    entry = AuditLog(
        tenant_id=tenant_id,
        actor_user_id=actor.id if actor else None,
        actor_email=actor.email if actor else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        meta=meta or {},
        ip_address=ip_address,
    )
    db.add(entry)
    return entry
