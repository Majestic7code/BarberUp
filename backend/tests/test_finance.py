from tests.test_booking import next_available_slot


def _completed_appointment(client, tenant, phone="11944443333"):
    _, slots = next_available_slot(client, tenant)
    payload = {
        "customer_name": "Cliente Financeiro",
        "customer_phone": phone,
        "service_id": tenant["service"]["id"],
        "professional_id": tenant["professional"]["id"],
        "start_at": slots[0]["start_at"],
        "status": "confirmed",
    }
    appt = client.post("/api/barber/appointments", headers=tenant["headers"], json=payload).json()
    for status in ("in_progress", "completed"):
        response = client.patch(
            f"/api/barber/appointments/{appt['id']}/status",
            headers=tenant["headers"],
            json={"status": status},
        )
        assert response.status_code == 200
    return appt


def test_payment_requires_completed_appointment(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    _, slots = next_available_slot(client, tenant)
    pending = client.post(
        "/api/barber/appointments",
        headers=headers,
        json={
            "customer_name": "Cliente Pagamento",
            "customer_phone": "11944440000",
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "start_at": slots[0]["start_at"],
            "status": "confirmed",
        },
    ).json()
    # Não é possível registrar pagamento de atendimento ainda não concluído.
    early = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"appointment_id": pending["id"], "amount_cents": 5000, "method": "pix", "status": "paid"},
    )
    assert early.status_code == 422
    assert (
        client.post(
            "/api/barber/finance/payments",
            headers=headers,
            json={"appointment_id": pending["id"], "amount_cents": 0, "method": "pix", "status": "paid"},
        ).status_code
        == 422
    )


def test_finance_flow_payments_expenses_summary_and_csv(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    appt = _completed_appointment(client, tenant)
    # Pagamento acima do valor do atendimento é rejeitado.
    too_much = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"appointment_id": appt["id"], "amount_cents": 6000, "method": "pix", "status": "paid"},
    )
    assert too_much.status_code == 422
    payment = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"appointment_id": appt["id"], "amount_cents": 3000, "method": "pix", "status": "paid"},
    )
    assert payment.status_code == 201, payment.text
    assert payment.json()["customer_name"] == "Cliente Financeiro" and payment.json()["appointment_reference"]
    second = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"appointment_id": appt["id"], "amount_cents": 2000, "method": "cash", "status": "pending"},
    )
    assert second.status_code == 201
    # Pagar o restante pending -> paid funciona; excedente depois é bloqueado.
    paid_second = client.patch(
        f"/api/barber/finance/payments/{second.json()['id']}", headers=headers, json={"status": "paid"}
    )
    assert paid_second.status_code == 200 and paid_second.json()["paid_at"]
    extra = client.post(
        "/api/barber/finance/payments",
        headers=headers,
        json={"appointment_id": appt["id"], "amount_cents": 1, "method": "cash", "status": "paid"},
    )
    assert extra.status_code == 422
    # Despesa com descrição maliciosa para CSV.
    expense = client.post(
        "/api/barber/finance/expenses",
        headers=headers,
        json={
            "description": "=CMD|' /C calc'!A0",
            "category": "produtos",
            "amount_cents": 1500,
            "incurred_on": "2026-12-23",
        },
    )
    assert expense.status_code == 201, expense.text
    summary = client.get("/api/barber/finance/summary", headers=headers).json()
    assert summary["received_cents"] == 5000
    assert summary["expenses_cents"] >= 1500
    assert summary["estimated_profit_cents"] == summary["received_cents"] - summary["expenses_cents"]
    assert summary["completed_services_count"] == 1
    assert summary["by_method"] == {"pix": 3000, "cash": 2000}
    # Exportação CSV com neutralização de fórmulas.
    csv_response = client.get("/api/barber/finance/export.csv", headers=headers, params={"kind": "expenses"})
    assert csv_response.status_code == 200
    assert "text/csv" in csv_response.headers["content-type"]
    text = csv_response.content.decode("utf-8-sig")
    assert "'=CMD" in text
    payments_csv = client.get("/api/barber/finance/export.csv", headers=headers, params={"kind": "payments"})
    assert payments_csv.status_code == 200
    decoded_payments_csv = payments_csv.content.decode("utf-8-sig")
    assert "30,00" in decoded_payments_csv and "20,00" in decoded_payments_csv
    # Exclusão restrita ao dono.
    assert (
        client.delete(f"/api/barber/finance/payments/{payment.json()['id']}", headers=headers).status_code
        == 200
    )
    assert (
        client.delete(f"/api/barber/finance/expenses/{expense.json()['id']}", headers=headers).status_code
        == 200
    )


def test_customer_anonymization_and_export(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    customer = client.post(
        "/api/barber/customers",
        headers=headers,
        json={
            "name": "Titular LGPD",
            "phone": "11933332222",
            "email": "titular@example.com",
            "notes": "Prefere degrade",
        },
    ).json()
    exported = client.get(f"/api/barber/customers/{customer['id']}/export", headers=headers)
    assert exported.status_code == 200
    assert exported.json()["customer"]["email"] == "titular@example.com"
    anonymized = client.post(f"/api/barber/customers/{customer['id']}/anonymize", headers=headers)
    assert anonymized.status_code == 200
    after = client.get(f"/api/barber/customers/{customer['id']}", headers=headers).json()
    assert after["name"] == "Cliente anonimizado"
    assert after["email"] is None and after["notes"] is None and after["anonymized_at"]
    assert "11933332222" not in after["phone"]
    logs = client.get("/api/barber/audit-logs", headers=headers).json()["items"]
    assert any(item["action"] == "customer.anonymized" for item in logs)


def test_dashboard_aggregates_real_data(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    _completed_appointment(client, tenant, phone="11922221111")
    dashboard = client.get("/api/barber/dashboard", headers=headers)
    assert dashboard.status_code == 200, dashboard.text
    data = dashboard.json()
    assert data["period"]["total_appointments"] >= 1
    assert data["period"]["completed"] >= 1
    assert data["period"]["expected_revenue_cents"] >= 5000
    for period in ("today", "week", "month"):
        assert (
            client.get("/api/barber/dashboard", headers=headers, params={"period": period}).status_code == 200
        )
    custom = client.get(
        "/api/barber/dashboard",
        headers=headers,
        params={"period": "custom", "date_from": "2026-12-01", "date_to": "2026-12-31"},
    )
    assert custom.status_code == 200
    assert (
        client.get("/api/barber/dashboard", headers=headers, params={"period": "custom"}).status_code == 422
    )
