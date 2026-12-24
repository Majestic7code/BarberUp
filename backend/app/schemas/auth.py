from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.security import validate_password_strength
from app.schemas.common import ORMModel, UTCDateTimeOut


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class UserOut(ORMModel):
    id: int
    name: str
    email: EmailStr
    phone: str | None = None
    platform_role: str
    is_active: bool


class TenantMembershipOut(BaseModel):
    tenant_id: int
    name: str
    slug: str
    role: str
    status: str
    logo_url: str | None = None


class AuthOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
    tenants: list[TenantMembershipOut]


class MeOut(BaseModel):
    user: UserOut
    tenants: list[TenantMembershipOut]


class RefreshOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str = Field(min_length=16, max_length=200)
    password: str

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return validate_password_strength(value)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        return validate_password_strength(value)


class UpdateProfileIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=30)


class SessionOut(ORMModel):
    id: int
    created_at: UTCDateTimeOut
    expires_at: UTCDateTimeOut
    ip_address: str | None = None
    user_agent: str | None = None
