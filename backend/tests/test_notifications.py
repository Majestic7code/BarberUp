"""Notificações: central in-app e envio real de e-mail via SMTP (sem WhatsApp/checkout)."""

from sqlalchemy import select

from app.core.config import settings
from app.db.models import Notification
from app.db.session import SessionLocal
from tests.test_booking import next_available_slot, public_payload


class FakeSMTP:
    instances: list["FakeSMTP"] = []

    def __init__(self, host, port, timeout=None):
        self.host = host
        self.port = port
        self.timeout = timeout
        self.started_tls = False
        self.logged_in = None
        self.messages = []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self):
        self.started_tls = True

    def login(self, user, password):
        self.logged_in = (user, password)

    def send_message(self, message):
        self.messages.append(message)


def _public_email_booking(client, tenant, *, email="destinatario@example.com"):
    _, slots = next_available_slot(client, tenant)
    payload = public_payload(tenant, slots[0], phone="11955550001", name="Cliente E-mail")
    payload["customer_email"] = email
    response = client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_email_not_sent_when_smtp_unconfigured(client, make_tenant, monkeypatch):
    tenant = make_tenant()
    assert settings.smtp_enabled is False

    class MustNotUseSMTP:
        def __init__(self, *args, **kwargs):
            raise AssertionError("SMTP não deveria ser acionado sem configuração")

    monkeypatch.setattr("app.services.notifications.smtplib.SMTP", MustNotUseSMTP)
    booking = _public_email_booking(client, tenant, email="sem-smtp@example.com")
    with SessionLocal() as db:
        rows = db.scalars(
            select(Notification).where(
                Notification.recipient == "sem-smtp@example.com",
                Notification.type == "booking_confirmed",
            )
        ).all()
        assert len(rows) == 1
        assert rows[0].channel == "email"
        assert rows[0].status == "not_configured"
        assert rows[0].sent_at is None and rows[0].next_attempt_at is None
    processed = client.post("/api/barber/notifications/process", headers=tenant["headers"])
    assert processed.status_code == 200
    assert processed.json()["processed"] == 0 and processed.json()["sent"] == 0
    with SessionLocal() as db:
        row = db.scalars(
            select(Notification).where(
                Notification.recipient == "sem-smtp@example.com",
                Notification.type == "booking_confirmed",
            )
        ).one()
        assert row.status == "not_configured" and row.sent_at is None and row.attempts == 0
    # Alerta in-app para a equipe continua funcionando sem SMTP.
    inbox = client.get("/api/barber/notifications", headers=tenant["headers"]).json()
    assert any(
        n["type"] == "new_appointment"
        and n["channel"] == "in_app"
        and n["status"] == "delivered"
        and n["appointment_id"] == booking["id"]
        for n in inbox["items"]
    )
    status = client.get("/api/barber/notifications/status", headers=tenant["headers"]).json()
    assert status["email_configured"] is False
    assert status["mode"] == "not_configured"
    assert status["not_configured_count"] >= 1 and status["sent_count"] == 0


def test_email_sent_through_smtp_and_in_app_delivered(client, make_tenant, monkeypatch):
    tenant = make_tenant()
    FakeSMTP.instances.clear()
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_port", 2525)
    monkeypatch.setattr(settings, "smtp_from", "no-reply@barbaflow.com")
    monkeypatch.setattr(settings, "smtp_use_tls", False)
    monkeypatch.setattr(settings, "smtp_user", None)
    monkeypatch.setattr(settings, "smtp_password", None)
    monkeypatch.setattr("app.services.notifications.smtplib.SMTP", FakeSMTP)

    # Garante que nenhum cliente HTTP externo (gateway/WhatsApp) seja acionado.
    import httpx

    def forbidden_httpx(*args, **kwargs):
        raise AssertionError("Nenhuma chamada HTTP externa deveria acontecer")

    monkeypatch.setattr(httpx.Client, "__init__", forbidden_httpx)
    monkeypatch.setattr(httpx.AsyncClient, "__init__", forbidden_httpx)

    booking = _public_email_booking(client, tenant, email="com-smtp@example.com")
    with SessionLocal() as db:
        row = db.scalars(
            select(Notification).where(
                Notification.recipient == "com-smtp@example.com",
                Notification.type == "booking_confirmed",
            )
        ).one()
        assert row.status == "pending" and row.sent_at is None
        note_id = row.id
    assert FakeSMTP.instances == []
    processed = client.post("/api/barber/notifications/process", headers=tenant["headers"])
    assert processed.status_code == 200, processed.text
    assert processed.json()["processed"] >= 1 and processed.json()["sent"] >= 1
    with SessionLocal() as db:
        row = db.get(Notification, note_id)
        assert row.status == "sent" and row.sent_at is not None
        assert row.provider == "smtp" and row.provider_message_id == "smtp-accepted"
        assert row.attempts == 1 and row.last_error is None
    assert FakeSMTP.instances, "SMTP real (mockado) deveria ter sido usado"
    smtp = FakeSMTP.instances[0]
    assert smtp.host == "smtp.example.com" and smtp.port == 2525
    recipients = [msg["To"] for instance in FakeSMTP.instances for msg in instance.messages]
    assert "com-smtp@example.com" in recipients
    message = next(
        msg
        for instance in FakeSMTP.instances
        for msg in instance.messages
        if msg["To"] == "com-smtp@example.com"
    )
    assert "Agendamento confirmado" in message["Subject"]
    assert booking["reference"] in message.get_content()
    # Nova execução não reenvia o que já foi enviado.
    again = client.post("/api/barber/notifications/process", headers=tenant["headers"])
    assert again.status_code == 200 and again.json()["processed"] == 0
    status = client.get("/api/barber/notifications/status", headers=tenant["headers"]).json()
    assert status["email_configured"] is True and status["mode"] == "configured"
    assert status["sent_count"] >= 1
    # Central in-app da equipe não depende do processamento de e-mail.
    inbox = client.get("/api/barber/notifications", headers=tenant["headers"]).json()
    assert any(
        n["type"] == "new_appointment" and n["channel"] == "in_app" and n["status"] == "delivered"
        for n in inbox["items"]
    )


def test_password_reset_email_uses_smtp_queue(client, make_tenant, monkeypatch):
    tenant = make_tenant()
    FakeSMTP.instances.clear()
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_port", 587)
    monkeypatch.setattr(settings, "smtp_from", "no-reply@barbaflow.com")
    monkeypatch.setattr(settings, "smtp_use_tls", True)
    monkeypatch.setattr(settings, "smtp_user", "smtp-user@example.com")
    monkeypatch.setattr(settings, "smtp_password", "smtp-password")
    monkeypatch.setattr("app.services.notifications.smtplib.SMTP", FakeSMTP)

    response = client.post("/api/auth/forgot-password", json={"email": tenant["owner_email"]})
    assert response.status_code == 200
    processed = client.post("/api/barber/notifications/process", headers=tenant["headers"])
    assert processed.status_code == 200 and processed.json()["sent"] >= 1
    assert FakeSMTP.instances
    smtp = FakeSMTP.instances[0]
    assert smtp.started_tls is True
    assert smtp.logged_in == ("smtp-user@example.com", "smtp-password")
    assert any(msg["To"] == tenant["owner_email"] for msg in smtp.messages)


def test_smtp_failure_is_recorded_and_never_marked_sent(client, make_tenant, monkeypatch):
    tenant = make_tenant()
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_from", "no-reply@barbaflow.com")
    monkeypatch.setattr(settings, "smtp_use_tls", False)

    class FailingSMTP:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def send_message(self, message):
            raise OSError("SMTP indisponível")

    monkeypatch.setattr("app.services.notifications.smtplib.SMTP", FailingSMTP)
    _public_email_booking(client, tenant, email="falha-smtp@example.com")
    processed = client.post("/api/barber/notifications/process", headers=tenant["headers"])
    assert processed.status_code == 200
    assert processed.json()["failed"] == 0 and processed.json()["sent"] == 0
    assert processed.json()["pending"] >= 1
    with SessionLocal() as db:
        row = db.scalars(
            select(Notification).where(
                Notification.recipient == "falha-smtp@example.com",
                Notification.type == "booking_confirmed",
            )
        ).one()
        # Falha registrada, ainda pendente para nova tentativa e nunca marcada como enviada.
        assert row.status == "pending"
        assert row.sent_at is None and row.attempts == 1
        assert row.next_attempt_at is not None
        assert "SMTP indisponível" in (row.last_error or "")


def test_no_whatsapp_or_checkout_routes_or_channels(client, make_tenant):
    tenant = make_tenant()
    # Nenhuma rota de webhook/checkout/WhatsApp é registrada.
    from app.main import app

    paths = set()
    for route in app.routes:
        path = getattr(route, "path", None)
        if path:
            paths.add(path)
    # Em versões recentes do FastAPI os routers incluídos podem ser preguiçosos;
    # nesse caso o OpenAPI reflete as rotas efetivas.
    schema = client.get("/openapi.json")
    if schema.status_code == 200:
        paths |= set(schema.json().get("paths", {}).keys())
    assert not any("webhook" in p or "checkout" in p or "whatsapp" in p for p in paths)
    _, slots = next_available_slot(client, tenant)
    payload = public_payload(tenant, slots[0], phone="11955550002")
    created = client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=payload)
    assert created.status_code == 201
    with SessionLocal() as db:
        rows = db.scalars(
            select(Notification).where(Notification.appointment_id == created.json()["id"])
        ).all()
        assert rows
        assert {r.channel for r in rows} == {"email", "in_app"} or {r.channel for r in rows} <= {
            "email",
            "in_app",
        }
        assert all(r.provider != "whatsapp" for r in rows)
