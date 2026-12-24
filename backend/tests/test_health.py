def test_health_endpoints(client):
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok" and health.json()["project"] == "BarbaFlow"
    ready = client.get("/health/ready")
    assert ready.status_code == 200
    body = ready.json()
    assert body["checks"]["database"] is True
    assert body["integrations"] == {"email": False, "whatsapp": False, "stripe": False, "sentry": False}
    assert health.headers.get("X-Request-ID")


def test_security_headers_and_request_id_propagation(client):
    response = client.get("/health", headers={"X-Request-ID": "trace-abc-123"})
    assert response.headers["X-Request-ID"] == "trace-abc-123"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert "Content-Security-Policy" in response.headers
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"


def test_rate_limit_returns_429_with_retry_after(client, monkeypatch):
    from app.core.config import settings
    from app.main import limiter

    monkeypatch.setattr(settings, "rate_limit_per_minute", 3)
    limiter.reset()
    statuses = [client.get("/api/public/tenants/inexistente").status_code for _ in range(4)]
    assert statuses == [404, 404, 404, 429]
    limited = client.get("/api/public/tenants/inexistente")
    assert limited.headers.get("Retry-After")
    # Rotas de saúde são isentas do rate limit.
    for _ in range(5):
        assert client.get("/health").status_code == 200
    limiter.reset()
