import secrets
import warnings
from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), env_file_encoding="utf-8", extra="ignore")

    app_name: str = "BarbaFlow"
    app_version: str = "1.0.0"
    environment: str = "development"
    debug: bool = False
    api_prefix: str = "/api"

    database_url: str = "sqlite:///./data/barbaflow.db"
    auto_create_schema: bool = True

    jwt_secret: str = ""
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    cookie_secure: bool = False
    cookie_samesite: str = "lax"

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    frontend_url: str = "http://localhost:5173"
    public_base_url: str = "http://localhost:5173"
    trust_proxy_headers: bool = False

    rate_limit_per_minute: int = 240
    login_rate_limit_per_minute: int = 12
    login_max_failed: int = 5
    login_lockout_minutes: int = 15
    password_min_length: int = 8

    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_use_tls: bool = True
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None

    whatsapp_token: str | None = None
    whatsapp_phone_number_id: str | None = None
    whatsapp_api_version: str = "v21.0"

    stripe_secret_key: str | None = None
    stripe_webhook_secret: str | None = None

    sentry_dsn: str | None = None
    log_level: str = "INFO"

    @model_validator(mode="after")
    def validate_security(self) -> "Settings":
        env = self.environment.lower()
        if env == "production":
            if (
                len(self.jwt_secret) < 32
                or "dev" in self.jwt_secret.lower()
                or "change" in self.jwt_secret.lower()
            ):
                raise ValueError("JWT_SECRET must be a strong random value (>=32 chars) in production")
            if self.database_url.startswith("sqlite"):
                raise ValueError("SQLite is not allowed for production; configure PostgreSQL DATABASE_URL")
            if "*" in self.cors_origins:
                raise ValueError("Wildcard CORS origins are not allowed in production")
        if not self.jwt_secret:
            self.jwt_secret = secrets.token_urlsafe(48)
            if env != "test":
                warnings.warn("JWT_SECRET is not set; using an ephemeral development secret", stacklevel=2)
        return self

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def stripe_enabled(self) -> bool:
        return bool(self.stripe_secret_key and self.stripe_webhook_secret)

    @property
    def smtp_enabled(self) -> bool:
        return bool(self.smtp_host and self.smtp_from)

    @property
    def whatsapp_enabled(self) -> bool:
        return bool(self.whatsapp_token and self.whatsapp_phone_number_id)


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
