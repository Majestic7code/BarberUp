import time

import jwt
import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.core.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token,
    new_opaque_token,
    normalize_phone,
    slugify,
    validate_password_strength,
    verify_password,
)


def test_password_hash_is_argon2_and_verifies():
    hashed = hash_password("Strong#Pass123")
    assert hashed.startswith("$argon2")
    assert verify_password("Strong#Pass123", hashed)
    assert not verify_password("Wrong#Pass123", hashed)


def test_legacy_bcrypt_hash_still_verifies():
    # Hash gerado com bcrypt (prefixo $2b$) como os do banco legado BarberUp.
    from pwdlib.hashers.bcrypt import BcryptHasher

    legacy = BcryptHasher().hash("legacy-pass-123")
    assert legacy.startswith("$2")
    assert verify_password("legacy-pass-123", legacy)
    assert not verify_password("other", legacy)


def test_password_policy_rejects_weak_passwords():
    for weak in ("short1!", "alllowercase1!", "ALLUPPERCASE1!", "NoNumbers!!", "NoSpecial123"):
        with pytest.raises(ValueError):
            validate_password_strength(weak)
    assert validate_password_strength("Strong#Pass123") == "Strong#Pass123"


def test_jwt_roundtrip_and_tamper_detection():
    token = create_access_token(42, "superadmin")
    payload = decode_access_token(token)
    assert payload["sub"] == "42"
    assert payload["role"] == "superadmin"
    assert payload["type"] == "access"
    with pytest.raises(jwt.InvalidTokenError):
        decode_access_token(token[:-2] + ("aa" if not token.endswith("aa") else "bb"))


def test_opaque_tokens_are_random_and_hashed_with_sha256():
    a, b = new_opaque_token(32), new_opaque_token(32)
    assert a != b and len(a) >= 40
    assert hash_token(a) != a
    assert len(hash_token(a)) == 64


def test_phone_normalization():
    assert normalize_phone("(11) 99999-0000") == "11999990000"
    assert normalize_phone("+55 11 99999-0000") == "11999990000"


def test_slugify():
    assert slugify("Barbearia do João & Cia") == "barbearia-do-joao-cia"


def test_production_config_rejects_sqlite_and_weak_secret():
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="a" * 64,
            database_url="sqlite:///./data/prod.db",
        )
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="changeme",
            database_url="postgresql+psycopg://u:p@localhost/db",
        )
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="x" * 64,
            database_url="postgresql+psycopg://u:p@localhost/db",
            cors_origins="*",
        )
    ok = Settings(
        environment="production",
        jwt_secret="k" * 64,
        database_url="postgresql+psycopg://u:p@localhost/db",
        cors_origins="https://app.barbaflow.com.br",
        cookie_secure=True,
        frontend_url="https://app.barbaflow.com.br",
        public_base_url="https://app.barbaflow.com.br",
    )
    assert ok.is_production
    # Produção exige cookie Secure e URLs HTTPS, e rejeita placeholders conhecidos.
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="k" * 64,
            database_url="postgresql+psycopg://u:p@localhost/db",
            cors_origins="https://app.barbaflow.com.br",
            cookie_secure=False,
            frontend_url="https://app.barbaflow.com.br",
            public_base_url="https://app.barbaflow.com.br",
        )
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="k" * 64,
            database_url="postgresql+psycopg://u:p@localhost/db",
            cors_origins="https://app.barbaflow.com.br",
            cookie_secure=True,
            frontend_url="http://app.barbaflow.com.br",
            public_base_url="https://app.barbaflow.com.br",
        )
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            jwt_secret="troque-por-um-segredo-aleatorio-com-48-caracteres-ou-mais-000000",
            database_url="postgresql+psycopg://u:p@localhost/db",
            cors_origins="https://app.barbaflow.com.br",
            cookie_secure=True,
            frontend_url="https://app.barbaflow.com.br",
            public_base_url="https://app.barbaflow.com.br",
        )


def test_access_token_expiry(monkeypatch):
    import app.core.security as security

    token = create_access_token(7, "user")
    payload = decode_access_token(token)
    assert payload["exp"] - payload["iat"] == security.settings.access_token_minutes * 60
    assert int(time.time()) >= payload["iat"]
