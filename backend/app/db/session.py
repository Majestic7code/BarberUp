from collections.abc import Generator
from pathlib import Path

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings


def _make_engine():
    url = settings.database_url
    kwargs: dict = {"pool_pre_ping": True, "future": True}
    if url.startswith("sqlite"):
        if url.startswith("sqlite:///") and not url.endswith(":memory:"):
            path = Path(url.removeprefix("sqlite:///"))
            path.parent.mkdir(parents=True, exist_ok=True)
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}
    else:
        kwargs["pool_size"] = 10
        kwargs["max_overflow"] = 20
        kwargs["pool_recycle"] = 1800
    eng = create_engine(url, **kwargs)

    if url.startswith("sqlite"):

        @event.listens_for(eng, "connect")
        def _sqlite_pragmas(dbapi_connection, _record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=30000")
            try:
                cursor.execute("PRAGMA journal_mode=WAL")
            except Exception:
                pass
            cursor.close()

    return eng


engine = _make_engine()
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


SQLITE_OVERLAP_WHERE = "NEW.status NOT IN ('cancelled', 'no_show') AND EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = NEW.tenant_id AND a.professional_id = NEW.professional_id AND a.id != NEW.id AND a.status NOT IN ('cancelled', 'no_show') AND NEW.start_at < a.end_at AND NEW.end_at > a.start_at)"


def ensure_integrity_guards() -> None:
    """Add database-level guarantees that survive concurrent requests."""
    with engine.begin() as conn:
        if conn.dialect.name == "sqlite":
            conn.execute(text("DROP TRIGGER IF EXISTS trg_appointments_no_overlap_insert"))
            conn.execute(text("DROP TRIGGER IF EXISTS trg_appointments_no_overlap_update"))
            conn.execute(
                text(
                    f"CREATE TRIGGER trg_appointments_no_overlap_insert BEFORE INSERT ON appointments WHEN {SQLITE_OVERLAP_WHERE} BEGIN SELECT RAISE(ABORT, 'appointment_overlap'); END"
                )
            )
            conn.execute(
                text(
                    f"CREATE TRIGGER trg_appointments_no_overlap_update BEFORE UPDATE OF start_at, end_at, professional_id, status, tenant_id ON appointments WHEN {SQLITE_OVERLAP_WHERE} BEGIN SELECT RAISE(ABORT, 'appointment_overlap'); END"
                )
            )
        elif conn.dialect.name == "postgresql":
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS btree_gist"))
            exists = conn.execute(
                text("SELECT 1 FROM pg_constraint WHERE conname = 'excl_appointments_professional_overlap'")
            ).scalar()
            if not exists:
                conn.execute(
                    text(
                        "ALTER TABLE appointments ADD CONSTRAINT excl_appointments_professional_overlap "
                        "EXCLUDE USING gist (professional_id WITH =, tsrange(start_at, end_at, '[)') WITH &&) "
                        "WHERE (status NOT IN ('cancelled', 'no_show'))"
                    )
                )


def init_db() -> None:
    from app.db import models  # noqa: F401
    from app.db.base import Base

    if settings.auto_create_schema:
        Base.metadata.create_all(bind=engine)
    ensure_integrity_guards()
