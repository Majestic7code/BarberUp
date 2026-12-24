import hashlib
import re
import secrets
import unicodedata
from datetime import UTC, timedelta
from typing import Any

import bcrypt
import jwt
from pwdlib import PasswordHash

from app.core.config import settings
from app.core.timeutils import utcnow

_password_hash = PasswordHash.recommended()
COMMON_PASSWORDS = {"password", "password1", "12345678", "qwerty123", "barbaflow", "barberup", "admin123"}


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    try:
        if stored_hash.startswith(("$2a$", "$2b$", "$2y$")):
            return bcrypt.checkpw(password.encode("utf-8"), stored_hash.encode("utf-8"))
        return _password_hash.verify(password, stored_hash)
    except Exception:
        return False


def validate_password_strength(password: str) -> str:
    errors: list[str] = []
    if len(password) < settings.password_min_length:
        errors.append(f"mínimo de {settings.password_min_length} caracteres")
    if not re.search(r"[a-z]", password):
        errors.append("uma letra minúscula")
    if not re.search(r"[A-Z]", password):
        errors.append("uma letra maiúscula")
    if not re.search(r"\d", password):
        errors.append("um número")
    if not re.search(r"[^A-Za-z0-9]", password):
        errors.append("um caractere especial")
    if password.lower() in COMMON_PASSWORDS or len(set(password)) < 4:
        errors.append("uma senha menos previsível")
    if errors:
        raise ValueError("A senha deve conter: " + ", ".join(errors))
    return password


def create_access_token(user_id: int, platform_role: str) -> str:
    now = utcnow()
    issued_at = int(now.replace(tzinfo=UTC).timestamp())
    expires_at = int((now + timedelta(minutes=settings.access_token_minutes)).replace(tzinfo=UTC).timestamp())
    payload = {
        "sub": str(user_id),
        "role": platform_role,
        "type": "access",
        "iat": issued_at,
        "exp": expires_at,
        "jti": secrets.token_urlsafe(12),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any]:
    payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("wrong token type")
    return payload


def new_opaque_token(nbytes: int = 40) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_reference() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


def slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", normalized.lower()).strip("-")
    return re.sub(r"-{2,}", "-", slug)[:70] or "barbearia"


def normalize_phone(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if len(digits) in (12, 13) and digits.startswith("55"):
        digits = digits[2:]
    return digits[-15:] if digits else ""


def normalize_email(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    return cleaned or None
