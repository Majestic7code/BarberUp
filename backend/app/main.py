import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.deps import client_ip
from app.api.routes import (
    appointments,
    auth,
    barber,
    barber_catalog,
    barber_notifications,
    client,
    finance,
    health,
    platform,
    public,
)
from app.core.config import settings
from app.core.logging import configure_logging
from app.core.rate_limit import SlidingWindowLimiter
from app.db.session import ensure_integrity_guards, init_db

logger = logging.getLogger("barbaflow.app")
request_logger = logging.getLogger("barbaflow.request")
limiter = SlidingWindowLimiter()

FRONTEND_DIST = Path(
    os.getenv("FRONTEND_DIST") or (Path(__file__).resolve().parents[2] / "frontend" / "dist")
).resolve()


def _init_sentry() -> None:
    if not settings.sentry_dsn:
        return
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration

        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.environment,
            release=f"barbaflow@{settings.app_version}",
            traces_sample_rate=0.1 if settings.is_production else 0.0,
            send_default_pii=False,
            integrations=[FastApiIntegration()],
        )
    except Exception as exc:  # never block startup because monitoring is misconfigured
        logger.warning("Sentry não inicializado: %s", exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging()
    _init_sentry()
    if settings.auto_create_schema:
        init_db()
    else:
        try:
            ensure_integrity_guards()
        except Exception as exc:
            logger.warning("Não foi possível aplicar proteções adicionais de integridade no startup: %s", exc)
    logger.info(
        "BarbaFlow iniciado",
        extra={"event": "startup", "environment": settings.environment, "version": settings.app_version},
    )
    yield
    logger.info("BarbaFlow finalizado", extra={"event": "shutdown"})


def _rate_limit_rule(method: str, path: str) -> tuple[int, str] | None:
    if path.startswith("/health") or path.startswith("/api/health"):
        return None
    if method == "POST" and path in {
        f"{settings.api_prefix}/auth/login",
        f"{settings.api_prefix}/auth/forgot-password",
        f"{settings.api_prefix}/auth/reset-password",
        f"{settings.api_prefix}/client/register",
        f"{settings.api_prefix}/client/login",
    }:
        return settings.login_rate_limit_per_minute, "auth"
    if method == "POST" and (
        path.endswith("/appointments")
        and ("/public/tenants/" in path or path.startswith(f"{settings.api_prefix}/client/"))
        or path.endswith("/public/appointments/lookup")
    ):
        return 30, "public-booking"
    return settings.rate_limit_per_minute, "general"


def create_app() -> FastAPI:
    app = FastAPI(
        title="BarbaFlow API",
        description="Plataforma SaaS multi-tenant para gestão de barbearias.",
        version=settings.app_version,
        lifespan=lifespan,
        docs_url="/docs" if not settings.is_production else None,
        redoc_url=None,
        openapi_url="/openapi.json" if not settings.is_production else None,
    )

    def _apply_security_headers(response: Response, *, https: bool = False) -> None:
        response.headers["X-Request-ID"] = response.headers.get("X-Request-ID", "")
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' data: https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        )
        if settings.is_production and https:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

    @app.middleware("http")
    async def observability_and_security(request: Request, call_next):
        started = time.perf_counter()
        request_id = (request.headers.get("x-request-id") or uuid.uuid4().hex)[:64]
        request.state.request_id = request_id
        path = request.url.path
        ip = client_ip(request)
        is_https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
        rule = _rate_limit_rule(request.method, path)
        if rule:
            limit, bucket = rule
            allowed, retry_after = limiter.allow(f"{bucket}:{ip}", limit, 60)
            if not allowed:
                response = JSONResponse(
                    status_code=429,
                    content={"detail": "Muitas requisições. Aguarde um instante e tente novamente."},
                    headers={"Retry-After": str(retry_after), "X-Request-ID": request_id},
                )
                _apply_security_headers(response, https=is_https)
                return response
        try:
            response = await call_next(request)
        except Exception:
            logger.exception(
                "Erro não tratado",
                extra={"request_id": request_id, "method": request.method, "path": path, "ip": ip},
            )
            response = JSONResponse(
                status_code=500, content={"detail": "Erro interno do servidor", "request_id": request_id}
            )
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        response.headers["X-Request-ID"] = request_id
        _apply_security_headers(response, https=is_https)
        request_logger.info(
            "request",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": path,
                "status": response.status_code,
                "duration_ms": duration_ms,
                "ip": ip,
            },
        )
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Tenant-Id", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
        max_age=600,
    )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail, "request_id": getattr(request.state, "request_id", None)},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        # Não devolve o valor enviado (input): evita ecoar senhas/tokens em respostas 422.
        detail = [
            {
                "loc": list(error.get("loc", ())),
                "msg": error.get("msg", "Dados inválidos"),
                "type": error.get("type", "value_error"),
            }
            for error in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content={"detail": detail, "request_id": getattr(request.state, "request_id", None)},
        )

    prefix = settings.api_prefix
    for router in (
        auth.router,
        client.router,
        platform.router,
        barber_catalog.router,
        barber.router,
        appointments.router,
        finance.router,
        barber_notifications.router,
        public.router,
    ):
        app.include_router(router, prefix=prefix)
    app.include_router(health.router)
    app.add_api_route(f"{prefix}/health", health.health, methods=["GET"], include_in_schema=False)
    app.add_api_route(f"{prefix}/health/ready", health.readiness, methods=["GET"], include_in_schema=False)

    if FRONTEND_DIST.exists() and (FRONTEND_DIST / "index.html").exists():
        assets_dir = FRONTEND_DIST / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(full_path: str):
            root = FRONTEND_DIST.resolve()
            candidate = (root / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(root):
                return FileResponse(candidate)
            if full_path.startswith(("api/", "health")):
                return JSONResponse(status_code=404, content={"detail": "Recurso não encontrado"})
            return FileResponse(FRONTEND_DIST / "index.html")
    else:

        @app.get("/", include_in_schema=False)
        async def root():
            return {"name": "BarbaFlow API", "version": settings.app_version, "docs": "/docs"}

    return app


app = create_app()
