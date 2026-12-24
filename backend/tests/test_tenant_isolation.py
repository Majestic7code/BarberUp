from tests.test_booking import next_available_slot, public_payload


def test_tenant_header_is_required_and_must_match_membership(client, make_tenant):
    a = make_tenant()
    b = make_tenant()
    token_a = a["token"]
    assert (
        client.get("/api/barber/dashboard", headers={"Authorization": f"Bearer {token_a}"}).status_code == 400
    )
    assert (
        client.get(
            "/api/barber/dashboard", headers={"Authorization": f"Bearer {token_a}", "X-Tenant-Id": "abc"}
        ).status_code
        == 400
    )
    # Dono da barbearia A não pode acessar o tenant B trocando o header.
    assert (
        client.get(
            "/api/barber/dashboard",
            headers={"Authorization": f"Bearer {token_a}", "X-Tenant-Id": str(b["tenant_id"])},
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/barber/dashboard", headers={"Authorization": f"Bearer {token_a}", "X-Tenant-Id": "999999"}
        ).status_code
        == 403
    )
    assert client.get("/api/barber/dashboard", headers=a["headers"]).status_code == 200


def test_cross_tenant_resource_access_returns_404(client, make_tenant):
    a = make_tenant()
    b = make_tenant()
    # Serviço, profissional e cliente de B não são visíveis/ editáveis por A.
    assert (
        client.patch(
            f"/api/barber/services/{b['service']['id']}", headers=a["headers"], json={"name": "Hack"}
        ).status_code
        == 404
    )
    assert (
        client.delete(f"/api/barber/services/{b['service']['id']}", headers=a["headers"]).status_code == 404
    )
    assert (
        client.patch(
            f"/api/barber/professionals/{b['professional']['id']}",
            headers=a["headers"],
            json={"name": "Hack"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/barber/professionals/{b['professional']['id']}/schedule", headers=a["headers"]
        ).status_code
        == 404
    )
    # Cliente de B
    customer_b = client.post(
        "/api/barber/customers",
        headers=b["headers"],
        json={"name": "Cliente B", "phone": "11912345678"},
    ).json()
    assert client.get(f"/api/barber/customers/{customer_b['id']}", headers=a["headers"]).status_code == 404
    assert (
        client.patch(
            f"/api/barber/customers/{customer_b['id']}", headers=a["headers"], json={"name": "Hack"}
        ).status_code
        == 404
    )
    assert (
        client.post(f"/api/barber/customers/{customer_b['id']}/anonymize", headers=a["headers"]).status_code
        == 404
    )
    # Agendamento de B não aparece nem pode ser alterado por A.
    _, slots = next_available_slot(client, b)
    booked = client.post(
        f"/api/public/tenants/{b['slug']}/appointments", json=public_payload(b, slots[0])
    ).json()
    b_list = client.get("/api/barber/appointments", headers=b["headers"]).json()
    appointment_b = b_list["items"][0]
    assert (
        client.get(f"/api/barber/appointments/{appointment_b['id']}", headers=a["headers"]).status_code == 404
    )
    assert (
        client.patch(
            f"/api/barber/appointments/{appointment_b['id']}/status",
            headers=a["headers"],
            json={"status": "cancelled"},
        ).status_code
        == 404
    )
    a_list = client.get("/api/barber/appointments", headers=a["headers"]).json()
    assert all(item["id"] != appointment_b["id"] for item in a_list["items"])
    assert all(item["reference"] != booked["reference"] for item in a_list["items"])
    # Serviço de outra barbearia não pode ser vinculado a profissional de A.
    response = client.patch(
        f"/api/barber/professionals/{a['professional']['id']}",
        headers=a["headers"],
        json={"service_ids": [b["service"]["id"]]},
    )
    assert response.status_code == 422


def test_regular_owner_cannot_access_superadmin_platform(client, make_tenant):
    tenant = make_tenant()
    for method, path in (
        ("get", "/api/platform/stats"),
        ("get", "/api/platform/tenants"),
        ("get", "/api/platform/users"),
        ("get", "/api/platform/audit-logs"),
        ("get", "/api/platform/settings"),
    ):
        response = getattr(client, method)(path, headers=tenant["headers"])
        assert response.status_code == 403, (path, response.status_code)
    # Superadmin não é automaticamente membro de barbearias.
    from tests.conftest import SUPERADMIN, auth, login

    token = login(client, SUPERADMIN["email"], SUPERADMIN["password"])
    assert client.get("/api/barber/dashboard", headers=auth(token, tenant["tenant_id"])).status_code == 403


def test_audit_log_only_shows_own_tenant(client, make_tenant):
    a = make_tenant()
    b = make_tenant()
    client.post(
        "/api/barber/customers",
        headers=b["headers"],
        json={"name": "Cliente Auditoria B", "phone": "11912340000"},
    )
    logs_a = client.get("/api/barber/audit-logs", headers=a["headers"]).json()
    logs_b = client.get("/api/barber/audit-logs", headers=b["headers"]).json()
    assert all(item["tenant_id"] == a["tenant_id"] for item in logs_a["items"])
    assert any(item["tenant_id"] == b["tenant_id"] for item in logs_b["items"])
    assert not any("Cliente Auditoria B" in str(item["meta"]) for item in logs_a["items"])
