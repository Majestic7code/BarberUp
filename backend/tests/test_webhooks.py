import hashlib
import hmac
import json
import time

from sqlalchemy import select

from app.core.config import settings
from app.db.models import Subscription, SubscriptionPayment, WebhookEvent
from app.db.session import SessionLocal


def _signed(payload: bytes, secret: str, timestamp: int | None = None) -> str:
    ts = timestamp or int(time.time())
    signature = hmac.new(secret.encode(), f"{ts}.".encode() + payload, hashlib.sha256).hexdigest()
    return f"t={ts},v1={signature}"


def test_stripe_webhook_rejects_when_not_configured(client):
    response = client.post("/api/webhooks/stripe", content=b"{}", headers={"stripe-signature": "t=1,v1=abc"})
    assert response.status_code == 503


def test_stripe_webhook_signature_and_idempotency(client, make_tenant, monkeypatch):
    monkeypatch.setattr(settings, "stripe_secret_key", "sk_test_fake")
    monkeypatch.setattr(settings, "stripe_webhook_secret", "whsec_test_secret")
    tenant = make_tenant()
    with SessionLocal() as db:
        sub = db.scalars(
            select(Subscription)
            .where(Subscription.tenant_id == tenant["tenant_id"])
            .order_by(Subscription.id.desc())
        ).first()
        sub.gateway_subscription_id = "sub_stripe_123"
        sub_id = sub.id
        db.commit()

    event = {
        "id": "evt_checkout_1",
        "type": "checkout.session.completed",
        "data": {
            "object": {
                "id": "cs_test_1",
                "customer": "cus_123",
                "subscription": "sub_stripe_123",
                "payment_status": "paid",
                "amount_total": 14990,
                "metadata": {"tenant_id": str(tenant["tenant_id"]), "subscription_id": str(sub_id)},
            }
        },
    }
    payload = json.dumps(event).encode()
    # Assinatura inválida e timestamp expirado são rejeitados.
    bad = client.post(
        "/api/webhooks/stripe", content=payload, headers={"stripe-signature": _signed(payload, "wrong")}
    )
    assert bad.status_code == 400
    old = client.post(
        "/api/webhooks/stripe",
        content=payload,
        headers={"stripe-signature": _signed(payload, "whsec_test_secret", int(time.time()) - 3600)},
    )
    assert old.status_code == 400
    ok = client.post(
        "/api/webhooks/stripe",
        content=payload,
        headers={"stripe-signature": _signed(payload, "whsec_test_secret")},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json() == {"received": True, "processed": True}
    with SessionLocal() as db:
        sub = db.get(Subscription, sub_id)
        assert sub.status == "active" and sub.gateway == "stripe"
        payments = db.scalars(
            select(SubscriptionPayment).where(SubscriptionPayment.gateway_ref == "cs_test_1")
        ).all()
        assert len(payments) == 1 and payments[0].amount_cents == 14990 and payments[0].gateway == "stripe"
        assert payments[0].subscription_id == sub_id

    # Reentrega do mesmo evento é idempotente (não duplica pagamento).
    again = client.post(
        "/api/webhooks/stripe",
        content=payload,
        headers={"stripe-signature": _signed(payload, "whsec_test_secret")},
    )
    assert again.status_code == 200
    with SessionLocal() as db:
        assert (
            len(
                db.scalars(
                    select(SubscriptionPayment).where(SubscriptionPayment.gateway_ref == "cs_test_1")
                ).all()
            )
            == 1
        )
        events = db.scalars(select(WebhookEvent).where(WebhookEvent.event_id == "evt_checkout_1")).all()
        assert len(events) == 1 and events[0].processed

    # Evento de falha de pagamento marca assinatura como past_due e registra pagamento failed.
    failed_event = {
        "id": "evt_invoice_failed_1",
        "type": "invoice.payment_failed",
        "data": {
            "object": {
                "id": "in_failed_1",
                "subscription": "sub_stripe_123",
                "amount_due": 14990,
                "currency": "brl",
            }
        },
    }
    failed_payload = json.dumps(failed_event).encode()
    response = client.post(
        "/api/webhooks/stripe",
        content=failed_payload,
        headers={"stripe-signature": _signed(failed_payload, "whsec_test_secret")},
    )
    assert response.status_code == 200
    with SessionLocal() as db:
        assert db.get(Subscription, sub_id).status == "past_due"
        payment = db.scalars(
            select(SubscriptionPayment).where(SubscriptionPayment.gateway_ref == "in_failed_1")
        ).first()
        assert payment is not None and payment.status == "failed"


def test_stripe_checkout_returns_gateway_url_when_configured(
    client, superadmin_headers, make_tenant, monkeypatch
):
    monkeypatch.setattr(settings, "stripe_secret_key", "sk_test_fake")
    monkeypatch.setattr(settings, "stripe_webhook_secret", "whsec_test_secret")
    tenant = make_tenant()

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"id": "cs_test_xyz", "url": "https://checkout.stripe.com/c/pay/cs_test_xyz"}

    calls = {}

    def fake_post(url, auth=None, data=None, timeout=None):
        calls["url"] = url
        calls["auth"] = auth
        calls["data"] = data
        return FakeResponse()

    import app.services.billing as billing

    monkeypatch.setattr(billing.httpx, "post", fake_post)
    response = client.post(
        f"/api/platform/subscriptions/{tenant['tenant_id']}/checkout", headers=superadmin_headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["checkout_url"].startswith("https://checkout.stripe.com/")
    assert calls["data"]["metadata[tenant_id]"] == str(tenant["tenant_id"])
    assert calls["data"]["line_items[0][price_data][unit_amount]"] == "14990"
