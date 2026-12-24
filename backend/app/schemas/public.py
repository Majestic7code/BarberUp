from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.core.security import normalize_phone
from app.schemas.barber import BookingRules
from app.schemas.common import ORMModel, UTCDateTimeIn, UTCDateTimeOut


class PublicBusinessHourOut(BaseModel):
    weekday: int
    is_open: bool
    open_time: str | None = None
    close_time: str | None = None


class PublicServiceOut(ORMModel):
    id: int
    name: str
    description: str | None
    category: str | None
    price_cents: int
    duration_minutes: int


class PublicProfessionalOut(BaseModel):
    id: int
    name: str
    bio: str | None
    avatar_url: str | None
    service_ids: list[int] = []


class PublicTenantSummaryOut(BaseModel):
    name: str
    slug: str
    description: str | None = None
    logo_url: str | None = None
    city: str | None = None
    state: str | None = None


class PublicTenantOut(BaseModel):
    name: str
    slug: str
    description: str | None
    logo_url: str | None
    phone: str | None
    email: str | None
    address: str | None
    city: str | None
    state: str | None
    timezone: str
    booking_rules: BookingRules
    business_hours: list[PublicBusinessHourOut]
    services: list[PublicServiceOut]
    professionals: list[PublicProfessionalOut]


class AvailabilitySlotOut(BaseModel):
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    label: str


class AvailabilityOut(BaseModel):
    date: str
    timezone: str
    service_id: int
    professional_id: int
    slots: list[AvailabilitySlotOut]


class PublicAppointmentCreateIn(BaseModel):
    service_id: int
    professional_id: int
    start_at: UTCDateTimeIn
    customer_name: str = Field(min_length=2, max_length=120)
    customer_phone: str
    customer_email: EmailStr | None = None
    notes: str | None = Field(default=None, max_length=1000)
    consent_marketing: bool = False
    consent_email: bool = True

    @field_validator("customer_phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        normalized = normalize_phone(value)
        if len(normalized) < 10 or len(normalized) > 15:
            raise ValueError("Telefone inválido: informe DDD + número")
        return normalized


class PublicAppointmentCreatedOut(BaseModel):
    id: int
    reference: str
    status: str
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    price_cents: int
    service_name: str
    professional_name: str
    customer_name: str
    customer_phone: str
    tenant_name: str
    tenant_slug: str
    timezone: str
    manage_token: str
    manage_url: str


class PublicAppointmentOut(BaseModel):
    id: int
    reference: str
    status: str
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    price_cents: int
    service_name: str
    service_duration_minutes: int
    professional_name: str
    customer_name: str
    customer_phone: str
    tenant_name: str
    tenant_slug: str
    logo_url: str | None
    timezone: str
    can_cancel: bool
    cancellation_min_hours: int
    notes: str | None = None
    manage_token: str | None = None


class ManageLookupIn(BaseModel):
    phone: str
    reference: str = Field(min_length=4, max_length=16)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        normalized = normalize_phone(value)
        if len(normalized) < 10:
            raise ValueError("Telefone inválido")
        return normalized


class ManageUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    consent_marketing: bool | None = None
    consent_email: bool | None = None

    @model_validator(mode="after")
    def at_least_one(self):
        if all(v is None for v in (self.name, self.email, self.consent_marketing, self.consent_email)):
            raise ValueError("Informe ao menos um campo para atualizar")
        return self


class ManageCancelIn(BaseModel):
    token: str = Field(min_length=16, max_length=200)
    reason: str | None = Field(default=None, max_length=200)


class ManageUpdateTokenIn(ManageUpdateIn):
    token: str = Field(min_length=16, max_length=200)
