import os
from pathlib import Path

import pytest

TEST_DB = Path(__file__).resolve().parent / "test_barbaflow.db"

os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = "sqlite:///./tests/test_barbaflow.db"
os.environ["JWT_SECRET"] = "test-secret-0123456789abcdef0123456789abcdef0123456789"
os.environ["AUTO_CREATE_SCHEMA"] = "true"
os.environ["LOGIN_RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["RATE_LIMIT_PER_MINUTE"] = "100000"
os.environ["LOGIN_MAX_FAILED"] = "5"
os.environ["PUBLIC_BASE_URL"] = "http://localhost:5173"
os.environ["FRONTEND_URL"] = "http://localhost:5173"
os.environ["LOG_LEVEL"] = "WARNING"
for key in (
    "SMTP_HOST",
    "WHATSAPP_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "SENTRY_DSN",
):
    os.environ.pop(key, None)

for suffix in ("", "-wal", "-shm"):
    candidate = Path(f"{TEST_DB}{suffix}")
    if candidate.exists():
        candidate.unlink()

from fastapi.testclient import TestClient  # noqa: E402

from app.core.security import hash_password  # noqa: E402
from app.db.models import User  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.main import app, limiter  # noqa: E402
from app.services.billing import seed_default_plans  # noqa: E402

SUPERADMIN = {"email": "root@barbaflow.com", "password": "Root#Strong12345"}
OWNER_PASSWORD = "Owner#Strong12345"


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="session", autouse=True)
def seed(client):
    with SessionLocal() as db:
        seed_default_plans(db)
        if not db.query(User).filter(User.email == SUPERADMIN["email"]).first():
            db.add(
                User(
                    name="Super Admin",
                    email=SUPERADMIN["email"],
                    password_hash=hash_password(SUPERADMIN["password"]),
                    platform_role="superadmin",
                    is_active=True,
                )
            )
            db.commit()
    return None


@pytest.fixture(autouse=True)
def reset_limiter(client):
    limiter.reset()
    client.cookies.clear()
    yield


def login(client, email: str, password: str) -> str:
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def auth(token: str, tenant_id: int | None = None) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if tenant_id is not None:
        headers["X-Tenant-Id"] = str(tenant_id)
    return headers


@pytest.fixture(scope="session")
def superadmin_headers(client):
    return auth(login(client, SUPERADMIN["email"], SUPERADMIN["password"]))


_tenant_counter = {"n": 0}


@pytest.fixture
def make_tenant(client, superadmin_headers):
    def _make(name: str | None = None, *, plan_slug: str = "profissional", with_service: bool = True) -> dict:
        _tenant_counter["n"] += 1
        n = _tenant_counter["n"]
        plans = client.get("/api/platform/plans", headers=superadmin_headers).json()
        plan = next(p for p in plans if p["slug"] == plan_slug)
        slug = f"barbearia-{n}"
        response = client.post(
            "/api/platform/tenants",
            headers=superadmin_headers,
            json={
                "name": name or f"Barbearia Teste {n}",
                "slug": slug,
                "email": f"contato{n}@barbaflow.com",
                "plan_id": plan["id"],
                "owner_name": "Dono Teste",
                "owner_email": f"dono{n}@barbaflow.com",
                "owner_password": OWNER_PASSWORD,
                "owner_phone": "11999990000",
                "timezone": "America/Sao_Paulo",
                "city": "São Paulo",
                "state": "SP",
            },
        )
        assert response.status_code == 201, response.text
        tenant = response.json()
        token = login(client, f"dono{n}@barbaflow.com", OWNER_PASSWORD)
        headers = auth(token, tenant["id"])
        data = {
            "tenant": tenant,
            "tenant_id": tenant["id"],
            "slug": slug,
            "owner_email": f"dono{n}@barbaflow.com",
            "owner_password": OWNER_PASSWORD,
            "token": token,
            "headers": headers,
        }
        if with_service:
            svc = client.post(
                "/api/barber/services",
                headers=headers,
                json={"name": "Corte", "price_cents": 5000, "duration_minutes": 30, "is_active": True},
            )
            assert svc.status_code == 201, svc.text
            pro = client.post(
                "/api/barber/professionals",
                headers=headers,
                json={"name": "Barbeiro", "is_active": True, "service_ids": [svc.json()["id"]]},
            )
            assert pro.status_code == 201, pro.text
            data["service"] = svc.json()
            data["professional"] = pro.json()
        return data

    return _make
