from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, require_tenant
from app.db.models import Notification
from app.db.session import get_db
from app.schemas.barber import NotificationOut, ProviderStatusOut
from app.services.notifications import enqueue_reminders, process_pending, provider_status

router = APIRouter(prefix="/barber/notifications", tags=["Notificações"])
WRITE = ("owner", "manager")


@router.get("/status", response_model=ProviderStatusOut)
def notification_status(ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)):
    return provider_status(db, ctx.tenant.id)


@router.get("")
def list_notifications(
    status: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    stmt = select(Notification).where(Notification.tenant_id == ctx.tenant.id)
    if status:
        stmt = stmt.where(Notification.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [NotificationOut.model_validate(r).model_dump(mode="json") for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/process")
def process_notifications(
    ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)
):
    return process_pending(db, limit=100)


@router.post("/reminders")
def generate_reminders(ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)):
    count = enqueue_reminders(db, tenant_id=ctx.tenant.id)
    return {"enqueued": count}
