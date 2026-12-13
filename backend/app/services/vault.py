from sqlalchemy.orm import Session
from app.models import MediaVaultBlob


def save_vault_blob(db: Session, user_id: int, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
    """Persist media bytes inside PostgreSQL/SQLite so files survive Render container restarts."""
    if not key or not data:
        return
    existing = db.get(MediaVaultBlob, key)
    if existing:
        existing.user_id = user_id
        existing.content_type = content_type
        existing.data = data
    else:
        db.add(MediaVaultBlob(key=key, user_id=user_id, content_type=content_type, data=data))


def read_vault_blob(db: Session, key: str) -> tuple[bytes, str] | None:
    """Retrieve persisted media bytes and content type from database storage."""
    if not key:
        return None
    blob = db.get(MediaVaultBlob, key)
    if not blob or not blob.data:
        return None
    return bytes(blob.data), blob.content_type or "application/octet-stream"


def delete_vault_blob(db: Session, key: str) -> None:
    """Delete persisted media blob from database storage when evidence or folder is deleted."""
    if not key:
        return
    blob = db.get(MediaVaultBlob, key)
    if blob is not None:
        db.delete(blob)
