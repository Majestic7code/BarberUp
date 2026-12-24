from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db

router = APIRouter(tags=["Saúde"])


@router.get("/health")
def health():
    return {
        "status": "ok",
        "project": "BarbaFlow",
        "version": settings.app_version,
        "environment": settings.environment,
    }


@router.get("/health/ready")
def readiness(db: Session = Depends(get_db)):
    checks: dict[str, bool] = {}
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = True
    except Exception:
        checks["database"] = False
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "project": "BarbaFlow",
                "version": settings.app_version,
                "checks": checks,
                "timestamp": datetime.now(UTC).isoformat(),
            },
        )
    return {
        "status": "ok",
        "project": "BarbaFlow",
        "version": settings.app_version,
        "environment": settings.environment,
        "checks": checks,
        "integrations": {
            "email": settings.smtp_enabled,
            "whatsapp": settings.whatsapp_enabled,
            "stripe": settings.stripe_enabled,
            "sentry": bool(settings.sentry_dsn),
        },
        "timestamp": datetime.now(UTC).isoformat(),
    }
