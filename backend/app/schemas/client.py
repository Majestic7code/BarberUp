from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.security import normalize_phone, validate_password_strength
from app.schemas.auth import UserOut
from app.schemas.common import UTCDateTimeIn, UTCDateTimeOut


class ClientRegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str
    password: str
    shop_slug: str | None = Field(default=None, max_length=70)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        normalized = normalize_phone(value)
        if len(normalized) < 10 or len(normalized) > 15:
            raise ValueError("Telefone inválido: informe DDD + número")
        return normalized

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return validate_password_strength(value)

    @field_validator("shop_slug")
    @classmethod
    def normalize_slug(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip().lower()
        return cleaned or None


class ClientBookingIn(BaseModel):
    tenant_slug: str = Field(min_length=2, max_length=80)
    service_id: int
    professional_id: int
    start_at: UTCDateTimeIn
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("tenant_slug")
    @classmethod
    def normalize_slug(cls, value: str) -> str:
        return value.strip().lower()


class ClientRescheduleIn(BaseModel):
    start_at: UTCDateTimeIn


class ClientCancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=200)


class ClientShopOut(BaseModel):
    tenant_id: int
    name: str
    slug: str
    customer_id: int
    logo_url: str | None = None
    city: str | None = None
    state: str | None = None


class ClientMeOut(BaseModel):
    user: UserOut
    shops: list[ClientShopOut] = []


class ClientAppointmentOut(BaseModel):
    id: int
    reference: str
    status: str
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    price_cents: int
    service_id: int
    service_name: str
    service_duration_minutes: int
    professional_id: int
    professional_name: str
    tenant_id: int
    tenant_name: str
    tenant_slug: str
    logo_url: str | None = None
    timezone: str
    customer_name: str
    customer_phone: str
    notes: str | None = None
    cancellation_reason: str | None = None
    can_cancel: bool = False
    can_reschedule: bool = False
    cancellation_min_hours: int = 2
    created_at: UTCDateTimeOut
