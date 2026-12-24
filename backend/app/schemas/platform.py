from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.security import validate_password_strength
from app.schemas.common import ORMModel, UTCDateTimeIn, UTCDateTimeOut


class PlanIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    slug: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    price_cents: int = Field(default=0, ge=0, le=100_000_000)
    billing_interval: Literal["monthly", "yearly"] = "monthly"
    max_professionals: int = Field(default=3, ge=1, le=1000)
    max_services: int = Field(default=20, ge=1, le=1000)
    max_appointments_per_month: int = Field(default=500, ge=1, le=1_000_000)
    trial_days: int = Field(default=7, ge=0, le=365)
    features: list[str] = Field(default_factory=list, max_length=50)
    is_active: bool = True


class PlanUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    slug: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    price_cents: int | None = Field(default=None, ge=0, le=100_000_000)
    billing_interval: Literal["monthly", "yearly"] | None = None
    max_professionals: int | None = Field(default=None, ge=1, le=1000)
    max_services: int | None = Field(default=None, ge=1, le=1000)
    max_appointments_per_month: int | None = Field(default=None, ge=1, le=1_000_000)
    trial_days: int | None = Field(default=None, ge=0, le=365)
    features: list[str] | None = Field(default=None, max_length=50)
    is_active: bool | None = None


class PlanOut(ORMModel):
    id: int
    name: str
    slug: str
    description: str | None
    price_cents: int
    billing_interval: str
    max_professionals: int
    max_services: int
    max_appointments_per_month: int
    trial_days: int
    features: list[str] = []
    is_active: bool
    created_at: UTCDateTimeOut


class TenantCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=70, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str | None = Field(default=None, max_length=2000)
    logo_url: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=30)
    whatsapp: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=2)
    postal_code: str | None = Field(default=None, max_length=20)
    timezone: str = Field(default="America/Sao_Paulo", max_length=64)
    plan_id: int | None = None
    owner_name: str = Field(min_length=2, max_length=120)
    owner_email: EmailStr
    owner_password: str
    owner_phone: str | None = Field(default=None, max_length=30)

    @field_validator("owner_password")
    @classmethod
    def validate_owner_password(cls, value: str) -> str:
        return validate_password_strength(value)


class TenantUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    slug: str | None = Field(default=None, min_length=2, max_length=70, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str | None = Field(default=None, max_length=2000)
    logo_url: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=30)
    whatsapp: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=2)
    postal_code: str | None = Field(default=None, max_length=20)
    timezone: str | None = Field(default=None, max_length=64)
    status: Literal["active", "suspended", "cancelled"] | None = None


class TenantOut(BaseModel):
    id: int
    name: str
    slug: str
    description: str | None = None
    logo_url: str | None = None
    phone: str | None = None
    whatsapp: str | None = None
    email: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    postal_code: str | None = None
    timezone: str
    status: str
    plan_id: int | None = None
    plan_name: str | None = None
    subscription_status: str | None = None
    professionals_count: int = 0
    customers_count: int = 0
    appointments_count: int = 0
    created_at: UTCDateTimeOut


class SubscriptionOut(BaseModel):
    id: int
    tenant_id: int
    tenant_name: str
    plan_id: int
    plan_name: str
    status: str
    price_cents: int
    billing_interval: str
    started_at: UTCDateTimeOut
    trial_ends_at: UTCDateTimeOut | None = None
    current_period_start: UTCDateTimeOut | None = None
    current_period_end: UTCDateTimeOut | None = None
    cancel_at_period_end: bool
    gateway: str
    gateway_subscription_id: str | None = None


class SubscriptionUpdateIn(BaseModel):
    plan_id: int | None = None
    status: Literal["trialing", "active", "past_due", "cancelled", "suspended"] | None = None
    trial_ends_at: UTCDateTimeIn | None = None
    current_period_start: UTCDateTimeIn | None = None
    current_period_end: UTCDateTimeIn | None = None
    cancel_at_period_end: bool | None = None
    gateway: str | None = Field(default=None, max_length=30)


class SubscriptionPaymentOut(ORMModel):
    id: int
    tenant_id: int
    tenant_name: str = ""
    subscription_id: int | None
    amount_cents: int
    currency: str
    status: str
    gateway: str
    gateway_ref: str | None
    period_start: UTCDateTimeOut | None
    period_end: UTCDateTimeOut | None
    paid_at: UTCDateTimeOut | None
    created_at: UTCDateTimeOut


class ManualSubscriptionPaymentIn(BaseModel):
    tenant_id: int
    subscription_id: int | None = None
    amount_cents: int = Field(ge=0)
    status: Literal["pending", "paid", "failed", "refunded"] = "paid"
    gateway_ref: str | None = Field(default=None, max_length=180)
    period_start: UTCDateTimeIn | None = None
    period_end: UTCDateTimeIn | None = None
    paid_at: UTCDateTimeIn | None = None


class PlatformStatsOut(BaseModel):
    tenants_total: int
    tenants_active: int
    tenants_suspended: int
    users_total: int
    customers_total: int
    appointments_total: int
    subscriptions_active: int
    subscriptions_trialing: int
    subscriptions_past_due: int
    subscriptions_cancelled: int
    mrr_cents: int
    revenue_received_cents: int


class PlatformUserOut(BaseModel):
    id: int
    name: str
    email: str
    phone: str | None = None
    platform_role: str
    is_active: bool
    tenant_count: int = 0
    last_login_at: UTCDateTimeOut | None = None
    created_at: UTCDateTimeOut


class UserStatusIn(BaseModel):
    is_active: bool


class PlatformSettingsOut(BaseModel):
    platform_name: str = "BarbaFlow"
    support_email: str | None = None
    defaults: dict[str, Any] = {}
