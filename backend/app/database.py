import logging
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from app.core.config import get_settings

logger = logging.getLogger(__name__)

raw_url = get_settings().postgres_url
# Railway and Neon commonly expose `postgresql://`; explicitly select the
# installed psycopg v3 driver instead of SQLAlchemy's psycopg2 default.
if raw_url.startswith("postgresql://"):
    url = raw_url.replace("postgresql://", "postgresql+psycopg://", 1)
elif raw_url.startswith("postgres://"):
    url = raw_url.replace("postgres://", "postgresql+psycopg://", 1)
else:
    url = raw_url
is_sqlite = url.startswith("sqlite")
engine = create_engine(
    url,
    connect_args={"check_same_thread": False} if is_sqlite else {},
    pool_pre_ping=True,
    **({} if is_sqlite else {"pool_recycle": 240, "pool_size": 10, "max_overflow": 10}),
)
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)

class Base(DeclarativeBase): pass

def get_db():
    db = SessionLocal()
    try: yield db
    finally: db.close()

# Columns added after the first release. `create_all` never alters existing tables,
# so add them in place to keep older databases (including Neon) working without data loss.
_TABLE_MIGRATIONS = {
    "users": {
        "email_verified": ("BOOLEAN DEFAULT FALSE", "BOOLEAN DEFAULT 0"),
        "verified_phone": ("VARCHAR(40) DEFAULT ''", "VARCHAR(40) DEFAULT ''"),
        "phone_verified": ("BOOLEAN DEFAULT FALSE", "BOOLEAN DEFAULT 0"),
        "is_active": ("BOOLEAN DEFAULT TRUE", "BOOLEAN DEFAULT 1"),
        "failed_logins": ("INTEGER DEFAULT 0", "INTEGER DEFAULT 0"),
        "has_local_password": ("BOOLEAN DEFAULT TRUE", "BOOLEAN DEFAULT 1"),
        "locked_until": ("TIMESTAMP WITH TIME ZONE", "DATETIME"),
        "token_version": ("INTEGER DEFAULT 0", "INTEGER DEFAULT 0"),
        "last_login_at": ("TIMESTAMP WITH TIME ZONE", "DATETIME"),
    },
    "trusted_contacts": {
        "face_path": ("VARCHAR(255) DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
        "face_signature": ("TEXT DEFAULT ''", "TEXT DEFAULT ''"),
    },
    "access_grants": {
        "face_path": ("VARCHAR(255) DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
        "face_signature": ("TEXT DEFAULT ''", "TEXT DEFAULT ''"),
    },
    "user_profiles": {
        "face_signature": ("TEXT DEFAULT ''", "TEXT DEFAULT ''"),
        "face_signatures_json": ("TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"),
        "owner_angles_meta_json": ("TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"),
        "trusted_device_id": ("VARCHAR(128) DEFAULT ''", "VARCHAR(128) DEFAULT ''"),
    },
    "notification_preferences": {
        "lockdown_on_security_error": ("BOOLEAN DEFAULT TRUE", "BOOLEAN DEFAULT 1"),
    },
    "access_logs": {
        "grant_id": ("INTEGER", "INTEGER"),
        "face_file": ("VARCHAR(255) DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
        "actions_json": ("TEXT DEFAULT '[]'", "TEXT DEFAULT '[]'"),
        "ended_at": ("TIMESTAMP WITH TIME ZONE", "DATETIME"),
    },
    "guard_settings": {
        "lock_on_move": ("BOOLEAN DEFAULT TRUE", "BOOLEAN DEFAULT 1"),
        "move_range_meters": ("INTEGER DEFAULT 200", "INTEGER DEFAULT 200"),
        "anchor_lat": ("VARCHAR(32) DEFAULT ''", "VARCHAR(32) DEFAULT ''"),
        "anchor_lon": ("VARCHAR(32) DEFAULT ''", "VARCHAR(32) DEFAULT ''"),
        "anchor_accuracy": ("INTEGER DEFAULT 0", "INTEGER DEFAULT 0"),
        "anchor_label": ("VARCHAR(120) DEFAULT ''", "VARCHAR(120) DEFAULT ''"),
        "anchor_updated_at": ("TIMESTAMP WITH TIME ZONE", "DATETIME"),
        "duress_pin_hash": ("VARCHAR(255) DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
        "owner_face_path": ("VARCHAR(255) DEFAULT ''", "VARCHAR(255) DEFAULT ''"),
        "screen_record_enabled": ("BOOLEAN DEFAULT FALSE", "BOOLEAN DEFAULT 0"),
        "biometric_lock_enabled": ("BOOLEAN DEFAULT FALSE", "BOOLEAN DEFAULT 0"),
        "alarm_sound": ("VARCHAR(32) DEFAULT 'classic_siren'", "VARCHAR(32) DEFAULT 'classic_siren'"),
        "stealth_non_owner": ("BOOLEAN DEFAULT TRUE", "BOOLEAN DEFAULT 1"),
    },
    "intrusion_incidents": {
        "unknown_person_id": ("INTEGER", "INTEGER"),
        "app_name": ("VARCHAR(120) DEFAULT ''", "VARCHAR(120) DEFAULT ''"),
    },
    "live_location_states": {
        "live_location_enabled": ("BOOLEAN DEFAULT FALSE", "BOOLEAN DEFAULT 0"),
    },
}

def ensure_schema() -> None:
    Base.metadata.create_all(bind=engine)
    inspector = inspect(engine)
    for table, columns in _TABLE_MIGRATIONS.items():
        if not inspector.has_table(table):
            continue
        existing = {column["name"] for column in inspector.get_columns(table)}
        missing = [name for name in columns if name not in existing]
        if not missing:
            continue
        with engine.begin() as connection:
            for name in missing:
                pg_type, sqlite_type = columns[name]
                connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sqlite_type if is_sqlite else pg_type}"))
                logger.info("Added %s.%s column", table, name)
            if table == "users" and "email_verified" in missing:
                # Accounts created before verification existed keep working.
                connection.execute(text("UPDATE users SET email_verified = TRUE" if not is_sqlite else "UPDATE users SET email_verified = 1"))
    _backfill_face_signatures()


def _backfill_face_signatures() -> None:
    """Ensure existing uploaded avatars/faces have v2 face signatures for duplicate-face detection."""
    import json
    from pathlib import Path
    from app.core.config import BACKEND_DIR
    from app.models import AccessGrant, GuardSettings, TrustedContact, UserProfile
    from app.services.face import compute_face_signature

    uploads_dir = BACKEND_DIR / "uploads"
    db = SessionLocal()
    try:
        changed = False
        for model, attr in ((UserProfile, "avatar_path"), (TrustedContact, "face_path"), (AccessGrant, "face_path")):
            for row in db.scalars(select(model)).all():
                rel = getattr(row, attr, "") or ""
                if not rel.startswith("/uploads/"):
                    continue
                needs_v3 = not row.face_signature
                if row.face_signature:
                    try: needs_v3 = json.loads(row.face_signature).get("v") != 3
                    except Exception: needs_v3 = True
                if not needs_v3:
                    continue
                file_path = uploads_dir / rel.removeprefix("/uploads/")
                if file_path.is_file():
                    row.face_signature = compute_face_signature(file_path.read_bytes())
                    changed = True
                    if isinstance(row, UserProfile):
                        guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == row.user_id))
                        if guard and not guard.owner_face_path:
                            guard.owner_face_path = rel
        if changed:
            db.commit()
    except Exception as exc:
        logger.warning("Face signature backfill skipped: %s", exc)
    finally:
        db.close()
