from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.core.security import validate_password_strength
from app.schemas.common import UTCDateTimeOut, forbid_null_fields


class TenantCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=70, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str | None = Field(default=None, max_length=2000)
    logo_url: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=2)
    postal_code: str | None = Field(default=None, max_length=20)
    timezone: str = Field(default="America/Sao_Paulo", max_length=64)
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
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=2)
    postal_code: str | None = Field(default=None, max_length=20)
    timezone: str | None = Field(default=None, max_length=64)
    status: Literal["active", "suspended", "cancelled"] | None = None

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("name", "slug", "timezone", "status"))
        return self


class TenantOut(BaseModel):
    id: int
    name: str
    slug: str
    description: str | None = None
    logo_url: str | None = None
    phone: str | None = None
    email: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    postal_code: str | None = None
    timezone: str
    status: str
    professionals_count: int = 0
    customers_count: int = 0
    appointments_count: int = 0
    created_at: UTCDateTimeOut


class PlatformStatsOut(BaseModel):
    tenants_total: int
    tenants_active: int
    tenants_suspended: int
    users_total: int
    customers_total: int
    appointments_total: int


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
