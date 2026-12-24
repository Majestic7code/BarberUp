from app.core.config import settings


def test_platform_stats_plans_and_settings(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    stats = client.get("/api/platform/stats", headers=superadmin_headers)
    assert stats.status_code == 200
    body = stats.json()
    assert body["tenants_total"] >= 1 and body["mrr_cents"] > 0
    plans = client.get("/api/platform/plans", headers=superadmin_headers).json()
    assert {"essencial", "profissional", "premium"} <= {p["slug"] for p in plans}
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


def test_plan_limits_are_enforced_in_backend(client, superadmin_headers, make_tenant):
    tenant = make_tenant(plan_slug="essencial")
    headers = tenant["headers"]
    # Essencial permite 2 profissionais ativos; já existe 1 criado no fixture.
    second = client.post(
        "/api/barber/professionals",
        headers=headers,
        json={"name": "Segundo Barbeiro", "service_ids": [tenant["service"]["id"]]},
    )
    assert second.status_code == 201, second.text
    third = client.post(
        "/api/barber/professionals",
        headers=headers,
        json={"name": "Terceiro Barbeiro", "service_ids": [tenant["service"]["id"]]},
    )
    assert third.status_code == 403
    assert "Limite do plano" in third.json()["detail"]
    # Serviços: limite 15 no Essencial.
    for i in range(14):
        response = client.post(
            "/api/barber/services",
            headers=headers,
            json={"name": f"Serviço Extra {i}", "price_cents": 1000, "duration_minutes": 15},
        )
        assert response.status_code == 201, response.text
    blocked = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": "Serviço 16", "price_cents": 1000, "duration_minutes": 15},
    )
    assert blocked.status_code == 403
    # Desativar um serviço libera espaço; reativar sem espaço é bloqueado novamente.
    first_service_id = client.get("/api/barber/services", headers=headers).json()[0]["id"]
    deactivated = client.patch(
        f"/api/barber/services/{first_service_id}", headers=headers, json={"is_active": False}
    )
    assert deactivated.status_code == 200
    assert (
        client.post(
            "/api/barber/services",
            headers=headers,
            json={"name": "Serviço 16", "price_cents": 1000, "duration_minutes": 15},
        ).status_code
        == 201
    )
    assert (
        client.patch(
            f"/api/barber/services/{deactivated.json()['id']}", headers=headers, json={"is_active": True}
        ).status_code
        == 403
    )


def test_expired_trial_blocks_writes_but_not_reads(client, superadmin_headers, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    expired = client.patch(
        f"/api/platform/subscriptions/{tenant['tenant_id']}",
        headers=superadmin_headers,
        json={"status": "trialing", "trial_ends_at": "2020-01-01T00:00:00Z"},
    )
    assert expired.status_code == 200, expired.text
    write = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": "Bloqueado", "price_cents": 1000, "duration_minutes": 30},
    )
    assert write.status_code == 402
    assert client.get("/api/barber/services", headers=headers).status_code == 200
    # Registrar pagamento manual reativa a assinatura e libera as escritas.
    payment = client.post(
        "/api/platform/subscription-payments",
        headers=superadmin_headers,
        json={"tenant_id": tenant["tenant_id"], "amount_cents": 14990, "status": "paid"},
    )
    assert payment.status_code == 201, payment.text
    assert (
        client.post(
            "/api/barber/services",
            headers=headers,
            json={"name": "Liberado", "price_cents": 1000, "duration_minutes": 30},
        ).status_code
        == 201
    )
    # Checkout Stripe sem credenciais responde 503 explícito (nunca simula pagamento).
    checkout = client.post(
        f"/api/platform/subscriptions/{tenant['tenant_id']}/checkout", headers=superadmin_headers
    )
    assert checkout.status_code == 503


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


def test_stripe_not_configured_is_reported_explicitly():
    assert settings.stripe_enabled is False
