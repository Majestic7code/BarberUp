"""Contas de cliente, agendamentos próprios, isolamento e notificações in-app."""

import itertools

from sqlalchemy import select

from app.db.models import Customer, Notification, TenantMember, User
from app.db.session import SessionLocal
from tests.test_booking import next_available_slot

_counter = itertools.count(1)


def _identity(prefix: str = "cliente") -> tuple[str, str]:
    n = next(_counter)
    return f"{prefix}{n}@example.com", f"1199{n:07d}"


def _register(client, *, email=None, phone=None, name="Cliente Teste", password="Client#Strong123", shop_slug=None):
    email = email or _identity()[0]
    phone = phone or _identity()[1]
    payload = {"name": name, "email": email, "phone": phone, "password": password}
    if shop_slug:
        payload["shop_slug"] = shop_slug
    response = client.post("/api/client/register", json=payload)
    assert response.status_code == 201, response.text
    body = response.json()
    return {
        "email": email,
        "phone": phone,
        "password": password,
        "token": body["access_token"],
        "user": body["user"],
        "headers": {"Authorization": f"Bearer {body['access_token']}"},
    }


def _client_login(client, email: str, password: str) -> dict:
    response = client.post("/api/client/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    body = response.json()
    return {
        "email": email,
        "password": password,
        "token": body["access_token"],
        "user": body["user"],
        "headers": {"Authorization": f"Bearer {body['access_token']}"},
    }


def test_client_signup_creates_only_client_account(client, make_tenant):
    tenant = make_tenant()
    email, phone = _identity("signup")
    data = _register(client, email=email, phone=phone)
    assert data["user"]["platform_role"] == "user"
    assert data["user"]["email"] == email
    # Cookie de refresh httpOnly é emitido para o cliente.
    cookie = client.cookies.get("barbaflow_refresh")
    assert cookie
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == email)).first()
        assert user is not None and user.platform_role == "user"
        memberships = db.scalars(select(TenantMember).where(TenantMember.user_id == user.id)).all()
        assert memberships == []
        customer = db.scalars(
            select(Customer).where(Customer.tenant_id == tenant["tenant_id"], Customer.user_id == user.id)
        ).first()
        assert customer is None
    # E-mail duplicado é rejeitado.
    duplicate = client.post(
        "/api/client/register",
        json={"name": "Outro", "email": email.upper(), "phone": "+55 11 98888-7777", "password": "Other#Strong123"},
    )
    assert duplicate.status_code == 409
    # Endpoint público de cadastro de equipe não existe.
    assert (
        client.post(
            "/api/auth/register",
            json={"name": "X", "email": "staff@example.com", "password": "Other#Strong123"},
        ).status_code
        in (404, 405)
    )


def test_client_signup_with_shop_links_customer_and_never_creates_staff(client, make_tenant):
    tenant = make_tenant()
    data = _register(client, shop_slug=tenant["slug"])
    with SessionLocal() as db:
        customer = db.scalars(
            select(Customer).where(
                Customer.tenant_id == tenant["tenant_id"],
                Customer.phone == data["phone"],
            )
        ).first()
        assert customer is not None and customer.user_id == data["user"]["id"]
        assert not db.scalars(
            select(TenantMember).where(TenantMember.user_id == data["user"]["id"])
        ).first()


def test_client_login_rules_and_password_recovery(client, make_tenant):
    tenant = make_tenant()
    data = _register(client)
    logged = _client_login(client, data["email"], data["password"])
    assert logged["user"]["email"] == data["email"]
    # Conta de equipe não entra pela área do cliente.
    owner_login = client.post(
        "/api/client/login", json={"email": tenant["owner_email"], "password": tenant["owner_password"]}
    )
    assert owner_login.status_code == 403
    # Superadmin também não.
    assert (
        client.post(
            "/api/client/login",
            json={"email": "root@barbaflow.com", "password": "Root#Strong12345"},
        ).status_code
        == 403
    )
    # Senha errada não entra.
    assert (
        client.post(
            "/api/client/login", json={"email": data["email"], "password": "Wrong#Strong123"}
        ).status_code
        == 401
    )
    # Recuperação de senha usa o fluxo existente e grava a notificação de e-mail.
    assert client.post("/api/auth/forgot-password", json={"email": data["email"]}).status_code == 200
    with SessionLocal() as db:
        note = db.scalars(
            select(Notification)
            .where(Notification.type == "password_reset", Notification.recipient == data["email"])
            .order_by(Notification.id.desc())
        ).first()
        assert note is not None and note.status == "not_configured"
        raw = note.body.split("token=")[1].split()[0]
    new_password = "NewClient#Strong123"
    assert (
        client.post("/api/auth/reset-password", json={"token": raw, "password": new_password}).status_code
        == 200
    )
    assert (
        client.post("/api/client/login", json={"email": data["email"], "password": data["password"]}).status_code
        == 401
    )
    _client_login(client, data["email"], new_password)


def test_client_cannot_access_barber_panel_or_platform(client, make_tenant):
    tenant = make_tenant()
    data = _register(client)
    headers = data["headers"]
    assert client.get("/api/barber/dashboard", headers=headers).status_code == 400
    assert (
        client.get(
            "/api/barber/dashboard", headers={**headers, "X-Tenant-Id": str(tenant["tenant_id"])}
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/barber/appointments", headers={**headers, "X-Tenant-Id": str(tenant["tenant_id"])}
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/barber/notifications", headers={**headers, "X-Tenant-Id": str(tenant["tenant_id"])}
        ).status_code
        == 403
    )
    assert client.get("/api/platform/stats", headers=headers).status_code == 403
    # Cliente comum não pode chamar rotas de cliente sem token.
    assert client.get("/api/client/appointments").status_code == 401
    # Dono de barbearia não pode usar a área de cliente.
    owner_headers = {
        "Authorization": f"Bearer {tenant['token']}",
        "X-Tenant-Id": str(tenant["tenant_id"]),
    }
    assert client.get("/api/client/me", headers=owner_headers).status_code == 403
    assert client.get("/api/client/appointments", headers=owner_headers).status_code == 403


def test_client_booking_isolation_and_ownership(client, make_tenant):
    tenant = make_tenant()
    owner = _register(client, name="Cliente A")
    _, slots = next_available_slot(client, tenant)
    created = client.post(
        "/api/client/appointments",
        headers=owner["headers"],
        json={
            "tenant_slug": tenant["slug"],
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": slots[0]["start_at"],
            "notes": "Degradê",
        },
    )
    assert created.status_code == 201, created.text
    appointment = created.json()
    assert appointment["status"] == "confirmed" and appointment["tenant_slug"] == tenant["slug"]
    assert appointment["can_cancel"] is True and appointment["can_reschedule"] is True
    # Não é possível reservar o mesmo horário novamente.
    other_slot = next_available_slot(client, tenant)[1][0]
    duplicate = client.post(
        "/api/client/appointments",
        headers=owner["headers"],
        json={
            "tenant_slug": tenant["slug"],
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": slots[0]["start_at"],
        },
    )
    assert duplicate.status_code == 409
    # Outro cliente não vê nem altera o agendamento de A (sem IDOR).
    intruder = _register(client, name="Cliente B")
    assert client.get("/api/client/appointments", headers=intruder["headers"]).json() == []
    assert client.get("/api/client/me", headers=intruder["headers"]).json()["shops"] == []
    assert (
        client.post(
            f"/api/client/appointments/{appointment['id']}/cancel", headers=intruder["headers"]
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/client/appointments/{appointment['id']}/reschedule",
            headers=intruder["headers"],
            json={"start_at": other_slot["start_at"]},
        ).status_code
        == 404
    )
    # Participante de outro tenant não alcança o agendamento.
    other_tenant = make_tenant()
    assert (
        client.get(
            "/api/client/appointments",
            headers=intruder["headers"],
            params={"tenant_slug": other_tenant["slug"]},
        ).json()
        == []
    )
    # A vê apenas o próprio agendamento e pode reagendar.
    mine = client.get("/api/client/appointments", headers=owner["headers"]).json()
    assert [a["id"] for a in mine] == [appointment["id"]]
    _, fresh_slots = next_available_slot(client, tenant)
    target = next(
        (s for s in fresh_slots if s["start_at"] != appointment["start_at"]),
        None,
    )
    assert target is not None
    rescheduled = client.post(
        f"/api/client/appointments/{appointment['id']}/reschedule",
        headers=owner["headers"],
        json={"start_at": target["start_at"]},
    )
    assert rescheduled.status_code == 200, rescheduled.text
    assert rescheduled.json()["start_at"] == target["start_at"]
    # E cancelar respeitando as regras da barbearia.
    cancelled = client.post(
        f"/api/client/appointments/{appointment['id']}/cancel",
        headers=owner["headers"],
        json={"reason": "Imprevisto"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["can_cancel"] is False
    assert (
        client.post(f"/api/client/appointments/{appointment['id']}/cancel", headers=owner["headers"]).status_code
        == 409
    )


def test_client_cancel_respects_shop_rules_and_tenant_scope(client, make_tenant):
    tenant = make_tenant()
    headers_owner = tenant["headers"]
    rules = client.patch(
        "/api/barber/barbershop",
        headers=headers_owner,
        json={"booking_rules": {"allow_customer_cancel": False}},
    )
    assert rules.status_code == 200, rules.text
    data = _register(client)
    _, slots = next_available_slot(client, tenant)
    created = client.post(
        "/api/client/appointments",
        headers=data["headers"],
        json={
            "tenant_slug": tenant["slug"],
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": slots[0]["start_at"],
        },
    ).json()
    assert created["can_cancel"] is False
    blocked = client.post(
        f"/api/client/appointments/{created['id']}/cancel", headers=data["headers"]
    )
    assert blocked.status_code == 409
    # Serviço/profissional de outra barbearia não pode ser usado no slug informado.
    other = make_tenant()
    forged = client.post(
        "/api/client/appointments",
        headers=data["headers"],
        json={
            "tenant_slug": other["slug"],
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": next_available_slot(client, other)[1][0]["start_at"],
        },
    )
    assert forged.status_code == 404


def test_client_and_barber_in_app_notifications_and_read_state(client, make_tenant):
    tenant = make_tenant()
    # Barbeiro (membro da equipe sem permissão de gestão) também recebe alerta in-app.
    barber_email = "barbeiro.notif@example.com"
    from app.core.security import hash_password

    with SessionLocal() as db:
        barber = User(
            name="Barbeiro Notificação",
            email=barber_email,
            phone="11987654321",
            password_hash=hash_password("Barber#Strong123"),
            platform_role="user",
            is_active=True,
        )
        db.add(barber)
        db.flush()
        db.add(TenantMember(tenant_id=tenant["tenant_id"], user_id=barber.id, role="barber", is_active=True))
        db.commit()
        barber_id = barber.id
    barber_token = client.post(
        "/api/auth/login", json={"email": barber_email, "password": "Barber#Strong123"}
    ).json()["access_token"]
    barber_headers = {
        "Authorization": f"Bearer {barber_token}",
        "X-Tenant-Id": str(tenant["tenant_id"]),
    }
    owner_headers = tenant["headers"]

    data = _register(client, name="Cliente Notificado")
    _, slots = next_available_slot(client, tenant)
    created = client.post(
        "/api/client/appointments",
        headers=data["headers"],
        json={
            "tenant_slug": tenant["slug"],
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": slots[0]["start_at"],
        },
    )
    assert created.status_code == 201, created.text
    appointment_id = created.json()["id"]

    # Dono e barbeiro recebem "new_appointment" na própria central in-app.
    for headers, expected_user in ((owner_headers, None), (barber_headers, barber_id)):
        inbox = client.get("/api/barber/notifications", headers=headers)
        assert inbox.status_code == 200, inbox.text
        body = inbox.json()
        assert body["unread"] >= 1
        assert any(
            n["type"] == "new_appointment"
            and n["channel"] == "in_app"
            and n["appointment_id"] == appointment_id
            and n["read_at"] is None
            for n in body["items"]
        )
        if expected_user is not None:
            assert all(n["user_id"] == expected_user for n in body["items"])

    # Cliente recebe confirmação in-app e consegue controlar leitura.
    client_inbox = client.get("/api/client/notifications", headers=data["headers"]).json()
    types = {n["type"] for n in client_inbox["items"]}
    assert {"booking_confirmed"} <= types
    assert client_inbox["unread"] >= 1
    first = client_inbox["items"][0]
    assert first["read_at"] is None and first["tenant_name"] == tenant["tenant"]["name"]
    read = client.post(f"/api/client/notifications/{first['id']}/read", headers=data["headers"])
    assert read.status_code == 200 and read.json()["read_at"] is not None
    unread_after = client.get("/api/client/notifications/unread-count", headers=data["headers"]).json()
    assert unread_after["unread"] == client_inbox["unread"] - 1
    # Outro cliente não pode marcar como lida a notificação de A.
    intruder = _register(client)
    assert (
        client.post(
            f"/api/client/notifications/{first['id']}/read", headers=intruder["headers"]
        ).status_code
        == 404
    )
    # Novo evento (cancelamento) gera nova notificação; read-all zera o contador.
    assert (
        client.post(
            f"/api/client/appointments/{appointment_id}/cancel", headers=data["headers"]
        ).status_code
        == 200
    )
    after_cancel = client.get("/api/client/notifications", headers=data["headers"]).json()
    assert any(n["type"] == "booking_cancelled" and n["read_at"] is None for n in after_cancel["items"])
    assert after_cancel["unread"] >= 1
    assert (
        client.post("/api/client/notifications/read-all", headers=data["headers"]).json()["unread"] == 0
    )
    assert client.get("/api/client/notifications/unread-count", headers=data["headers"]).json()["unread"] == 0
    # Barbeiro marca a própria notificação como lida e não consegue ler a de outro usuário.
    barber_inbox = client.get("/api/barber/notifications", headers=barber_headers).json()
    barber_note = barber_inbox["items"][0]
    assert (
        client.post(f"/api/barber/notifications/{barber_note['id']}/read", headers=owner_headers).status_code
        == 404
    )
    marked = client.post(
        f"/api/barber/notifications/{barber_note['id']}/read", headers=barber_headers
    )
    assert marked.status_code == 200 and marked.json()["read_at"] is not None
    # Barbeiro não pode executar processamento/lembretes (permissão de gestão).
    assert client.post("/api/barber/notifications/process", headers=barber_headers).status_code == 403
    assert client.post("/api/barber/notifications/reminders", headers=barber_headers).status_code == 403
