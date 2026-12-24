"""Testes de regressão da revisão final: validação, RBAC do barbeiro, sessão e isolamento."""

import itertools
from datetime import date

from sqlalchemy import select

from app import cli
from app.core.security import hash_password
from app.core.timeutils import utcnow
from app.db.models import Customer, Notification, Professional, TenantMember, User
from app.db.session import SessionLocal
from app.services.notifications import process_pending
from tests.test_booking import next_available_slot, public_payload

_seq = itertools.count(1)


def _next() -> int:
    return next(_seq)


def test_null_non_nullable_fields_return_422_not_500(client, make_tenant, superadmin_headers):
    tenant = make_tenant()
    headers = tenant["headers"]
    service_id = tenant["service"]["id"]
    professional_id = tenant["professional"]["id"]

    for path, payload in (
        (f"/api/barber/services/{service_id}", {"name": None}),
        (f"/api/barber/services/{service_id}", {"price_cents": None}),
        (f"/api/barber/services/{service_id}", {"duration_minutes": None}),
        (f"/api/barber/professionals/{professional_id}", {"name": None}),
        (f"/api/barber/professionals/{professional_id}", {"is_active": None}),
        ("/api/barber/barbershop", {"name": None}),
        ("/api/barber/barbershop", {"slug": None}),
        ("/api/barber/barbershop", {"timezone": None}),
    ):
        response = client.patch(path, headers=headers, json=payload)
        assert response.status_code == 422, (path, payload, response.status_code, response.text)

    customer = client.post(
        "/api/barber/customers",
        headers=headers,
        json={"name": "Cliente Validação", "phone": f"1196000{_next():04d}"},
    )
    assert customer.status_code == 201, customer.text
    customer_id = customer.json()["id"]
    for payload in ({"name": None}, {"phone": None}, {"consent_email": None}):
        response = client.patch(f"/api/barber/customers/{customer_id}", headers=headers, json=payload)
        assert response.status_code == 422, (payload, response.text)

    payment = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"customer_id": customer_id, "amount_cents": 1500, "method": "pix", "status": "paid"},
    )
    assert payment.status_code == 201, payment.text
    payment_id = payment.json()["id"]
    for payload in ({"amount_cents": None}, {"method": None}, {"status": None}):
        response = client.patch(f"/api/barber/finance/payments/{payment_id}", headers=headers, json=payload)
        assert response.status_code == 422, (payload, response.text)

    expense = client.post(
        "/api/barber/finance/expenses",
        headers=headers,
        json={
            "description": "Material",
            "category": "produtos",
            "amount_cents": 900,
            "incurred_on": date.today().isoformat(),
        },
    )
    assert expense.status_code == 201, expense.text
    expense_id = expense.json()["id"]
    for payload in ({"description": None}, {"category": None}, {"amount_cents": None}, {"incurred_on": None}):
        response = client.patch(f"/api/barber/finance/expenses/{expense_id}", headers=headers, json=payload)
        assert response.status_code == 422, (payload, response.text)

    for payload in ({"name": None}, {"slug": None}, {"timezone": None}, {"status": None}):
        response = client.patch(
            f"/api/platform/tenants/{tenant['tenant_id']}", headers=superadmin_headers, json=payload
        )
        assert response.status_code == 422, (payload, response.text)

    # Nenhuma alteração parcial inválida foi persistida.
    shop = client.get("/api/barber/barbershop", headers=headers).json()
    assert shop["name"] and shop["slug"] == tenant["slug"] and shop["timezone"] == "America/Sao_Paulo"


def test_soft_deleted_service_name_is_reserved_and_returns_409(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    n = _next()
    name = f"Serviço Removível {n}"
    created = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": name, "price_cents": 2500, "duration_minutes": 20},
    )
    assert created.status_code == 201, created.text
    service_id = created.json()["id"]
    assert client.delete(f"/api/barber/services/{service_id}", headers=headers).status_code == 200
    # Antes esta criação gerava IntegrityError (500) por causa da constraint UNIQUE.
    again = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": name.lower(), "price_cents": 3000, "duration_minutes": 20},
    )
    assert again.status_code == 409, again.text
    other = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": f"Serviço Ativo {n}", "price_cents": 3000, "duration_minutes": 20},
    ).json()
    renamed = client.patch(
        f"/api/barber/services/{other['id']}", headers=headers, json={"name": name}
    )
    assert renamed.status_code == 409, renamed.text


def test_barber_role_only_manages_own_appointments_and_customers(client, make_tenant):
    tenant = make_tenant()
    owner_headers = tenant["headers"]
    service = tenant["service"]
    own_professional = tenant["professional"]
    other_professional = client.post(
        "/api/barber/professionals",
        headers=owner_headers,
        json={"name": f"Outro Profissional {_next()}", "is_active": True, "service_ids": [service["id"]]},
    ).json()

    n = _next()
    barber_email = f"barbeiro.rbac{n}@example.com"
    barber_password = "Barber#Strong123"
    with SessionLocal() as db:
        barber = User(
            name="Barbeiro RBAC",
            email=barber_email,
            phone=f"1195000{n:04d}",
            password_hash=hash_password(barber_password),
            platform_role="user",
            is_active=True,
        )
        db.add(barber)
        db.flush()
        db.add(
            TenantMember(
                tenant_id=tenant["tenant_id"], user_id=barber.id, role="barber", is_active=True
            )
        )
        db.flush()
        professional = db.get(Professional, own_professional["id"])
        professional.user_id = barber.id
        db.commit()
        barber_id = barber.id

    token = client.post(
        "/api/auth/login", json={"email": barber_email, "password": barber_password}
    ).json()["access_token"]
    barber_headers = {
        "Authorization": f"Bearer {token}",
        "X-Tenant-Id": str(tenant["tenant_id"]),
    }

    own_phone = f"1197000{n:04d}"
    other_phone = f"1197001{n:04d}"
    _, own_slots = next_available_slot(client, {**tenant, "professional": own_professional})
    _, other_slots = next_available_slot(client, {**tenant, "professional": other_professional})
    own_created = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments",
        json=public_payload(
            {**tenant, "professional": own_professional},
            own_slots[0],
            phone=own_phone,
            name=f"Cliente Próprio {n}",
        ),
    )
    other_created = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments",
        json=public_payload(
            {**tenant, "professional": other_professional},
            other_slots[0],
            phone=other_phone,
            name=f"Cliente Alheio {n}",
        ),
    )
    assert own_created.status_code == 201, own_created.text
    assert other_created.status_code == 201, other_created.text
    own_appt = own_created.json()
    other_appt = other_created.json()

    # Agenda e visão geral enxergam somente os atendimentos do profissional vinculado.
    listing = client.get("/api/barber/appointments", headers=barber_headers)
    assert listing.status_code == 200, listing.text
    ids = [item["id"] for item in listing.json()["items"]]
    assert ids == [own_appt["id"]]
    dashboard = client.get("/api/barber/dashboard", headers=barber_headers)
    assert dashboard.status_code == 200, dashboard.text
    dash = dashboard.json()
    assert any(item["id"] == own_appt["id"] for item in dash["upcoming"])
    assert all(item["id"] != other_appt["id"] for item in dash["upcoming"])
    assert all(item["professional"]["id"] == own_professional["id"] for item in dash["today_appointments"])
    assert client.get("/api/barber/me/professional", headers=barber_headers).json()["id"] == own_professional["id"]

    # Não pode ler, editar nem mudar status de atendimento de outro profissional.
    assert client.get(f"/api/barber/appointments/{other_appt['id']}", headers=barber_headers).status_code == 404
    assert (
        client.patch(
            f"/api/barber/appointments/{other_appt['id']}", headers=barber_headers, json={"notes": "x"}
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/barber/appointments/{other_appt['id']}/status",
            headers=barber_headers,
            json={"status": "cancelled"},
        ).status_code
        == 404
    )
    # Pode gerenciar o próprio atendimento conforme regras de status existentes.
    own_status = client.patch(
        f"/api/barber/appointments/{own_appt['id']}/status",
        headers=barber_headers,
        json={"status": "in_progress"},
    )
    assert own_status.status_code == 200 and own_status.json()["status"] == "in_progress"
    # Não pode criar atendimento para outro profissional.
    blocked_create = client.post(
        "/api/barber/appointments",
        headers=barber_headers,
        json={
            "customer_name": "Bloqueado",
            "customer_phone": f"1197002{n:04d}",
            "service_id": service["id"],
            "professional_id": other_professional["id"],
            "start_at": other_slots[0]["start_at"],
            "status": "confirmed",
        },
    )
    assert blocked_create.status_code == 403, blocked_create.text

    # Clientes: somente quem tem atendimento no próprio expediente.
    customers = client.get("/api/barber/customers", headers=barber_headers)
    assert customers.status_code == 200, customers.text
    names = [row["name"] for row in customers.json()["items"]]
    assert f"Cliente Próprio {n}" in names and f"Cliente Alheio {n}" not in names
    with SessionLocal() as db:
        own_customer = db.scalars(
            select(Customer).where(
                Customer.tenant_id == tenant["tenant_id"], Customer.phone == own_phone
            )
        ).one()
        other_customer = db.scalars(
            select(Customer).where(
                Customer.tenant_id == tenant["tenant_id"], Customer.phone == other_phone
            )
        ).one()
        own_customer_id, other_customer_id = own_customer.id, other_customer.id
    assert client.get(f"/api/barber/customers/{own_customer_id}", headers=barber_headers).status_code == 200
    assert client.get(f"/api/barber/customers/{other_customer_id}", headers=barber_headers).status_code == 404
    assert (
        client.get(
            f"/api/barber/customers/{other_customer_id}/appointments", headers=barber_headers
        ).status_code
        == 404
    )

    # Escritas administrativas e financeiras continuam bloqueadas para barbeiro.
    assert (
        client.post(
            "/api/barber/services",
            headers=barber_headers,
            json={"name": f"Bloqueado {n}", "price_cents": 100, "duration_minutes": 10},
        ).status_code
        == 403
    )
    assert client.get("/api/barber/finance/summary", headers=barber_headers).status_code == 403
    assert client.get("/api/barber/audit-logs", headers=barber_headers).status_code == 403
    assert client.post("/api/barber/notifications/process", headers=barber_headers).status_code == 403
    assert (
        client.patch("/api/barber/barbershop", headers=barber_headers, json={"name": "Hack"}).status_code
        == 403
    )

    # Desativar o profissional no painel do dono desativa também o login do barbeiro vinculado.
    off = client.patch(
        f"/api/barber/professionals/{own_professional['id']}",
        headers=owner_headers,
        json={"is_active": False},
    )
    assert off.status_code == 200 and off.json()["is_active"] is False
    assert client.get("/api/barber/dashboard", headers=barber_headers).status_code == 403
    on = client.patch(
        f"/api/barber/professionals/{own_professional['id']}",
        headers=owner_headers,
        json={"is_active": True},
    )
    assert on.status_code == 200 and on.json()["is_active"] is True
    assert client.get("/api/barber/dashboard", headers=barber_headers).status_code == 200
    assert barber_id  # usado na criação


def test_reset_password_invalidates_all_pending_tokens(client, make_tenant):
    tenant = make_tenant()
    email = tenant["owner_email"]
    for _ in range(2):
        assert client.post("/api/auth/forgot-password", json={"email": email}).status_code == 200
    with SessionLocal() as db:
        notes = db.scalars(
            select(Notification)
            .where(Notification.type == "password_reset", Notification.recipient == email)
            .order_by(Notification.id.desc())
            .limit(2)
        ).all()
        assert len(notes) == 2
        tokens = [note.body.split("token=")[1].split()[0] for note in notes]
    first = client.post(
        "/api/auth/reset-password", json={"token": tokens[0], "password": "First#Strong123"}
    )
    assert first.status_code == 200, first.text
    # O outro token pendente também foi invalidado pelo reset.
    second = client.post(
        "/api/auth/reset-password", json={"token": tokens[1], "password": "Second#Strong123"}
    )
    assert second.status_code == 400
    login = client.post("/api/auth/login", json={"email": email, "password": "First#Strong123"})
    assert login.status_code == 200


def test_validation_error_does_not_echo_passwords(client):
    secret = "NaoPodeVazar#Secret123"
    response = client.post("/api/auth/login", json={"email": "email-invalido", "password": secret})
    assert response.status_code == 422
    assert secret not in response.text
    payload = response.json()
    assert isinstance(payload["detail"], list)
    assert all("input" not in item for item in payload["detail"])


def test_deactivating_user_revokes_refresh_tokens(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    login = client.post(
        "/api/auth/login",
        json={"email": tenant["owner_email"], "password": tenant["owner_password"]},
    )
    assert login.status_code == 200
    cookie = client.cookies.get("barbaflow_refresh")
    assert cookie
    users = client.get(
        "/api/platform/users",
        headers=superadmin_headers,
        params={"search": tenant["owner_email"]},
    ).json()["items"]
    user_id = users[0]["id"]
    disabled = client.patch(
        f"/api/platform/users/{user_id}/status", headers=superadmin_headers, json={"is_active": False}
    )
    assert disabled.status_code == 200
    client.cookies.set("barbaflow_refresh", cookie, path="/api/auth")
    assert client.post("/api/auth/refresh").status_code == 401
    # Mesmo reativando a conta, o refresh antigo permanece revogado.
    assert (
        client.patch(
            f"/api/platform/users/{user_id}/status", headers=superadmin_headers, json={"is_active": True}
        ).status_code
        == 200
    )
    client.cookies.set("barbaflow_refresh", cookie, path="/api/auth")
    assert client.post("/api/auth/refresh").status_code == 401


def test_process_pending_email_queue_is_scoped_by_tenant(client, make_tenant):
    a = make_tenant()
    b = make_tenant()
    with SessionLocal() as db:
        row_a = Notification(
            tenant_id=a["tenant_id"],
            type="test_email",
            channel="email",
            recipient="a@example.com",
            subject="A",
            body="A",
            status="pending",
            provider="smtp",
            next_attempt_at=utcnow(),
        )
        row_b = Notification(
            tenant_id=b["tenant_id"],
            type="test_email",
            channel="email",
            recipient="b@example.com",
            subject="B",
            body="B",
            status="pending",
            provider="smtp",
            next_attempt_at=utcnow(),
        )
        db.add_all([row_a, row_b])
        db.commit()
        id_a, id_b = row_a.id, row_b.id
        process_pending(db, limit=100, tenant_id=a["tenant_id"])
    with SessionLocal() as db:
        fresh_a = db.get(Notification, id_a)
        fresh_b = db.get(Notification, id_b)
        assert fresh_a.status == "not_configured"
        assert fresh_b.status == "pending"


def test_cli_create_barber_access_links_login_to_professional(client, make_tenant, capsys, monkeypatch):
    tenant = make_tenant()
    n = _next()
    email = f"barbeiro.cli{n}@example.com"
    password = "BarberCli#Strong123"
    monkeypatch.delenv("BARBAFLOW_BARBER_PASSWORD", raising=False)
    code = cli.main(
        [
            "create-barber-access",
            "--tenant-slug",
            tenant["slug"],
            "--professional-id",
            str(tenant["professional"]["id"]),
            "--email",
            email,
            "--password",
            password,
        ]
    )
    assert code == 0
    output = capsys.readouterr().out
    assert email in output and password not in output
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == email)).one()
        member = db.scalars(
            select(TenantMember).where(
                TenantMember.tenant_id == tenant["tenant_id"], TenantMember.user_id == user.id
            )
        ).one()
        professional = db.get(Professional, tenant["professional"]["id"])
        assert member.role == "barber" and member.is_active is True
        assert professional.user_id == user.id
    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    assert any(t["role"] == "barber" for t in login.json()["tenants"])
    headers = {
        "Authorization": f"Bearer {login.json()['access_token']}",
        "X-Tenant-Id": str(tenant["tenant_id"]),
    }
    me_professional = client.get("/api/barber/me/professional", headers=headers)
    assert me_professional.status_code == 200
    assert me_professional.json()["id"] == tenant["professional"]["id"]
