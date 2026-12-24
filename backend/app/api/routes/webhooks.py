import json

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.services.billing import process_stripe_event, verify_stripe_signature

router = APIRouter(prefix="/webhooks", tags=["Webhooks"])


@router.post("/stripe")
async def stripe_webhook(request: Request, db: Session = Depends(get_db)):
    if not settings.stripe_enabled:
        raise HTTPException(status_code=503, detail="Integração Stripe não configurada")
    payload = await request.body()
    signature = request.headers.get("stripe-signature")
    if not verify_stripe_signature(payload, signature):
        raise HTTPException(status_code=400, detail="Assinatura do webhook inválida")
    try:
        event = json.loads(payload)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Payload inválido") from None
    record = process_stripe_event(db, event)
    return {"received": True, "processed": bool(record.processed)}
