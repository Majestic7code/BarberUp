from concurrent.futures import ThreadPoolExecutor

from tests.test_booking import next_available_slot, public_payload


def test_service_crud_and_delete_guard(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    created = client.post(
        "/api/barber/services",
        headers=headers,
        json={
            "name": "Barba Terapia",
            "description": "Toalha quente",
            "category": "Barba",
            "price_cents": 6500,
            "duration_minutes": 45,
            "professional_ids": [tenant["professional"]["id"]],
        },
    )
    assert created.status_code == 201, created.text
    service = created.json()
    assert service["professional_ids"] == [tenant["professional"]["id"]]
    duplicate = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": "barba terapia", "price_cents": 1000, "duration_minutes": 30},
    )
    assert duplicate.status_code == 409
    updated = client.patch(
        f"/api/barber/services/{service['id']}",
        headers=headers,
        json={"price_cents": 7000, "professional_ids": []},
    )
    assert (
        updated.status_code == 200
        and updated.json()["price_cents"] == 7000
        and updated.json()["professional_ids"] == []
    )
    # Serviço com agendamento futuro não pode ser excluído (precisa ser desativado).
    # O serviço acima não está vinculado a nenhum profissional; vincule antes de agendar.
    client.patch(
        f"/api/barber/services/{service['id']}",
        headers=headers,
        json={"professional_ids": [tenant["professional"]["id"]]},
    )
    _, slots = next_available_slot(client, {**tenant, "service": {**tenant["service"], "id": service["id"]}})
    booked = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments",
        json=public_payload({**tenant, "service": {**tenant["service"], "id": service["id"]}}, slots[0]),
    )
    assert booked.status_code == 201, booked.text
    assert client.delete(f"/api/barber/services/{service['id']}", headers=headers).status_code == 409
    # Serviço sem agendamentos futuros é removido (soft delete).
    other = client.post(
        "/api/barber/services",
        headers=headers,
        json={"name": "Sem Uso", "price_cents": 1000, "duration_minutes": 15},
    ).json()
    assert client.delete(f"/api/barber/services/{other['id']}", headers=headers).status_code == 200
    assert all(s["id"] != other["id"] for s in client.get("/api/barber/services", headers=headers).json())


def test_professional_crud_schedule_and_business_hours(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    pro = tenant["professional"]
    schedule = client.get(f"/api/barber/professionals/{pro['id']}/schedule", headers=headers)
    assert schedule.status_code == 200 and len(schedule.json()) == 7
    days = [
        {
            "weekday": d["weekday"],
            "is_available": d["weekday"] != 6,
            "start_time": "10:00" if d["weekday"] == 0 else d["start_time"],
            "end_time": d["end_time"],
            "break_start": d["break_start"],
            "break_end": d["break_end"],
        }
        for d in schedule.json()
    ]
    updated = client.put(
        f"/api/barber/professionals/{pro['id']}/schedule", headers=headers, json={"days": days}
    )
    assert updated.status_code == 200, updated.text
    assert next(d for d in updated.json() if d["weekday"] == 0)["start_time"] == "10:00"
    assert next(d for d in updated.json() if d["weekday"] == 6)["is_available"] is False
    invalid = client.put(
        f"/api/barber/professionals/{pro['id']}/schedule",
        headers=headers,
        json={
            "days": [{"weekday": 0, "is_available": True, "start_time": "18:00", "end_time": "09:00"}] * 1
            + days[1:]
        },
    )
    assert invalid.status_code == 422

    hours = client.get("/api/barber/business-hours", headers=headers)
    assert hours.status_code == 200 and len(hours.json()) == 7
    bad_hours = [dict(h, open_time="19:00", close_time="09:00") for h in hours.json()]
    assert (
        client.put("/api/barber/business-hours", headers=headers, json={"days": bad_hours}).status_code == 422
    )
    ok_hours = [dict(h) for h in hours.json()]
    ok_hours[0]["break_start"] = None
    ok_hours[0]["break_end"] = None
    assert (
        client.put("/api/barber/business-hours", headers=headers, json={"days": ok_hours}).status_code == 200
    )

    deleted = client.delete(f"/api/barber/professionals/{pro['id']}", headers=headers)
    assert deleted.status_code == 200
    assert client.get(f"/api/barber/professionals/{pro['id']}/schedule", headers=headers).status_code == 404


def test_barbershop_settings_and_notifications_flow(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    shop = client.get("/api/barber/barbershop", headers=headers).json()
    assert shop["slug"] == tenant["slug"]
    patch = client.patch(
        "/api/barber/barbershop",
        headers=headers,
        json={
            "description": "Nova descrição",
            "booking_rules": {
                "booking_min_advance_minutes": 30,
                "auto_confirm_booking": False,
                "cancellation_min_hours": 1,
                "allow_customer_cancel": False,
                "slot_step_minutes": 30,
                "booking_max_advance_days": 30,
            },
        },
    )
    assert patch.status_code == 200, patch.text
    rules = patch.json()["booking_rules"]
    assert (
        rules["auto_confirm_booking"] is False
        and rules["allow_customer_cancel"] is False
        and rules["booking_max_advance_days"] == 30
    )
    assert (
        client.patch("/api/barber/barbershop", headers=headers, json={"timezone": "Mars/Olympus"}).status_code
        == 422
    )

    # Com auto_confirm=false, o agendamento público nasce pendente e o cliente não pode cancelar.
    _, slots = next_available_slot(client, tenant)
    payload = public_payload(tenant, slots[0])
    payload["customer_email"] = "pendente.barbeiro@example.com"
    created = client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=payload)
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "pending"
    blocked = client.post(
        "/api/public/appointments/manage/cancel", json={"token": created.json()["manage_token"]}
    )
    assert blocked.status_code == 409

    status = client.get("/api/barber/notifications/status", headers=headers).json()
    assert status["email_configured"] is False
    assert "whatsapp_configured" not in status and "stripe_configured" not in status
    assert status["mode"] == "not_configured"
    notes = client.get("/api/barber/notifications", headers=headers).json()["items"]
    assert any(n["type"] == "booking_created" and n["status"] == "not_configured" for n in notes)
    assert any(n["type"] == "new_appointment" for n in notes)
    processed = client.post("/api/barber/notifications/process", headers=headers)
    assert processed.status_code == 200 and processed.json()["processed"] == 0
    reminders = client.post("/api/barber/notifications/reminders", headers=headers)
    assert reminders.status_code == 200 and reminders.json()["enqueued"] >= 1


def test_concurrent_public_booking_only_one_wins(client, make_tenant):
    tenant = make_tenant()
    _, slots = next_available_slot(client, tenant)
    payloads = [public_payload(tenant, slots[0], phone=f"1198888{i:04d}") for i in range(4)]

    def attempt(payload):
        return client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=payload).status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        statuses = list(pool.map(attempt, payloads))
    assert statuses.count(201) == 1, statuses
    assert statuses.count(409) == 3, statuses
    listing = client.get(
        "/api/barber/appointments", headers=tenant["headers"], params={"order": "asc"}
    ).json()
    assert listing["total"] == 1
