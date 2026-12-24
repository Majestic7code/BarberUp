from datetime import date, time

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
)

from app.core.timeutils import utcnow
from app.db.base import Base


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False)
    email = Column(String(180), nullable=False, unique=True, index=True)
    password_hash = Column(String(255), nullable=False)
    phone = Column(String(30))
    platform_role = Column(String(20), nullable=False, default="user", index=True)
    is_active = Column(Boolean, nullable=False, default=True)
    last_login_at = Column(DateTime)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime)
    user_agent = Column(String(255))
    ip_address = Column(String(64))
    created_at = Column(DateTime, nullable=False, default=utcnow)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime)
    created_at = Column(DateTime, nullable=False, default=utcnow)


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id = Column(Integer, primary_key=True)
    email = Column(String(180), nullable=False, index=True)
    ip_address = Column(String(64))
    success = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, default=utcnow, index=True)


class Tenant(Base):
    __tablename__ = "tenants"
    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False)
    slug = Column(String(80), nullable=False, unique=True, index=True)
    description = Column(Text)
    logo_url = Column(String(500))
    phone = Column(String(30))
    whatsapp = Column(String(30))
    email = Column(String(180))
    address = Column(String(255))
    city = Column(String(100))
    state = Column(String(2))
    postal_code = Column(String(20))
    timezone = Column(String(64), nullable=False, default="America/Sao_Paulo")
    status = Column(String(20), nullable=False, default="active", index=True)
    settings = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)
    deleted_at = Column(DateTime)


class TenantMember(Base):
    __tablename__ = "tenant_members"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", name="uq_tenant_member"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(20), nullable=False, default="owner")
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)


class Plan(Base):
    __tablename__ = "plans"
    id = Column(Integer, primary_key=True)
    name = Column(String(80), nullable=False)
    slug = Column(String(80), nullable=False, unique=True, index=True)
    description = Column(Text)
    price_cents = Column(Integer, nullable=False, default=0)
    billing_interval = Column(String(20), nullable=False, default="monthly")
    max_professionals = Column(Integer, nullable=False, default=3)
    max_services = Column(Integer, nullable=False, default=20)
    max_appointments_per_month = Column(Integer, nullable=False, default=500)
    trial_days = Column(Integer, nullable=False, default=7)
    features = Column(JSON, nullable=False, default=list)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Subscription(Base):
    __tablename__ = "subscriptions"
    __table_args__ = (Index("ix_subscriptions_tenant_status", "tenant_id", "status"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_id = Column(Integer, ForeignKey("plans.id", ondelete="RESTRICT"), nullable=False)
    status = Column(String(20), nullable=False, default="trialing")
    started_at = Column(DateTime, nullable=False, default=utcnow)
    trial_ends_at = Column(DateTime)
    current_period_start = Column(DateTime)
    current_period_end = Column(DateTime)
    cancel_at_period_end = Column(Boolean, nullable=False, default=False)
    cancelled_at = Column(DateTime)
    gateway = Column(String(30), nullable=False, default="manual")
    gateway_customer_id = Column(String(120))
    gateway_subscription_id = Column(String(120))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class SubscriptionPayment(Base):
    __tablename__ = "subscription_payments"
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    subscription_id = Column(Integer, ForeignKey("subscriptions.id", ondelete="SET NULL"))
    amount_cents = Column(Integer, nullable=False, default=0)
    currency = Column(String(3), nullable=False, default="BRL")
    status = Column(String(20), nullable=False, default="pending")
    gateway = Column(String(30), nullable=False, default="manual")
    gateway_ref = Column(String(180), unique=True)
    period_start = Column(DateTime)
    period_end = Column(DateTime)
    paid_at = Column(DateTime)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Professional(Base):
    __tablename__ = "professionals"
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    name = Column(String(120), nullable=False)
    bio = Column(Text)
    avatar_url = Column(String(500))
    phone = Column(String(30))
    email = Column(String(180))
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)
    deleted_at = Column(DateTime)


class Service(Base):
    __tablename__ = "services"
    __table_args__ = (UniqueConstraint("tenant_id", "name", name="uq_service_tenant_name"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    description = Column(Text)
    category = Column(String(60))
    price_cents = Column(Integer, nullable=False, default=0)
    duration_minutes = Column(Integer, nullable=False, default=30)
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)
    deleted_at = Column(DateTime)


class ProfessionalService(Base):
    __tablename__ = "professional_services"
    professional_id = Column(Integer, ForeignKey("professionals.id", ondelete="CASCADE"), primary_key=True)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="CASCADE"), primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)


class BusinessHours(Base):
    __tablename__ = "business_hours"
    __table_args__ = (UniqueConstraint("tenant_id", "weekday", name="uq_business_hours_tenant_weekday"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    weekday = Column(Integer, nullable=False)
    is_open = Column(Boolean, nullable=False, default=True)
    open_time = Column(Time, nullable=False, default=time(9, 0))
    close_time = Column(Time, nullable=False, default=time(19, 0))
    break_start = Column(Time)
    break_end = Column(Time)


class ProfessionalSchedule(Base):
    __tablename__ = "professional_schedules"
    __table_args__ = (UniqueConstraint("professional_id", "weekday", name="uq_prof_schedule_weekday"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    professional_id = Column(
        Integer, ForeignKey("professionals.id", ondelete="CASCADE"), nullable=False, index=True
    )
    weekday = Column(Integer, nullable=False)
    is_available = Column(Boolean, nullable=False, default=True)
    start_time = Column(Time, nullable=False, default=time(9, 0))
    end_time = Column(Time, nullable=False, default=time(19, 0))
    break_start = Column(Time)
    break_end = Column(Time)


class ScheduleBlock(Base):
    __tablename__ = "schedule_blocks"
    __table_args__ = (Index("ix_schedule_blocks_tenant_start", "tenant_id", "start_at"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    professional_id = Column(Integer, ForeignKey("professionals.id", ondelete="CASCADE"))
    start_at = Column(DateTime, nullable=False)
    end_at = Column(DateTime, nullable=False)
    reason = Column(String(255))
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime, nullable=False, default=utcnow)


class Customer(Base):
    __tablename__ = "customers"
    __table_args__ = (
        UniqueConstraint("tenant_id", "phone", name="uq_customer_tenant_phone"),
        Index("uq_customer_tenant_user", "tenant_id", "user_id", unique=True),
    )
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(180))
    phone = Column(String(30), nullable=False)
    notes = Column(Text)
    consent_marketing = Column(Boolean, nullable=False, default=False)
    consent_email = Column(Boolean, nullable=False, default=True)
    # Coluna legada mantida apenas para preservar dados históricos; não é mais exposta nem utilizada.
    consent_whatsapp = Column(Boolean, nullable=False, default=False)
    anonymized_at = Column(DateTime)
    deleted_at = Column(DateTime)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Appointment(Base):
    __tablename__ = "appointments"
    __table_args__ = (
        CheckConstraint("end_at > start_at", name="ck_appointment_time_order"),
        Index("ix_appointments_tenant_start", "tenant_id", "start_at"),
        Index("ix_appointments_professional_start", "professional_id", "start_at"),
        Index("ix_appointments_customer_start", "customer_id", "start_at"),
        Index("ix_appointments_tenant_status", "tenant_id", "status"),
    )
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    professional_id = Column(Integer, ForeignKey("professionals.id", ondelete="RESTRICT"), nullable=False)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="RESTRICT"), nullable=False)
    start_at = Column(DateTime, nullable=False)
    end_at = Column(DateTime, nullable=False)
    price_cents = Column(Integer, nullable=False, default=0)
    status = Column(String(20), nullable=False, default="pending")
    source = Column(String(20), nullable=False, default="panel")
    reference = Column(String(16), nullable=False, unique=True, index=True)
    manage_token_hash = Column(String(64), index=True)
    notes = Column(Text)
    cancellation_reason = Column(String(255))
    cancelled_at = Column(DateTime)
    completed_at = Column(DateTime)
    reminded_at = Column(DateTime)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class AppointmentStatusHistory(Base):
    __tablename__ = "appointment_status_history"
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    appointment_id = Column(
        Integer, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    from_status = Column(String(20))
    to_status = Column(String(20), nullable=False)
    changed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    note = Column(String(255))
    created_at = Column(DateTime, nullable=False, default=utcnow)


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount_cents >= 0", name="ck_payment_amount_nonnegative"),
        Index("ix_payments_tenant_paid", "tenant_id", "status", "paid_at"),
    )
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    appointment_id = Column(Integer, ForeignKey("appointments.id", ondelete="SET NULL"))
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="SET NULL"))
    amount_cents = Column(Integer, nullable=False)
    method = Column(String(20), nullable=False, default="cash")
    status = Column(String(20), nullable=False, default="paid")
    paid_at = Column(DateTime)
    notes = Column(String(255))
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (CheckConstraint("amount_cents >= 0", name="ck_expense_amount_nonnegative"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    description = Column(String(200), nullable=False)
    category = Column(String(60), nullable=False, default="geral")
    amount_cents = Column(Integer, nullable=False)
    incurred_on = Column(Date, nullable=False, default=date.today)
    notes = Column(String(255))
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_tenant_status", "tenant_id", "status"),
        Index("ix_notifications_user_read", "user_id", "read_at"),
    )
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True)
    appointment_id = Column(Integer, ForeignKey("appointments.id", ondelete="SET NULL"))
    type = Column(String(50), nullable=False)
    channel = Column(String(20), nullable=False)
    recipient = Column(String(200), nullable=False)
    subject = Column(String(200))
    body = Column(Text, nullable=False)
    status = Column(String(20), nullable=False, default="pending")
    provider = Column(String(30))
    provider_message_id = Column(String(180))
    attempts = Column(Integer, nullable=False, default=0)
    max_attempts = Column(Integer, nullable=False, default=3)
    next_attempt_at = Column(DateTime)
    last_error = Column(String(500))
    created_at = Column(DateTime, nullable=False, default=utcnow)
    sent_at = Column(DateTime)
    read_at = Column(DateTime)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_tenant_created", "tenant_id", "created_at"),)
    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id", ondelete="SET NULL"))
    actor_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    actor_email = Column(String(180))
    action = Column(String(80), nullable=False, index=True)
    entity_type = Column(String(60))
    entity_id = Column(String(60))
    meta = Column(JSON, nullable=False, default=dict)
    ip_address = Column(String(64))
    created_at = Column(DateTime, nullable=False, default=utcnow, index=True)


class PlatformSetting(Base):
    __tablename__ = "platform_settings"
    key = Column(String(80), primary_key=True)
    value = Column(JSON, nullable=False, default=dict)
    updated_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class WebhookEvent(Base):
    __tablename__ = "webhook_events"
    __table_args__ = (UniqueConstraint("provider", "event_id", name="uq_webhook_provider_event"),)
    id = Column(Integer, primary_key=True)
    provider = Column(String(30), nullable=False)
    event_id = Column(String(180), nullable=False)
    event_type = Column(String(100))
    payload = Column(JSON, nullable=False, default=dict)
    processed = Column(Boolean, nullable=False, default=False)
    processed_at = Column(DateTime)
    error = Column(String(500))
    created_at = Column(DateTime, nullable=False, default=utcnow)
