from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.models import Tenant, TenantMember, User
from app.db.session import get_db

bearer_scheme = HTTPBearer(auto_error=False)
ALLOWED_TENANT_ROLES = ("owner", "manager", "barber")


def client_ip(request: Request) -> str:
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticação necessária",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = int(payload.get("sub"))
    except (InvalidTokenError, TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sessão inválida ou expirada",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sessão inválida ou expirada",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_superadmin(user: User = Depends(get_current_user)) -> User:
    if user.platform_role != "superadmin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acesso restrito ao superadministrador da plataforma",
        )
    return user


def has_active_membership(db: Session, user_id: int) -> bool:
    return (
        db.scalars(
            select(TenantMember.id)
            .where(TenantMember.user_id == user_id, TenantMember.is_active.is_(True))
            .limit(1)
        ).first()
        is not None
    )


def require_client(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    """Conta de cliente: nunca superadmin nem membro de equipe de barbearia."""
    if user.platform_role != "user":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Área exclusiva de clientes"
        )
    if has_active_membership(db, user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Esta conta é de equipe. Acesse o painel da barbearia.",
        )
    return user


@dataclass
class TenantContext:
    tenant: Tenant
    membership: TenantMember
    user: User
    role: str


def get_tenant_context(
    x_tenant_id: str | None = Header(default=None, alias="X-Tenant-Id"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TenantContext:
    if not x_tenant_id:
        raise HTTPException(status_code=400, detail="Selecione uma barbearia para continuar")
    try:
        tenant_id = int(x_tenant_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Barbearia inválida") from None
    membership = db.scalars(
        select(TenantMember).where(
            TenantMember.tenant_id == tenant_id,
            TenantMember.user_id == user.id,
            TenantMember.is_active.is_(True),
        )
    ).first()
    if not membership or membership.role not in ALLOWED_TENANT_ROLES:
        # Same response for unknown tenant, foreign tenant and invalid role: prevents tenant enumeration.
        raise HTTPException(status_code=403, detail="Acesso negado a esta barbearia")
    tenant = db.get(Tenant, tenant_id)
    if not tenant or tenant.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Barbearia não encontrada")
    if tenant.status != "active":
        raise HTTPException(
            status_code=403, detail="Barbearia suspensa. Procure o administrador da plataforma."
        )
    return TenantContext(tenant=tenant, membership=membership, user=user, role=membership.role)


def require_tenant(*roles: str):
    def dependency(ctx: TenantContext = Depends(get_tenant_context)) -> TenantContext:
        if roles and ctx.role not in roles:
            raise HTTPException(status_code=403, detail="Você não tem permissão para esta operação")
        return ctx

    return dependency
