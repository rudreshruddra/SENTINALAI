import re
import secrets
from datetime import datetime, timedelta, timezone
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from passlib.context import CryptContext
from sqlalchemy.orm import Session
from app.core.config import get_settings
from app.database import SessionLocal, get_db
from app.models import User

pwd = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)

def hash_password(value: str) -> str: return pwd.hash(value)
def verify_password(value: str, hashed: str) -> bool:
    try: return pwd.verify(value, hashed)
    except Exception: return False

def password_problems(value: str) -> list[str]:
    problems = []
    if len(value) < 8: problems.append("at least 8 characters")
    if not re.search(r"[A-Z]", value): problems.append("an uppercase letter")
    if not re.search(r"[a-z]", value): problems.append("a lowercase letter")
    if not re.search(r"\d", value): problems.append("a number")
    if not re.search(r"[^A-Za-z0-9]", value): problems.append("a symbol")
    return problems

def enforce_password_policy(value: str) -> None:
    problems = password_problems(value)
    if problems:
        raise HTTPException(422, "Password must contain " + ", ".join(problems) + ".")

def generate_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"

def create_token(user: User | int) -> str:
    settings = get_settings()
    if isinstance(user, int):
        payload = {"sub": str(user), "tv": 0, "adm": False,
                   "exp": datetime.now(timezone.utc) + timedelta(days=settings.access_token_days)}
    else:
        payload = {"sub": str(user.id), "tv": user.token_version or 0, "adm": bool(user.is_admin),
                   "exp": datetime.now(timezone.utc) + timedelta(days=settings.access_token_days)}
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")

def websocket_user_id(token: str) -> int | None:
    db = SessionLocal()
    try:
        user = user_from_token(token, db)
        return user.id if user else None
    finally:
        db.close()

def user_from_token(token: str, db: Session) -> User | None:
    try:
        payload = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        user = db.get(User, int(payload["sub"]))
    except Exception:
        return None
    if not user or not user.is_active or int(payload.get("tv", 0)) != (user.token_version or 0):
        return None
    return user

def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    user = user_from_token(credentials.credentials, db) if credentials else None
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Your session has expired. Please sign in again.")
    return user

def admin_user(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator access is required.")
    return user
