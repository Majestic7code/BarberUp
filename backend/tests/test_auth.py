from sqlalchemy import select

from app.core.config import settings
from app.db.models import Notification, PasswordResetToken, RefreshToken, User
from app.db.session import SessionLocal
from tests.conftest import SUPERADMIN, login


def test_login_sets_httponly_refresh_cookie(client):
    response = client.post("/api/auth/login", json=SUPERADMIN)
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["email"] == SUPERADMIN["email"]
    assert body["token_type"] == "bearer"
    assert body["access_token"]
    cookie = response.headers.get("set-cookie", "")
    assert "barbaflow_refresh=" in cookie
    assert "HttpOnly" in cookie
    assert "Path=/api/auth" in cookie


def test_login_rejects_wrong_password_and_unknown_user(client):
    assert (
        client.post("/api/auth/login", json={"email": SUPERADMIN["email"], "password": "wrong"}).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={"email": "nobody@barbaflow.com", "password": "wrong"}
        ).status_code
        == 401
    )


def test_brute_force_lockout_after_failures(client):
    email = "lockout-target@barbaflow.com"
    for _ in range(settings.login_max_failed):
        response = client.post("/api/auth/login", json={"email": email, "password": "bad-password"})
        assert response.status_code == 401
    blocked = client.post("/api/auth/login", json={"email": email, "password": "bad-password"})
    assert blocked.status_code == 429


def test_refresh_rotation_revokes_previous_token(client):
    client.post("/api/auth/login", json=SUPERADMIN)
    first_cookie = client.cookies.get("barbaflow_refresh")
    assert first_cookie
    r1 = client.post("/api/auth/refresh")
    assert r1.status_code == 200
    second_cookie = client.cookies.get("barbaflow_refresh")
    assert second_cookie and second_cookie != first_cookie
    # Reutilizar o refresh antigo (revogado) deve falhar.
    client.cookies.set("barbaflow_refresh", first_cookie, path="/api/auth")
    r2 = client.post("/api/auth/refresh")
    assert r2.status_code == 401
    with SessionLocal() as db:
        old = db.scalars(select(RefreshToken).where(RefreshToken.token_hash != "")).all()
        assert any(t.revoked_at is not None for t in old)


def test_logout_revokes_refresh_token(client):
    client.post("/api/auth/login", json=SUPERADMIN)
    cookie = client.cookies.get("barbaflow_refresh")
    assert client.post("/api/auth/logout").status_code == 200
    client.cookies.set("barbaflow_refresh", cookie, path="/api/auth")
    assert client.post("/api/auth/refresh").status_code == 401


def test_protected_routes_require_token(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer invalid"}).status_code == 401
    assert client.get("/api/barber/dashboard").status_code == 401


def test_me_and_profile_update(client, make_tenant):
    tenant = make_tenant()
    token = tenant["token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["tenants"][0]["tenant_id"] == tenant["tenant_id"]
    updated = client.patch(
        "/api/auth/me", headers=headers, json={"name": "Dono Atualizado", "phone": "11988887777"}
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Dono Atualizado"


def test_forgot_and_reset_password_flow(client, make_tenant):
    tenant = make_tenant()
    email = tenant["owner_email"]
    response = client.post("/api/auth/forgot-password", json={"email": email})
    assert response.status_code == 200
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == email)).first()
        tokens = db.scalars(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id)).all()
        assert len(tokens) == 1
        note = db.scalars(
            select(Notification)
            .where(Notification.type == "password_reset", Notification.recipient == email)
            .order_by(Notification.id.desc())
        ).first()
        assert note is not None
        assert note.status == "not_configured"
        # O token é opaco; recuperamos pelo link contido na notificação enfileirada.
        raw = note.body.split("token=")[1].split()[0]
    reset = client.post("/api/auth/reset-password", json={"token": raw, "password": "New#Strong12345"})
    assert reset.status_code == 200, reset.text
    assert (
        client.post(
            "/api/auth/reset-password", json={"token": raw, "password": "Other#Strong12345"}
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/auth/login", json={"email": email, "password": tenant["owner_password"]}
        ).status_code
        == 401
    )
    login(client, email, "New#Strong12345")


def test_change_password_requires_current_password(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    bad = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": "wrong", "new_password": "Other#Strong1234"},
    )
    assert bad.status_code == 400
    same = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": tenant["owner_password"], "new_password": tenant["owner_password"]},
    )
    assert same.status_code == 400
    ok = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": tenant["owner_password"], "new_password": "Other#Strong1234"},
    )
    assert ok.status_code == 200
    login(client, tenant["owner_email"], "Other#Strong1234")
