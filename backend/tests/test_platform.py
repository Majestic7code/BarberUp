"""Testes da área administrativa da plataforma (sem planos, assinaturas ou checkout)."""

from app.core.config import settings


def test_platform_stats_settings_and_tenant_listing(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    stats = client.get("/api/platform/stats", headers=superadmin_headers)
    assert stats.status_code == 200
    body = stats.json()
    assert body["tenants_total"] >= 1
    assert body["tenants_active"] >= 1
    assert set(body) == {
        "tenants_total",
        "tenants_active",
        "tenants_suspended",
        "users_total",
        "customers_total",
        "appointments_total",
    }
    # Não há mais cobrança/assinatura na plataforma.
    for key in ("mrr_cents", "arr_cents", "active_subscriptions"):
        assert key not in body
    settings_before = client.get("/api/platform/settings", headers=superadmin_headers).json()
    updated = client.put(
        "/api/platform/settings",
        headers=superadmin_headers,
        json={
            "platform_name": settings_before.get("platform_name") or "BarbaFlow",
            "support_email": "suporte@barbaflow.com",
        },
    )
    assert updated.status_code == 200
    tenants = client.get(
        "/api/platform/tenants", headers=superadmin_headers, params={"search": tenant["slug"]}
    ).json()
    assert tenants["total"] >= 1 and tenants["items"][0]["slug"] == tenant["slug"]
    detail = client.get(f"/api/platform/tenants/{tenant['tenant_id']}", headers=superadmin_headers)
    assert detail.status_code == 200 and detail.json()["slug"] == tenant["slug"]
    assert "whatsapp" not in detail.json()


def test_removed_billing_checkout_and_webhook_endpoints_return_404(client, superadmin_headers):
    assert client.get("/api/platform/plans", headers=superadmin_headers).status_code == 404
    assert client.get("/api/platform/subscription-payments", headers=superadmin_headers).status_code == 404
    assert (
        client.post(
            "/api/platform/subscriptions/1/checkout",
            headers=superadmin_headers,
        ).status_code
        in (404, 405)
    )
    assert (
        client.post(
            "/api/webhooks/stripe",
            content=b"{}",
            headers={"stripe-signature": "t=1,v1=abc"},
        ).status_code
        in (404, 405)
    )
    assert not hasattr(settings, "stripe_secret_key")
    assert not hasattr(settings, "whatsapp_token")


def test_suspend_and_reactivate_tenant_blocks_panel_and_public(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    suspended = client.patch(
        f"/api/platform/tenants/{tenant['tenant_id']}",
        headers=superadmin_headers,
        json={"status": "suspended"},
    )
    assert suspended.status_code == 200 and suspended.json()["status"] == "suspended"
    # Login continua existindo, mas o painel e a página pública ficam indisponíveis.
    assert client.get("/api/barber/dashboard", headers=tenant["headers"]).status_code == 403
    assert client.get(f"/api/public/tenants/{tenant['slug']}").status_code == 404
    assert (
        client.post(
            "/api/auth/login", json={"email": tenant["owner_email"], "password": tenant["owner_password"]}
        ).status_code
        == 200
    )
    back = client.patch(
        f"/api/platform/tenants/{tenant['tenant_id']}", headers=superadmin_headers, json={"status": "active"}
    )
    assert back.status_code == 200
    assert client.get("/api/barber/dashboard", headers=tenant["headers"]).status_code == 200
    assert client.get(f"/api/public/tenants/{tenant['slug']}").status_code == 200


def test_panel_is_not_gated_by_plans_or_subscriptions(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    # Sem plano/assinatura, criar vários profissionais e serviços continua liberado.
    for i in range(3):
        created = client.post(
            "/api/barber/professionals",
            headers=headers,
            json={"name": f"Barbeiro Extra {i}", "service_ids": [tenant["service"]["id"]]},
        )
        assert created.status_code == 201, created.text
    for i in range(18):
        created = client.post(
            "/api/barber/services",
            headers=headers,
            json={"name": f"Serviço Extra {i}", "price_cents": 1000, "duration_minutes": 15},
        )
        assert created.status_code == 201, created.text
    # Reativar serviço/profissional não depende de limite de plano.
    services = client.get("/api/barber/services", headers=headers, params={"include_inactive": True}).json()
    first = services[0]
    assert (
        client.patch(f"/api/barber/services/{first['id']}", headers=headers, json={"is_active": False}).status_code
        == 200
    )
    assert (
        client.patch(f"/api/barber/services/{first['id']}", headers=headers, json={"is_active": True}).status_code
        == 200
    )
    # A barbearia não recebe bloqueio 402 por "trial expirado" ou assinatura.
    assert client.get("/api/barber/services", headers=headers).status_code == 200


def test_platform_user_status_toggle(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    users = client.get(
        "/api/platform/users", headers=superadmin_headers, params={"search": tenant["owner_email"]}
    ).json()
    user = users["items"][0]
    disabled = client.patch(
        f"/api/platform/users/{user['id']}/status", headers=superadmin_headers, json={"is_active": False}
    )
    assert disabled.status_code == 200 and disabled.json()["is_active"] is False
    assert (
        client.get("/api/auth/me", headers={"Authorization": f"Bearer {tenant['token']}"}).status_code == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={"email": tenant["owner_email"], "password": tenant["owner_password"]}
        ).status_code
        == 401
    )
    enabled = client.patch(
        f"/api/platform/users/{user['id']}/status", headers=superadmin_headers, json={"is_active": True}
    )
    assert enabled.status_code == 200 and enabled.json()["is_active"] is True
