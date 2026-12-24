from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.deps import client_ip, get_current_user
from app.core.config import settings
from app.core.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_opaque_token,
    normalize_email,
    verify_password,
)
from app.core.timeutils import utcnow
from app.db.models import LoginAttempt, PasswordResetToken, RefreshToken, Tenant, TenantMember, User
from app.db.session import get_db
from app.schemas.auth import (
    AuthOut,
    ChangePasswordIn,
    ForgotPasswordIn,
    LoginIn,
    MeOut,
    RefreshOut,
    ResetPasswordIn,
    UpdateProfileIn,
    UserOut,
)
from app.schemas.common import MessageOut as CommonMessageOut
from app.services.audit import log_audit
from app.services.notifications import enqueue_notification

router = APIRouter(prefix="/auth", tags=["Autenticação"])
REFRESH_COOKIE = "barbaflow_refresh"
_DUMMY_HASH = hash_password("DummyPassword123!")


def _user_tenants(db: Session, user: User) -> list[dict]:
    rows = db.execute(
        select(TenantMember, Tenant)
        .join(Tenant, Tenant.id == TenantMember.tenant_id)
        .where(
            TenantMember.user_id == user.id,
            TenantMember.is_active.is_(True),
            Tenant.deleted_at.is_(None),
        )
        .order_by(TenantMember.id)
    ).all()
    return [
        {
            "tenant_id": tenant.id,
            "name": tenant.name,
            "slug": tenant.slug,
            "role": membership.role,
            "status": tenant.status,
            "logo_url": tenant.logo_url,
        }
        for membership, tenant in rows
    ]


def _create_refresh_token(db: Session, user: User, request: Request) -> tuple[str, RefreshToken]:
    raw = new_opaque_token(48)
    record = RefreshToken(
        user_id=user.id,
        token_hash=hash_token(raw),
        expires_at=utcnow() + timedelta(days=settings.refresh_token_days),
        user_agent=(request.headers.get("user-agent") or "")[:255],
        ip_address=client_ip(request),
    )
    db.add(record)
    return raw, record


def _set_refresh_cookie(response: Response, raw: str) -> None:
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=raw,
        max_age=settings.refresh_token_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE,
        path="/api/auth",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


@router.post("/login", response_model=AuthOut)
def login(data: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    user = authenticate_user(db, str(data.email), data.password, request)
    raw, _ = _create_refresh_token(db, user, request)
    log_audit(
        db, "auth.login", actor=user, entity_type="user", entity_id=user.id, ip_address=client_ip(request)
    )
    db.commit()
    _set_refresh_cookie(response, raw)
    return {
        "access_token": create_access_token(user.id, user.platform_role),
        "token_type": "bearer",
        "user": UserOut.model_validate(user),
        "tenants": _user_tenants(db, user),
    }


def authenticate_user(db: Session, raw_email: str, password: str, request: Request) -> User:
    """Valida credenciais com bloqueio por tentativas e registra a tentativa."""
    email = normalize_email(raw_email) or ""
    now = utcnow()
    window_start = now - timedelta(minutes=settings.login_lockout_minutes)
    failures = (
        db.scalar(
            select(func.count(LoginAttempt.id)).where(
                LoginAttempt.email == email,
                LoginAttempt.success.is_(False),
                LoginAttempt.created_at >= window_start,
            )
        )
        or 0
    )
    if failures >= settings.login_max_failed:
        raise HTTPException(
            status_code=429, detail="Muitas tentativas de login. Aguarde alguns minutos e tente novamente."
        )

    user = db.scalars(select(User).where(User.email == email)).first()
    valid = verify_password(password, user.password_hash if user else _DUMMY_HASH)
    if not user or not valid or not user.is_active:
        db.add(LoginAttempt(email=email, ip_address=client_ip(request), success=False))
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="E-mail ou senha inválidos")

    db.add(LoginAttempt(email=email, ip_address=client_ip(request), success=True))
    user.last_login_at = now
    return user


@router.post("/refresh", response_model=RefreshOut)
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    raw = request.cookies.get(REFRESH_COOKIE)
    if not raw:
        raise HTTPException(status_code=401, detail="Sessão expirada")
    record = db.scalars(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))).first()
    now = utcnow()
    if not record or record.revoked_at is not None or record.expires_at <= now:
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Sessão expirada")
    user = db.get(User, record.user_id)
    if not user or not user.is_active:
        record.revoked_at = now
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Sessão expirada")
    # Rotação atômica: apenas uma requisição concorrente consegue revogar/consumir o token atual.
    rotated = db.execute(
        update(RefreshToken)
        .where(RefreshToken.id == record.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    if rotated.rowcount != 1:
        db.rollback()
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Sessão expirada")
    new_raw, _ = _create_refresh_token(db, user, request)
    db.commit()
    _set_refresh_cookie(response, new_raw)
    return {"access_token": create_access_token(user.id, user.platform_role), "token_type": "bearer"}


@router.post("/logout", response_model=CommonMessageOut)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    raw = request.cookies.get(REFRESH_COOKIE)
    if raw:
        record = db.scalars(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))).first()
        if record and record.revoked_at is None:
            record.revoked_at = utcnow()
            db.commit()
    _clear_refresh_cookie(response)
    return {"message": "Sessão encerrada"}


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": UserOut.model_validate(user), "tenants": _user_tenants(db, user)}


@router.post("/forgot-password", response_model=CommonMessageOut)
def forgot_password(data: ForgotPasswordIn, db: Session = Depends(get_db)):
    email = normalize_email(str(data.email)) or ""
    user = db.scalars(select(User).where(User.email == email, User.is_active.is_(True))).first()
    if user:
        raw = new_opaque_token(32)
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=hash_token(raw),
                expires_at=utcnow() + timedelta(minutes=30),
            )
        )
        link = f"{settings.frontend_url.rstrip('/')}/redefinir-senha?token={raw}"
        enqueue_notification(
            db,
            tenant_id=None,
            user_id=user.id,
            type="password_reset",
            channel="email",
            recipient=user.email,
            subject="BarbaFlow — redefinição de senha",
            body=f"Olá, {user.name}. Use este link para redefinir sua senha (válido por 30 minutos): {link}\nSe você não solicitou, ignore este e-mail.",
        )
        log_audit(db, "auth.password_reset_requested", actor=user, entity_type="user", entity_id=user.id)
        db.commit()
    return {"message": "Se o e-mail estiver cadastrado, enviaremos as instruções de recuperação."}


@router.post("/reset-password", response_model=CommonMessageOut)
def reset_password(data: ResetPasswordIn, db: Session = Depends(get_db)):
    token = db.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == hash_token(data.token),
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > utcnow(),
        )
    ).first()
    if not token:
        raise HTTPException(status_code=400, detail="Token inválido ou expirado")
    user = db.get(User, token.user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=400, detail="Token inválido ou expirado")
    now = utcnow()
    user.password_hash = hash_password(data.password)
    # Invalida todos os tokens de redefinição ainda pendentes deste usuário.
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    log_audit(db, "auth.password_reset", actor=user, entity_type="user", entity_id=user.id)
    db.commit()
    return {"message": "Senha redefinida com sucesso. Faça login novamente."}


@router.post("/change-password", response_model=CommonMessageOut)
def change_password(
    data: ChangePasswordIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Senha atual incorreta")
    if verify_password(data.new_password, user.password_hash):
        raise HTTPException(status_code=400, detail="A nova senha deve ser diferente da atual")
    user.password_hash = hash_password(data.new_password)
    now = utcnow()
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    log_audit(db, "auth.password_changed", actor=user, entity_type="user", entity_id=user.id)
    db.commit()
    return {"message": "Senha alterada com sucesso. Entre novamente."}


@router.patch("/me", response_model=UserOut)
def update_profile(
    data: UpdateProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    user.name = data.name.strip()
    user.phone = data.phone
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)
