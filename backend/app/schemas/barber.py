import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.core.security import normalize_phone
from app.schemas.common import ORMModel, UTCDateTimeIn, UTCDateTimeOut, forbid_null_fields

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _phone(value: str) -> str:
    normalized = normalize_phone(value)
    if len(normalized) < 10 or len(normalized) > 15:
        raise ValueError("Telefone inválido: informe DDD + número")
    return normalized


class ServiceIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    category: str | None = Field(default=None, max_length=60)
    price_cents: int = Field(default=0, ge=0, le=10_000_000)
    duration_minutes: int = Field(default=30, ge=5, le=600)
    is_active: bool = True
    sort_order: int = Field(default=0, ge=0, le=100000)
    professional_ids: list[int] | None = None


class ServiceUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    category: str | None = Field(default=None, max_length=60)
    price_cents: int | None = Field(default=None, ge=0, le=10_000_000)
    duration_minutes: int | None = Field(default=None, ge=5, le=600)
    is_active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100000)
    professional_ids: list[int] | None = None

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(
            self, ("name", "price_cents", "duration_minutes", "is_active", "sort_order")
        )
        return self


class ServiceOut(ORMModel):
    id: int
    name: str
    description: str | None
    category: str | None
    price_cents: int
    duration_minutes: int
    is_active: bool
    sort_order: int
    professional_ids: list[int] = []


class ProfessionalIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)
    avatar_url: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    is_active: bool = True
    sort_order: int = Field(default=0, ge=0, le=100000)
    service_ids: list[int] = []


class ProfessionalUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)
    avatar_url: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=30)
    email: EmailStr | None = None
    is_active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100000)
    service_ids: list[int] | None = None

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("name", "is_active", "sort_order"))
        return self


class ProfessionalOut(ORMModel):
    id: int
    name: str
    bio: str | None
    avatar_url: str | None
    phone: str | None
    email: str | None
    is_active: bool
    sort_order: int
    service_ids: list[int] = []


class BusinessHourDayIn(BaseModel):
    weekday: int = Field(ge=0, le=6)
    is_open: bool = True
    open_time: str = "09:00"
    close_time: str = "19:00"
    break_start: str | None = None
    break_end: str | None = None

    @field_validator("open_time", "close_time")
    @classmethod
    def validate_time(cls, value: str) -> str:
        if not TIME_RE.match(value):
            raise ValueError("Horário deve estar no formato HH:MM")
        return value

    @field_validator("break_start", "break_end")
    @classmethod
    def validate_optional_time(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        if not TIME_RE.match(value):
            raise ValueError("Horário deve estar no formato HH:MM")
        return value

    @model_validator(mode="after")
    def validate_range(self):
        if self.is_open:
            if self.open_time >= self.close_time:
                raise ValueError("Horário de abertura deve ser anterior ao fechamento")
            if bool(self.break_start) != bool(self.break_end):
                raise ValueError("Informe início e fim do intervalo")
            if self.break_start and self.break_end:
                if self.break_start >= self.break_end:
                    raise ValueError("Início do intervalo deve ser anterior ao fim")
                if self.break_start < self.open_time or self.break_end > self.close_time:
                    raise ValueError("Intervalo deve estar dentro do horário de funcionamento")
        return self


class BusinessHoursUpdateIn(BaseModel):
    days: list[BusinessHourDayIn] = Field(min_length=7, max_length=7)

    @model_validator(mode="after")
    def all_weekdays(self):
        if sorted(d.weekday for d in self.days) != list(range(7)):
            raise ValueError("Envie exatamente um registro para cada dia da semana (0 a 6)")
        return self


class BusinessHourOut(BaseModel):
    weekday: int
    is_open: bool
    open_time: str
    close_time: str
    break_start: str | None = None
    break_end: str | None = None


class ProfessionalScheduleDayIn(BaseModel):
    weekday: int = Field(ge=0, le=6)
    is_available: bool = True
    start_time: str = "09:00"
    end_time: str = "19:00"
    break_start: str | None = None
    break_end: str | None = None

    @field_validator("start_time", "end_time")
    @classmethod
    def validate_time(cls, value: str) -> str:
        if not TIME_RE.match(value):
            raise ValueError("Horário deve estar no formato HH:MM")
        return value

    @field_validator("break_start", "break_end")
    @classmethod
    def validate_optional_time(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        if not TIME_RE.match(value):
            raise ValueError("Horário deve estar no formato HH:MM")
        return value

    @model_validator(mode="after")
    def validate_range(self):
        if self.is_available:
            if self.start_time >= self.end_time:
                raise ValueError("Início deve ser anterior ao fim")
            if self.break_start and self.break_end:
                if self.break_start >= self.break_end:
                    raise ValueError("Início do intervalo deve ser anterior ao fim")
                if self.break_start < self.start_time or self.break_end > self.end_time:
                    raise ValueError("Intervalo deve estar dentro do expediente")
            if bool(self.break_start) != bool(self.break_end):
                raise ValueError("Informe início e fim do intervalo")
        return self


class ProfessionalScheduleUpdateIn(BaseModel):
    days: list[ProfessionalScheduleDayIn] = Field(min_length=7, max_length=7)

    @model_validator(mode="after")
    def all_weekdays(self):
        if sorted(d.weekday for d in self.days) != list(range(7)):
            raise ValueError("Envie exatamente um registro para cada dia da semana (0 a 6)")
        return self


class ProfessionalScheduleOut(BaseModel):
    professional_id: int
    weekday: int
    is_available: bool
    start_time: str
    end_time: str
    break_start: str | None = None
    break_end: str | None = None


class ScheduleBlockIn(BaseModel):
    professional_id: int | None = None
    start_at: UTCDateTimeIn
    end_at: UTCDateTimeIn
    reason: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_range(self):
        if self.end_at <= self.start_at:
            raise ValueError("O fim do bloqueio deve ser posterior ao início")
        return self


class ScheduleBlockOut(ORMModel):
    id: int
    professional_id: int | None
    professional_name: str | None = None
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    reason: str | None


class CustomerBase(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr | None = None
    phone: str
    notes: str | None = Field(default=None, max_length=2000)
    consent_marketing: bool = False
    consent_email: bool = True

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        return _phone(value)


class CustomerCreateIn(CustomerBase):
    pass


class CustomerUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    phone: str | None = None
    notes: str | None = Field(default=None, max_length=2000)
    consent_marketing: bool | None = None
    consent_email: bool | None = None

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _phone(value)

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("name", "phone", "consent_marketing", "consent_email"))
        return self


class CustomerOut(ORMModel):
    id: int
    user_id: int | None = None
    name: str
    email: str | None
    phone: str
    notes: str | None
    consent_marketing: bool
    consent_email: bool = True
    anonymized_at: UTCDateTimeOut | None = None
    created_at: UTCDateTimeOut
    updated_at: UTCDateTimeOut
    appointments_count: int = 0
    completed_count: int = 0
    last_visit_at: UTCDateTimeOut | None = None
    total_spent_cents: int = 0


class NamedRef(BaseModel):
    id: int
    name: str


class AppointmentCustomerOut(NamedRef):
    phone: str
    email: str | None = None


class AppointmentServiceOut(NamedRef):
    duration_minutes: int
    price_cents: int
    category: str | None = None


class AppointmentOut(BaseModel):
    id: int
    reference: str
    customer: AppointmentCustomerOut
    professional: NamedRef
    service: AppointmentServiceOut
    start_at: UTCDateTimeOut
    end_at: UTCDateTimeOut
    price_cents: int
    status: str
    source: str
    notes: str | None = None
    cancellation_reason: str | None = None
    cancelled_at: UTCDateTimeOut | None = None
    completed_at: UTCDateTimeOut | None = None
    created_at: UTCDateTimeOut
    updated_at: UTCDateTimeOut
    paid_cents: int = 0


class AppointmentCreateIn(BaseModel):
    customer_id: int | None = None
    customer_name: str | None = Field(default=None, min_length=2, max_length=120)
    customer_phone: str | None = None
    customer_email: EmailStr | None = None
    customer_consent_marketing: bool = False
    customer_consent_email: bool = True
    service_id: int
    professional_id: int
    start_at: UTCDateTimeIn
    notes: str | None = Field(default=None, max_length=1000)
    status: Literal["pending", "confirmed"] = "confirmed"

    @model_validator(mode="after")
    def customer_present(self):
        if self.customer_id is None:
            if not self.customer_name or not self.customer_phone:
                raise ValueError("Informe o cliente existente ou nome e telefone do novo cliente")
            _phone(self.customer_phone)
        return self


class AppointmentUpdateIn(BaseModel):
    professional_id: int | None = None
    service_id: int | None = None
    start_at: UTCDateTimeIn | None = None
    notes: str | None = Field(default=None, max_length=1000)


class AppointmentStatusIn(BaseModel):
    status: Literal["pending", "confirmed", "in_progress", "completed", "cancelled", "no_show"]
    reason: str | None = Field(default=None, max_length=255)
    note: str | None = Field(default=None, max_length=255)


class AppointmentHistoryOut(BaseModel):
    id: int
    from_status: str | None
    to_status: str
    changed_by_name: str | None = None
    note: str | None = None
    created_at: UTCDateTimeOut


class AppointmentListOut(BaseModel):
    items: list[AppointmentOut]
    total: int
    page: int
    page_size: int


class PeriodSummary(BaseModel):
    date_from: str
    date_to: str
    total_appointments: int
    completed: int
    cancelled: int
    no_show: int
    pending: int
    confirmed: int
    cancellation_rate: float
    expected_revenue_cents: int
    received_cents: int
    unique_customers_served: int


class TodaySummary(BaseModel):
    date: str
    total: int
    pending: int
    confirmed: int
    in_progress: int
    completed: int
    cancelled: int
    no_show: int
    expected_revenue_cents: int
    received_cents: int


class DashboardOut(BaseModel):
    today: TodaySummary
    today_appointments: list[AppointmentOut]
    next_appointment: AppointmentOut | None = None
    upcoming: list[AppointmentOut]
    period: PeriodSummary
    month_revenue_cents: int


class PaymentIn(BaseModel):
    appointment_id: int | None = None
    customer_id: int | None = None
    amount_cents: int = Field(gt=0, le=100_000_000)
    method: Literal["cash", "pix", "debit", "credit", "other"] = "pix"
    status: Literal["pending", "paid", "refunded", "cancelled"] = "paid"
    paid_at: UTCDateTimeIn | None = None
    notes: str | None = Field(default=None, max_length=255)


class PaymentUpdateIn(BaseModel):
    status: Literal["pending", "paid", "refunded", "cancelled"] | None = None
    method: Literal["cash", "pix", "debit", "credit", "other"] | None = None
    amount_cents: int | None = Field(default=None, gt=0, le=100_000_000)
    paid_at: UTCDateTimeIn | None = None
    notes: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("status", "method", "amount_cents"))
        return self


class PaymentOut(ORMModel):
    id: int
    appointment_id: int | None
    appointment_reference: str | None = None
    customer_id: int | None
    customer_name: str | None = None
    amount_cents: int
    method: str
    status: str
    paid_at: UTCDateTimeOut | None
    notes: str | None
    created_at: UTCDateTimeOut


class ExpenseIn(BaseModel):
    description: str = Field(min_length=2, max_length=200)
    category: str = Field(default="geral", min_length=2, max_length=60)
    amount_cents: int = Field(gt=0, le=100_000_000)
    incurred_on: date
    notes: str | None = Field(default=None, max_length=255)


class ExpenseUpdateIn(BaseModel):
    description: str | None = Field(default=None, min_length=2, max_length=200)
    category: str | None = Field(default=None, min_length=2, max_length=60)
    amount_cents: int | None = Field(default=None, gt=0, le=100_000_000)
    incurred_on: date | None = None
    notes: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("description", "category", "amount_cents", "incurred_on"))
        return self


class ExpenseOut(ORMModel):
    id: int
    description: str
    category: str
    amount_cents: int
    incurred_on: date
    notes: str | None
    created_at: UTCDateTimeOut


class FinanceSummaryOut(BaseModel):
    date_from: str
    date_to: str
    received_cents: int
    pending_cents: int
    expenses_cents: int
    estimated_profit_cents: int
    completed_services_count: int
    completed_services_value_cents: int
    average_ticket_cents: int
    cancellation_rate: float
    by_method: dict[str, int]
    by_day: list[dict]


class NotificationOut(ORMModel):
    id: int
    tenant_id: int | None = None
    tenant_name: str | None = None
    user_id: int | None = None
    appointment_id: int | None = None
    type: str
    channel: str
    recipient: str
    subject: str | None
    body: str
    status: str
    provider: str | None
    attempts: int
    last_error: str | None
    created_at: UTCDateTimeOut
    sent_at: UTCDateTimeOut | None
    read_at: UTCDateTimeOut | None = None


class ProviderStatusOut(BaseModel):
    email_configured: bool
    mode: str
    pending_count: int = 0
    not_configured_count: int = 0
    sent_count: int = 0
    failed_count: int = 0
    in_app_count: int = 0


class AuditLogOut(ORMModel):
    id: int
    tenant_id: int | None
    actor_email: str | None
    action: str
    entity_type: str | None
    entity_id: str | None
    meta: dict
    ip_address: str | None
    created_at: UTCDateTimeOut


class BookingRules(BaseModel):
    booking_min_advance_minutes: int = Field(default=60, ge=0, le=10080)
    booking_max_advance_days: int = Field(default=60, ge=1, le=365)
    cancellation_min_hours: int = Field(default=2, ge=0, le=720)
    allow_customer_cancel: bool = True
    slot_step_minutes: int = Field(default=30, ge=5, le=120)
    auto_confirm_booking: bool = True


class BarbershopOut(BaseModel):
    id: int
    name: str
    slug: str
    description: str | None
    logo_url: str | None
    phone: str | None
    email: str | None
    address: str | None
    city: str | None
    state: str | None
    postal_code: str | None
    timezone: str
    status: str
    booking_rules: BookingRules


class BarbershopUpdateIn(BaseModel):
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
    booking_rules: BookingRules | None = None

    @model_validator(mode="after")
    def reject_non_nullable_nulls(self):
        forbid_null_fields(self, ("name", "slug", "timezone"))
        return self
