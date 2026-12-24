from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, require_tenant
from app.core.timeutils import utcnow
from app.db.models import Notification
from app.db.session import get_db
from app.schemas.barber import NotificationOut, ProviderStatusOut
from app.services.notifications import enqueue_reminders, process_pending, provider_status

router = APIRouter(prefix="/barber/notifications", tags=["Notificações"])
WRITE = ("owner", "manager")


def _own_notification(db: Session, ctx: TenantContext, notification_id: int) -> Notification:
    row = db.scalars(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.tenant_id == ctx.tenant.id,
            Notification.user_id == ctx.user.id,
            Notification.channel == "in_app",
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Notificação não encontrada")
    return row


@router.get("/status", response_model=ProviderStatusOut)
def notification_status(ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)):
    return provider_status(db, ctx.tenant.id)


@router.get("")
def list_notifications(
    status: str | None = None,
    channel: str | None = None,
    inbox: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    stmt = select(Notification).where(Notification.tenant_id == ctx.tenant.id)
    # Barbeiros (sem permissão de gestão) enxergam apenas a própria central in-app.
    if inbox or ctx.role not in WRITE:
        stmt = stmt.where(
            Notification.user_id == ctx.user.id, Notification.channel == "in_app"
        )
    if status:
        stmt = stmt.where(Notification.status == status)
    if channel:
        stmt = stmt.where(Notification.channel == channel)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    unread = (
        db.scalar(
            select(func.count(Notification.id)).where(
                Notification.tenant_id == ctx.tenant.id,
                Notification.user_id == ctx.user.id,
                Notification.channel == "in_app",
                Notification.read_at.is_(None),
            )
        )
        or 0
    )
    return {
        "items": [NotificationOut.model_validate(r).model_dump(mode="json") for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "unread": unread,
    }


@router.get("/unread-count")
def notifications_unread_count(
    ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    unread = (
        db.scalar(
            select(func.count(Notification.id)).where(
                Notification.tenant_id == ctx.tenant.id,
                Notification.user_id == ctx.user.id,
                Notification.channel == "in_app",
                Notification.read_at.is_(None),
            )
        )
        or 0
    )
    return {"unread": unread}


@router.post("/read-all")
def mark_all_notifications_read(
    ctx: TenantContext = Depends(require_tenant()), db: Session = Depends(get_db)
):
    rows = db.scalars(
        select(Notification).where(
            Notification.tenant_id == ctx.tenant.id,
            Notification.user_id == ctx.user.id,
            Notification.channel == "in_app",
            Notification.read_at.is_(None),
        )
    ).all()
    now = utcnow()
    for row in rows:
        row.read_at = now
    db.commit()
    return {"updated": len(rows), "unread": 0}


@router.post("/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    ctx: TenantContext = Depends(require_tenant()),
    db: Session = Depends(get_db),
):
    row = _own_notification(db, ctx, notification_id)
    if row.read_at is None:
        row.read_at = utcnow()
        db.commit()
    return NotificationOut.model_validate(row).model_dump(mode="json")


@router.post("/process")
def process_notifications(
    ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)
):
    return process_pending(db, limit=100, tenant_id=ctx.tenant.id)


@router.post("/reminders")
def generate_reminders(ctx: TenantContext = Depends(require_tenant(*WRITE)), db: Session = Depends(get_db)):
    count = enqueue_reminders(db, tenant_id=ctx.tenant.id)
    return {"enqueued": count}
