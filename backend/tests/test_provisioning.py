"""Provisionamento da primeira conta de dono e da barbearia via CLI."""

import itertools

from sqlalchemy import func, select

from app import cli
from app.core.security import verify_password
from app.db.models import BusinessHours, Tenant, TenantMember, User
from app.db.session import SessionLocal

_counter = itertools.count(1)


def _cli_args(*, shop_name, slug, owner_name, email, password="Owner#Strong12345", extra=()):
    args = [
        "create-tenant-owner",
        "--shop-name",
        shop_name,
        "--slug",
        slug,
        "--owner-name",
        owner_name,
        "--owner-email",
        email,
    ]
    if password is not None:
        args += ["--owner-password", password]
    args += list(extra)
    return args


def test_cli_creates_tenant_owner_membership_and_business_hours(client, capsys, monkeypatch):
    n = next(_counter)
    slug = f"cli-barbearia-{n}"
    email = f"cli-dono{n}@example.com"
    monkeypatch.delenv("BARBAFLOW_OWNER_PASSWORD", raising=False)
    code = cli.main(
        _cli_args(
            shop_name="Barbearia CLI",
            slug=slug,
            owner_name="Dono CLI",
            email=email,
            extra=["--city", "Curitiba", "--state", "pr"],
        )
    )
    assert code == 0
    out = capsys.readouterr().out
    assert "Barbearia e dono provisionados com sucesso" in out
    assert "Barbearia CLI" in out and slug in out and email in out
    assert "Owner#Strong12345" not in out
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == email)).one()
        assert user.platform_role == "user" and user.is_active is True
        assert verify_password("Owner#Strong12345", user.password_hash)
        assert user.password_hash.startswith("$argon2")
        tenant = db.scalars(select(Tenant).where(Tenant.slug == slug)).one()
        assert tenant.name == "Barbearia CLI" and tenant.status == "active"
        assert tenant.state == "PR"
        member = db.scalars(
            select(TenantMember).where(
                TenantMember.tenant_id == tenant.id, TenantMember.user_id == user.id
            )
        ).one()
        assert member.role == "owner" and member.is_active is True
        hours = db.scalar(
            select(func.count(BusinessHours.id)).where(BusinessHours.tenant_id == tenant.id)
        )
        assert hours == 7
        tenant_id = tenant.id
    # O dono criado consegue logar no painel de equipe e acessar a própria barbearia.
    login = client.post("/api/auth/login", json={"email": email, "password": "Owner#Strong12345"})
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["user"]["platform_role"] == "user"
    assert any(t["tenant_id"] == tenant_id and t["role"] == "owner" for t in body["tenants"])
    token = body["access_token"]
    dashboard = client.get(
        "/api/barber/dashboard",
        headers={"Authorization": f"Bearer {token}", "X-Tenant-Id": str(tenant_id)},
    )
    assert dashboard.status_code == 200, dashboard.text
    # E não entra pela área de cliente (conta de equipe).
    assert (
        client.post("/api/client/login", json={"email": email, "password": "Owner#Strong12345"}).status_code
        == 403
    )


def test_cli_requires_all_fields_valid_password_and_blocks_duplicates(capsys, monkeypatch):
    n = next(_counter)
    monkeypatch.delenv("BARBAFLOW_OWNER_PASSWORD", raising=False)
    base_slug = f"cli-dup-{n}"
    base_email = f"cli-dup{n}@example.com"
    # Senha ausente: nenhuma senha padrão é usada.
    assert (
        cli.main(
            _cli_args(
                shop_name="Sem Senha",
                slug=base_slug,
                owner_name="Dono",
                email=base_email,
                password=None,
            )
        )
        == 2
    )
    assert "obrigatório" in capsys.readouterr().err
    # Senha fraca.
    assert (
        cli.main(
            _cli_args(
                shop_name="Senha Fraca",
                slug=base_slug,
                owner_name="Dono",
                email=base_email,
                password="fraca",
            )
        )
        == 2
    )
    assert "Senha inválida" in capsys.readouterr().err
    # Slug inválido.
    assert (
        cli.main(
            _cli_args(
                shop_name="Slug Inválido",
                slug="Slug Com Espaço!",
                owner_name="Dono",
                email=base_email,
            )
        )
        == 2
    )
    capsys.readouterr()
    # Criação válida via variável de ambiente (sem senha em argumento).
    monkeypatch.setenv("BARBAFLOW_OWNER_PASSWORD", "EnvOwner#Strong123")
    assert (
        cli.main(
            _cli_args(
                shop_name="Barbearia Original",
                slug=base_slug,
                owner_name="Dono Original",
                email=base_email,
                password=None,
            )
        )
        == 0
    )
    capsys.readouterr()
    # E-mail duplicado (mesmo com slug novo) é bloqueado.
    assert (
        cli.main(
            _cli_args(
                shop_name="Outra Loja",
                slug=f"{base_slug}-outra",
                owner_name="Outro Dono",
                email=base_email,
            )
        )
        == 2
    )
    assert "Já existe um usuário" in capsys.readouterr().err
    # Slug duplicado (mesmo com e-mail novo) é bloqueado.
    assert (
        cli.main(
            _cli_args(
                shop_name="Outra Loja",
                slug=base_slug,
                owner_name="Outro Dono",
                email=f"outro{n}@example.com",
            )
        )
        == 2
    )
    assert "Já existe uma barbearia" in capsys.readouterr().err
    with SessionLocal() as db:
        tenants = db.scalars(select(Tenant).where(Tenant.slug.like(f"{base_slug}%"))).all()
        assert [t.slug for t in tenants] == [base_slug]
        users = db.scalars(select(User).where(User.email == base_email)).all()
        assert len(users) == 1
