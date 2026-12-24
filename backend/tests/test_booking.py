from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.db.models import Customer
from app.db.session import SessionLocal


def next_available_slot(client, tenant, *, offset_days: int = 0):
    """Percorre os próximos dias até encontrar um horário livre real na API pública."""
    tz = tenant["tenant"]["timezone"]
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo(tz)).date()
    found = []
    for delta in range(1, 15):
        day = (today + timedelta(days=delta)).isoformat()
        response = client.get(
            f"/api/public/tenants/{tenant['slug']}/availability",
            params={
                "service_id": tenant["service"]["id"],
                "professional_id": tenant["professional"]["id"],
                "date": day,
            },
        )
        assert response.status_code == 200, response.text
        slots = response.json()["slots"]
        if slots:
            found.append((day, slots))
            if len(found) > offset_days:
                return found[-1]
    raise AssertionError("Nenhum horário disponível encontrado em 15 dias")


def public_payload(tenant, slot, phone="11977776666", name="Cliente Público"):
    return {
        "service_id": tenant["service"]["id"],
        "professional_id": tenant["professional"]["id"],
        "start_at": slot["start_at"],
        "customer_name": name,
        "customer_phone": phone,
        "customer_email": "cliente.publico@example.com",
        "consent_email": True,
    }


def test_public_page_and_availability(client, make_tenant):
    tenant = make_tenant()
    pub = client.get(f"/api/public/tenants/{tenant['slug']}")
    assert pub.status_code == 200
    body = pub.json()
    assert body["slug"] == tenant["slug"]
    assert len(body["services"]) == 1
    assert body["professionals"][0]["service_ids"] == [tenant["service"]["id"]]
    assert "phone" not in body["professionals"][0]
    assert len(body["business_hours"]) == 7
    day, slots = next_available_slot(client, tenant)
    assert all(s["label"] for s in slots)
    assert slots == sorted(slots, key=lambda s: s["start_at"])
    assert client.get("/api/public/tenants/nao-existe").status_code == 404


def test_public_booking_creates_customer_appointment_and_notifications(client, make_tenant):
    tenant = make_tenant()
    day, slots = next_available_slot(client, tenant)
    slot = slots[0]
    created = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments", json=public_payload(tenant, slot)
    )
    assert created.status_code == 201, created.text
    data = created.json()
    assert data["status"] == "confirmed"
    assert data["reference"]
    assert data["manage_token"]
    assert data["start_at"].startswith(day)
    assert data["price_cents"] == 5000
    # Conflito no mesmo horário é rejeitado.
    conflict = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments",
        json=public_payload(tenant, slot, phone="11966665555"),
    )
    assert conflict.status_code == 409
    # O horário some da disponibilidade.
    after = client.get(
        f"/api/public/tenants/{tenant['slug']}/availability",
        params={
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "date": day,
        },
    ).json()["slots"]
    assert slot["start_at"] not in [s["start_at"] for s in after]
    # Notificações de e-mail foram enfileiradas como not_configured (sem SMTP).
    notes = client.get("/api/barber/notifications", headers=tenant["headers"])
    assert notes.status_code == 200
    items = notes.json()["items"]
    assert any(n["type"] == "booking_confirmed" and n["status"] == "not_configured" for n in items)
    # Alerta in-app para a equipe é criado independentemente do SMTP.
    assert any(n["type"] == "new_appointment" and n["channel"] == "in_app" for n in items)
    # Cliente criado com consentimento de e-mail e telefone normalizado.
    with SessionLocal() as db:
        customer = db.scalars(
            select(Customer).where(Customer.tenant_id == tenant["tenant_id"], Customer.phone == "11977776666")
        ).first()
        assert customer is not None and customer.consent_email is True


def test_public_booking_validation_rules(client, make_tenant):
    tenant = make_tenant()
    day, slots = next_available_slot(client, tenant)
    bad_phone = public_payload(tenant, slots[0], phone="123")
    assert (
        client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=bad_phone).status_code == 422
    )
    # Fora do expediente (domingo) é rejeitado.
    bad_payload = public_payload(tenant, slots[0])
    from app.core.timeutils import local_to_utc_naive, utc_naive_to_local, utcnow

    tz = tenant["tenant"]["timezone"]
    d = utc_naive_to_local(utcnow(), tz).date() + timedelta(days=1)
    while d.weekday() != 6:
        d += timedelta(days=1)
    sunday = local_to_utc_naive(d, datetime.strptime("10:00", "%H:%M").time(), tz)
    bad_payload["start_at"] = sunday.isoformat() + "Z"
    response = client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=bad_payload)
    assert response.status_code == 422
    # Serviço de outra barbearia não é aceito.
    other = make_tenant()
    cross = public_payload(tenant, slots[0])
    cross["service_id"] = other["service"]["id"]
    assert client.post(f"/api/public/tenants/{tenant['slug']}/appointments", json=cross).status_code == 404


def test_manage_lookup_update_and_cancel(client, make_tenant):
    tenant = make_tenant()
    _, slots = next_available_slot(client, tenant)
    created = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments", json=public_payload(tenant, slots[0])
    ).json()
    token = created["manage_token"]
    reference = created["reference"]

    assert client.get("/api/public/appointments/manage", params={"token": "x" * 40}).status_code == 404
    managed = client.get("/api/public/appointments/manage", params={"token": token})
    assert managed.status_code == 200
    assert managed.json()["reference"] == reference
    assert managed.json()["can_cancel"] is True

    updated = client.patch(
        "/api/public/appointments/manage",
        json={"token": token, "name": "Nome Atualizado", "consent_marketing": True},
    )
    assert updated.status_code == 200
    assert updated.json()["customer_name"] == "Nome Atualizado"

    wrong_lookup = client.post(
        "/api/public/appointments/lookup", json={"reference": reference, "phone": "11900000000"}
    )
    assert wrong_lookup.status_code == 404
    lookup = client.post(
        "/api/public/appointments/lookup", json={"reference": reference, "phone": "(11) 97777-6666"}
    )
    assert lookup.status_code == 200
    assert len(lookup.json()) == 1
    # A consulta por código + telefone emite um novo token de gerenciamento (token antigo deixa de valer).
    fresh_token = lookup.json()[0]["manage_token"]
    assert fresh_token and fresh_token != token
    assert client.get("/api/public/appointments/manage", params={"token": token}).status_code == 404
    assert client.get("/api/public/appointments/manage", params={"token": fresh_token}).status_code == 200

    cancelled = client.post(
        "/api/public/appointments/manage/cancel", json={"token": fresh_token, "reason": "Imprevisto"}
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    again = client.post("/api/public/appointments/manage/cancel", json={"token": fresh_token})
    assert again.status_code == 409
    # Histórico auditável do cancelamento.
    detail = client.get("/api/barber/appointments", headers=tenant["headers"]).json()["items"][0]
    history = client.get(f"/api/barber/appointments/{detail['id']}/history", headers=tenant["headers"]).json()
    assert any(h["to_status"] == "cancelled" for h in history)


def test_panel_manual_booking_lifecycle_and_overlap(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    _, slots = next_available_slot(client, tenant)
    payload = {
        "customer_name": "Cliente Painel",
        "customer_phone": "11955554444",
        "service_id": tenant["service"]["id"],
        "professional_id": tenant["professional"]["id"],
        "start_at": slots[0]["start_at"],
        "status": "pending",
    }
    created = client.post("/api/barber/appointments", headers=headers, json=payload)
    assert created.status_code == 201, created.text
    appt = created.json()
    assert appt["status"] == "pending" and appt["source"] == "panel"
    # Conflito pelo painel também é bloqueado.
    assert client.post("/api/barber/appointments", headers=headers, json=payload).status_code == 409
    # Transições válidas: pending -> confirmed -> in_progress -> completed.
    for status in ("confirmed", "in_progress", "completed"):
        response = client.patch(
            f"/api/barber/appointments/{appt['id']}/status", headers=headers, json={"status": status}
        )
        assert response.status_code == 200, response.text
        assert response.json()["status"] == status
    # Estado terminal não permite nova transição.
    assert (
        client.patch(
            f"/api/barber/appointments/{appt['id']}/status", headers=headers, json={"status": "cancelled"}
        ).status_code
        == 409
    )
    # Não é possível editar agendamento concluído.
    assert (
        client.patch(
            f"/api/barber/appointments/{appt['id']}", headers=headers, json={"notes": "x"}
        ).status_code
        == 409
    )
    history = client.get(f"/api/barber/appointments/{appt['id']}/history", headers=headers).json()
    assert [h["to_status"] for h in history] == ["pending", "confirmed", "in_progress", "completed"]


def test_schedule_blocks_block_booking_and_conflict(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    day, slots = next_available_slot(client, tenant, offset_days=1)

    first = slots[0]
    start_dt = datetime.fromisoformat(first["start_at"].replace("Z", "+00:00"))
    end_dt = start_dt + timedelta(minutes=30)
    block = client.post(
        "/api/barber/schedule-blocks",
        headers=headers,
        json={
            "professional_id": tenant["professional"]["id"],
            "start_at": start_dt.isoformat(),
            "end_at": end_dt.isoformat(),
            "reason": "Almoço",
        },
    )
    assert block.status_code == 201, block.text
    after = client.get(
        f"/api/public/tenants/{tenant['slug']}/availability",
        params={
            "service_id": tenant["service"]["id"],
            "professional_id": tenant["professional"]["id"],
            "date": day,
        },
    ).json()["slots"]
    assert first["start_at"] not in [s["start_at"] for s in after]
    # Bloqueio sobre agendamento existente é rejeitado.
    second = after[0]
    booked = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments", json=public_payload(tenant, second)
    )
    assert booked.status_code == 201
    s2 = datetime.fromisoformat(second["start_at"].replace("Z", "+00:00"))
    conflict = client.post(
        "/api/barber/schedule-blocks",
        headers=headers,
        json={
            "professional_id": tenant["professional"]["id"],
            "start_at": s2.isoformat(),
            "end_at": (s2 + timedelta(minutes=30)).isoformat(),
        },
    )
    assert conflict.status_code == 409
    assert (
        client.delete(f"/api/barber/schedule-blocks/{block.json()['id']}", headers=headers).status_code == 200
    )


def test_booking_rule_cancellation_window(client, make_tenant):
    tenant = make_tenant()
    headers = tenant["headers"]
    # Exige 48h de antecedência para cancelamento pelo cliente.
    rule = client.patch(
        "/api/barber/barbershop", headers=headers, json={"booking_rules": {"cancellation_min_hours": 48}}
    )
    assert rule.status_code == 200, rule.text
    assert rule.json()["booking_rules"]["cancellation_min_hours"] == 48
    _, slots = next_available_slot(client, tenant)
    created = client.post(
        f"/api/public/tenants/{tenant['slug']}/appointments", json=public_payload(tenant, slots[0])
    ).json()
    # Primeiro dia útil disponível está dentro de 48h? Se estiver, o cancelamento é bloqueado.
    appt_time = datetime.fromisoformat(created["start_at"].replace("Z", "+00:00"))
    response = client.post("/api/public/appointments/manage/cancel", json={"token": created["manage_token"]})
    if appt_time - datetime.now(UTC) < timedelta(hours=48):
        assert response.status_code == 409
    else:
        assert response.status_code == 200
