import logging
import re
import secrets
from datetime import datetime, timedelta, timezone
import httpx
from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from app.core.config import get_settings
from app.core.security import (create_token, current_user, enforce_password_policy, generate_code, hash_password,
                               verify_password)
from app.database import get_db
from app.models import EmailCode, GuardSettings, NotificationPreference, User, UserBiometricCredential, UserProfile
from app.services.email import alert_email, code_email, send_email, send_email_detailed

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["Authentication"])

CODE_MINUTES = 15
CODE_MAX_ATTEMPTS = 5
RESEND_SECONDS = 45
DISPOSABLE_DOMAINS = {
    "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
    "trashmail.com", "getnada.com", "sharklasers.com", "dispostable.com", "maildrop.cc", "throwawaymail.com",
    "fakeinbox.com", "mintemail.com", "moakt.com", "emailondeck.com", "tempail.com", "mohmal.com", "example.com",
}


class RegisterIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=128)

class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=128)
    device_id: str = Field(default="", max_length=128)
    device_label: str = Field(default="", max_length=120)

class PinLoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    pin: str = Field(min_length=4, max_length=8)
    device_id: str = Field(default="", max_length=128)
    device_label: str = Field(default="", max_length=120)

class EmailIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)

class VerifyIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    code: str = Field(min_length=6, max_length=6)

class ResetIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    code: str = Field(min_length=6, max_length=6)
    new_password: str = Field(min_length=8, max_length=128)

class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


def now() -> datetime: return datetime.now(timezone.utc)
def aware(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=timezone.utc) if value is not None and value.tzinfo is None else value

def normalise_email(raw: str, *, strict: bool) -> str:
    """Validate syntax (and, when strict, that the domain is real/allowed) and return a canonical address."""
    settings = get_settings()
    try:
        result = validate_email(raw.strip(), check_deliverability=strict and settings.check_email_deliverability)
    except EmailNotValidError as error:
        if strict:
            raise HTTPException(422, f"Use a valid, official email address. {error}")
        raise HTTPException(401, "Incorrect email or password.")
    email = result.normalized.lower()
    if strict:
        domain = email.rsplit("@", 1)[1]
        if domain in DISPOSABLE_DOMAINS:
            raise HTTPException(422, "Temporary or disposable email addresses are not accepted. Use your official email.")
        allowed = settings.allowed_domain_list
        if allowed and domain not in allowed:
            raise HTTPException(422, "Only official email addresses from approved domains can create an account: " + ", ".join(sorted(allowed)) + ".")
    return email

def find_user(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(func.lower(User.email) == email.lower()))

def user_payload(user: User) -> dict:
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "is_admin": bool(user.is_admin),
            "email_verified": bool(user.email_verified), "phone_verified": bool(user.phone_verified),
            "verified_phone": user.verified_phone or "",
            "has_local_password": bool(getattr(user, "has_local_password", True))}

def normalise_phone(raw: str) -> str:
    cleaned = re.sub(r"[\s\-().]", "", (raw or "").strip())
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    if cleaned.startswith("+"):
        digits = cleaned[1:]
        if not digits.isdigit() or not (10 <= len(digits) <= 15):
            raise HTTPException(422, "Enter a valid phone number with country code (e.g. +919876543210).")
        return f"+{digits}"
    if not cleaned.isdigit() or not (10 <= len(cleaned) <= 15):
        raise HTTPException(422, "Enter a valid 10 to 15 digit mobile number.")
    return f"+91{cleaned}" if len(cleaned) == 10 else f"+{cleaned}"

def _ensure_phone_available(db: Session, norm_phone: str, current_user_id: int) -> None:
    holder = db.scalar(
        select(User).where(User.phone_verified == True, User.verified_phone == norm_phone, User.id != current_user_id)  # noqa: E712
    )
    if holder:
        raise HTTPException(409, "This phone number is already verified and linked to another SentinelAI email account.")

def token_response(user: User) -> dict:
    return {"access_token": create_token(user), "token_type": "bearer", "user": user_payload(user)}

def issue_code(db: Session, user: User, purpose: str, background: BackgroundTasks) -> dict:
    latest = db.scalar(select(EmailCode).where(EmailCode.user_id == user.id, EmailCode.purpose == purpose).order_by(EmailCode.created_at.desc()))
    if latest and not latest.used and (now() - aware(latest.created_at)).total_seconds() < RESEND_SECONDS:
        wait = RESEND_SECONDS - int((now() - aware(latest.created_at)).total_seconds())
        raise HTTPException(429, f"Please wait {wait} seconds before requesting another code.")
    db.execute(update(EmailCode).where(EmailCode.user_id == user.id, EmailCode.purpose == purpose, EmailCode.used == False).values(used=True))  # noqa: E712
    code = generate_code()
    db.add(EmailCode(user_id=user.id, purpose=purpose, code_hash=hash_password(code), expires_at=now() + timedelta(minutes=CODE_MINUTES)))
    db.commit()
    if purpose == "verify":
        html_body, text_body = code_email("Verify your email", f"Hi {user.full_name}, use this code to verify your SentinelAI account.", code, CODE_MINUTES)
        subject = "Your verification code"
    elif purpose == "phone":
        html_body, text_body = code_email("Link & verify your phone number", f"Hi {user.full_name}, enter this code in SentinelAI to verify and link your phone number with your verified email.", code, CODE_MINUTES)
        subject = "Your phone link verification code"
    else:
        html_body, text_body = code_email("Reset your password", f"Hi {user.full_name}, we received a request to reset your SentinelAI password. Enter this code in the app to choose a new password.", code, CODE_MINUTES)
        subject = "Your password reset code"
    settings = get_settings()
    if settings.smtp_configured:
        ok_sent, send_detail = send_email_detailed(user.email, subject, html_body, text_body)
        if not ok_sent:
            raise HTTPException(502, f"Could not deliver OTP email right now ({send_detail}).")
    else:
        background.add_task(send_email, user.email, subject, html_body, text_body)
    response = {"delivery": "email" if settings.smtp_configured else "outbox"}
    if not settings.smtp_configured:
        # Development fallback only: there is no mail server, so surface the code to keep the flow testable.
        response["dev_code"] = code
    return response

def consume_code(db: Session, user: User, purpose: str, code: str) -> None:
    record = db.scalar(select(EmailCode).where(EmailCode.user_id == user.id, EmailCode.purpose == purpose, EmailCode.used == False).order_by(EmailCode.created_at.desc()))  # noqa: E712
    if not record or aware(record.expires_at) < now():
        raise HTTPException(400, "This code has expired. Request a new one.")
    if record.attempts >= CODE_MAX_ATTEMPTS:
        record.used = True; db.commit()
        raise HTTPException(400, "Too many incorrect attempts. Request a new code.")
    if not verify_password(code.strip(), record.code_hash):
        record.attempts += 1; db.commit()
        remaining = CODE_MAX_ATTEMPTS - record.attempts
        raise HTTPException(400, f"Incorrect code. {remaining} attempt{'s' if remaining != 1 else ''} remaining.")
    record.used = True; db.commit()

def seed_workspace(db: Session, user: User):
    if not db.scalar(select(UserProfile).where(UserProfile.user_id == user.id)): db.add(UserProfile(user_id=user.id))
    if not db.scalar(select(NotificationPreference).where(NotificationPreference.user_id == user.id)): db.add(NotificationPreference(user_id=user.id))
    db.commit()


@router.get("/config")
def auth_config():
    settings = get_settings()
    firebase_ready = bool(settings.firebase_api_key and settings.firebase_auth_domain and settings.firebase_project_id and settings.firebase_app_id)
    return {
        "verification_required": settings.verification_required,
        "phone_verification_required": settings.verification_required,
        "email_delivery": "smtp" if settings.smtp_configured else "outbox",
        "firebase_phone_enabled": firebase_ready,
        "firebase_google_enabled": firebase_ready,
        "biometric_enabled": True,
        "firebase": {
            "apiKey": settings.firebase_api_key,
            "authDomain": settings.firebase_auth_domain,
            "projectId": settings.firebase_project_id,
            "appId": settings.firebase_app_id,
        } if firebase_ready else None,
        "allowed_domains": sorted(settings.allowed_domain_list),
        "password_policy": "At least 8 characters with uppercase, lowercase, a number and a symbol.",
    }

@router.post("/register")
def register(body: RegisterIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    settings = get_settings()
    email = normalise_email(body.email, strict=True)
    enforce_password_policy(body.password)
    existing = find_user(db, email)
    if existing:
        if settings.verification_required and not existing.email_verified:
            existing.full_name = body.full_name.strip()
            existing.password_hash = hash_password(body.password)
            db.commit(); db.refresh(existing)
            seed_workspace(db, existing)
            return {"status": "verification_required", "email": email, **issue_code(db, existing, "verify", background)}
        raise HTTPException(409, "An account already exists for this email. Sign in or reset your password.")
    is_first_user = db.scalar(select(func.count(User.id))) == 0
    is_admin = email in settings.admin_email_list or (is_first_user and not settings.admin_email_list)
    user = User(email=email, full_name=body.full_name.strip(), password_hash=hash_password(body.password), is_admin=is_admin,
                email_verified=not settings.verification_required, is_active=True, failed_logins=0, token_version=0)
    db.add(user); db.commit(); db.refresh(user)
    seed_workspace(db, user)
    if settings.verification_required:
        return {"status": "verification_required", "email": email, **issue_code(db, user, "verify", background)}
    html_body, text_body = alert_email("Welcome to SentinelAI", [f"Hi {user.full_name}, your protected workspace is ready.",
                                       "Next steps: connect this device in Live protection, set up Device Guard, and add a trusted contact."])
    background.add_task(send_email, email, "Welcome to SentinelAI", html_body, text_body)
    return {"status": "ok", **token_response(user)}

@router.post("/login")
def login(body: LoginIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    settings = get_settings()
    email = normalise_email(body.email, strict=False)
    user = find_user(db, email)
    if not user:
        raise HTTPException(401, "Incorrect email or password.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended by an administrator.")
    locked_until = aware(user.locked_until)
    if locked_until and locked_until > now():
        minutes = max(1, int((locked_until - now()).total_seconds() // 60) + 1)
        raise HTTPException(423, f"Too many failed sign-in attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''} or reset your password.")
    if not verify_password(body.password, user.password_hash):
        user.failed_logins = (user.failed_logins or 0) + 1
        remaining = settings.max_failed_logins - user.failed_logins
        if remaining <= 0:
            user.locked_until = now() + timedelta(minutes=settings.lockout_minutes); user.failed_logins = 0
            db.commit()
            client = request.client.host if request.client else "unknown"
            html_body, text_body = alert_email("Account temporarily locked", [
                f"We locked your account for {settings.lockout_minutes} minutes after {settings.max_failed_logins} incorrect password attempts.",
                f"Source address: {client}"], "If this was not you, reset your password now from the sign-in screen.")
            background.add_task(send_email, user.email, "Account temporarily locked", html_body, text_body)
            raise HTTPException(423, f"Too many failed attempts. Your account is locked for {settings.lockout_minutes} minutes. Check your email.")
        db.commit()
        raise HTTPException(401, f"Incorrect email or password. {remaining} attempt{'s' if remaining != 1 else ''} left before a temporary lock.")
    if settings.verification_required and not user.email_verified:
        try: extra = issue_code(db, user, "verify", background)
        except HTTPException: extra = {}
        raise HTTPException(403, detail={"code": "email_not_verified", "message": "Verify your email to continue. We sent you a new code.", "email": user.email, **extra})
    if pwd_needs_update(user.password_hash):
        user.password_hash = hash_password(body.password)
    user.failed_logins = 0; user.locked_until = None; user.last_login_at = now()
    db.commit(); db.refresh(user)
    _record_trusted_device_login(db, user, body.device_id, body.device_label, "Email & Password", background)
    return token_response(user)

@router.post("/pin-login")
def pin_login(body: PinLoginIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    settings = get_settings()
    if not body.pin.isdigit():
        raise HTTPException(422, "Master Security PIN must contain 4 to 8 digits.")
    email = normalise_email(body.email, strict=False)
    user = find_user(db, email)
    if not user:
        raise HTTPException(401, "No account found for this email.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended by an administrator.")
    locked_until = aware(user.locked_until)
    if locked_until and locked_until > now():
        minutes = max(1, int((locked_until - now()).total_seconds() // 60) + 1)
        raise HTTPException(423, f"Too many failed attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''}.")
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    if not guard or not guard.pin_hash:
        raise HTTPException(400, "No Master Security PIN is configured for this account yet.")
    if not verify_password(body.pin, guard.pin_hash):
        user.failed_logins = (user.failed_logins or 0) + 1
        remaining = settings.max_failed_logins - user.failed_logins
        if remaining <= 0:
            user.locked_until = now() + timedelta(minutes=settings.lockout_minutes); user.failed_logins = 0
            db.commit()
            client = request.client.host if request.client else "unknown"
            html_body, text_body = alert_email("Account temporarily locked", [
                f"We locked your account for {settings.lockout_minutes} minutes after {settings.max_failed_logins} incorrect Master PIN login attempts.",
                f"Source address: {client}"], "If this was not you, reset your password now from the sign-in screen.")
            background.add_task(send_email, user.email, "Account temporarily locked", html_body, text_body)
            raise HTTPException(423, f"Too many failed attempts. Account locked for {settings.lockout_minutes} minutes.")
        db.commit()
        raise HTTPException(401, f"Incorrect Master Security PIN. {remaining} attempt{'s' if remaining != 1 else ''} left.")
    user.failed_logins = 0; user.locked_until = None; user.last_login_at = now()
    db.commit(); db.refresh(user)
    _record_trusted_device_login(db, user, body.device_id, body.device_label, "Master Security PIN", background)
    return token_response(user)

def pwd_needs_update(hashed: str) -> bool:
    from app.core.security import pwd
    try: return pwd.needs_update(hashed)
    except Exception: return False

@router.post("/verify-email")
def verify_email(body: VerifyIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    user = find_user(db, normalise_email(body.email, strict=False))
    if not user:
        raise HTTPException(400, "This code has expired. Request a new one.")
    if user.email_verified:
        return token_response(user)
    consume_code(db, user, "verify", body.code)
    user.email_verified = True; user.last_login_at = now(); db.commit(); db.refresh(user)
    html_body, text_body = alert_email("Email verified", [f"Hi {user.full_name}, your email is verified and your SentinelAI workspace is active."])
    background.add_task(send_email, user.email, "Email verified", html_body, text_body)
    return token_response(user)

@router.post("/resend-verification")
def resend_verification(body: EmailIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    user = find_user(db, normalise_email(body.email, strict=False))
    if not user or user.email_verified:
        return {"ok": True}
    return {"ok": True, **issue_code(db, user, "verify", background)}

@router.post("/forgot-password")
def forgot_password(body: EmailIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    generic = {"ok": True, "message": "If an account exists for this email, a reset code has been sent."}
    try: email = normalise_email(body.email, strict=False)
    except HTTPException: return generic
    user = find_user(db, email)
    if not user or not user.is_active:
        return generic
    return {**generic, **issue_code(db, user, "reset", background)}

@router.post("/reset-password")
def reset_password(body: ResetIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    user = find_user(db, normalise_email(body.email, strict=False))
    if not user:
        raise HTTPException(400, "This code has expired. Request a new one.")
    enforce_password_policy(body.new_password)
    consume_code(db, user, "reset", body.code)
    user.password_hash = hash_password(body.new_password)
    user.has_local_password = True
    user.token_version = (user.token_version or 0) + 1  # sign out every existing session
    user.failed_logins = 0; user.locked_until = None; user.email_verified = True; user.last_login_at = now()
    db.commit(); db.refresh(user)
    html_body, text_body = alert_email("Your password was changed", [f"Hi {user.full_name}, your SentinelAI password was just reset and all other sessions were signed out."],
                                       "If you did not do this, reset your password again immediately and contact your administrator.")
    background.add_task(send_email, user.email, "Your password was changed", html_body, text_body)
    return token_response(user)

@router.post("/change-password")
def change_password(body: ChangePasswordIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "Your current password is incorrect.")
    enforce_password_policy(body.new_password)
    user.password_hash = hash_password(body.new_password)
    user.has_local_password = True
    user.token_version = (user.token_version or 0) + 1
    db.commit(); db.refresh(user)
    html_body, text_body = alert_email("Your password was changed", [f"Hi {user.full_name}, your SentinelAI password was changed and other sessions were signed out."],
                                       "If you did not do this, reset your password immediately.")
    background.add_task(send_email, user.email, "Your password was changed", html_body, text_body)
    return token_response(user)

@router.post("/logout-all")
def logout_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.token_version = (user.token_version or 0) + 1; db.commit()
    return {"ok": True}


class PhoneSendIn(BaseModel):
    phone: str = Field(min_length=7, max_length=32)


class PhoneConfirmIn(BaseModel):
    phone: str = Field(min_length=7, max_length=32)
    code: str = Field(min_length=6, max_length=6)


class FirebasePhoneIn(BaseModel):
    id_token: str = Field(min_length=20, max_length=8192)


@router.post("/me/send-email-otp")
def send_current_user_email_otp(background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.email_verified:
        return {"ok": True, "already_verified": True}
    return {"ok": True, **issue_code(db, user, "verify", background)}


@router.post("/me/confirm-email-otp")
def confirm_current_user_email_otp(body: VerifyIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not user.email_verified:
        consume_code(db, user, "verify", body.code)
        user.email_verified = True
        db.commit(); db.refresh(user)
    return {"ok": True, "user": user_payload(user)}


@router.post("/phone/send-otp")
def send_phone_link_otp(body: PhoneSendIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    norm = normalise_phone(body.phone)
    _ensure_phone_available(db, norm, user.id)
    return {"ok": True, "phone": norm, **issue_code(db, user, "phone", background)}


@router.post("/phone/confirm-otp")
def confirm_phone_link_otp(body: PhoneConfirmIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    norm = normalise_phone(body.phone)
    _ensure_phone_available(db, norm, user.id)
    consume_code(db, user, "phone", body.code)
    user.verified_phone = norm
    user.phone_verified = True
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id); db.add(profile)
    profile.phone = norm
    db.commit(); db.refresh(user)
    html_body, text_body = alert_email(
        "Phone number verified & linked",
        [f"Hi {user.full_name}, phone number {norm} has been verified and linked to your SentinelAI email ({user.email})."],
    )
    background.add_task(send_email, user.email, "Phone number verified", html_body, text_body)
    return {"ok": True, "user": user_payload(user)}


@router.post("/phone/verify-firebase")
def verify_phone_with_firebase(body: FirebasePhoneIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.firebase_api_key:
        raise HTTPException(400, "Firebase Phone SMS is not configured on the server.")
    try:
        resp = httpx.post(
            f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={settings.firebase_api_key}",
            json={"idToken": body.id_token},
            timeout=15.0,
        )
        data = resp.json()
        users_list = data.get("users") or []
        phone_number = users_list[0].get("phoneNumber") if users_list else ""
    except Exception:
        phone_number = ""
    if not phone_number:
        raise HTTPException(400, "Could not verify Firebase SMS phone token. Retry SMS verification.")
    norm = normalise_phone(phone_number)
    _ensure_phone_available(db, norm, user.id)
    user.verified_phone = norm
    user.phone_verified = True
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id); db.add(profile)
    profile.phone = norm
    db.commit(); db.refresh(user)
    html_body, text_body = alert_email(
        "Phone number SMS verified",
        [f"Hi {user.full_name}, phone number {norm} was verified via SMS OTP and linked to your SentinelAI email ({user.email})."],
    )
    background.add_task(send_email, user.email, "Phone number SMS verified", html_body, text_body)
    return {"ok": True, "user": user_payload(user)}


class GoogleSignInIn(BaseModel):
    id_token: str = Field(min_length=20, max_length=12000)
    device_id: str = Field(default="", max_length=128)
    device_label: str = Field(default="", max_length=120)


class PhoneLoginSendIn(BaseModel):
    phone: str = Field(min_length=7, max_length=32)


class PhoneLoginConfirmIn(BaseModel):
    phone: str = Field(min_length=7, max_length=32)
    code: str = Field(min_length=6, max_length=6)


class PhoneLoginFirebaseIn(BaseModel):
    id_token: str = Field(min_length=20, max_length=12000)


class BiometricRegisterIn(BaseModel):
    device_id: str = Field(min_length=6, max_length=128)
    device_label: str = Field(default="Trusted Device", max_length=120)
    kind: str = Field(default="android_keystore", max_length=32)
    credential_id: str = Field(default="", max_length=255)


class BiometricLoginIn(BaseModel):
    device_id: str = Field(min_length=6, max_length=128)
    biometric_token: str = Field(min_length=12, max_length=256)
    credential_id: str = Field(default="", max_length=255)


def _trusted_list(raw: str) -> list[str]:
    return [x.strip() for x in (raw or "").split(",") if x.strip()]


def trust_device_id(db: Session, user: User, device_id: str | None) -> None:
    """Add a verified device_id (e.g. after valid Master Security PIN verification) to the user's trusted devices."""
    clean = (device_id or "").strip()[:128]
    if not clean:
        return
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id, trusted_device_id=clean)
        db.add(profile)
        db.flush()
        return
    trusted = _trusted_list(profile.trusted_device_id)
    if clean not in trusted:
        trusted.append(clean)
        profile.trusted_device_id = ",".join(trusted[-12:])[:255]
        db.flush()


def require_trusted_device_for_profile_edit(db: Session, user: User, device_id: str | None) -> None:
    if not device_id:
        return
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile or not (profile.trusted_device_id or "").strip():
        return
    if device_id.strip() not in _trusted_list(profile.trusted_device_id):
        raise HTTPException(
            403,
            detail={
                "code": "new_device_otp_required",
                "message": "New untrusted device detected — confirm the 6-digit Email OTP to edit your Owner profile or face.",
            },
        )


def _record_trusted_device_login(db: Session, user: User, device_id: str, device_label: str, method: str, background: BackgroundTasks) -> None:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
        db.commit()
        db.refresh(profile)
    trusted = _trusted_list(profile.trusted_device_id)
    if device_id and not trusted:
        profile.trusted_device_id = device_id[:128]
        db.commit()
    elif device_id and device_id not in trusted:
        html_body, text_body = alert_email(
            "New device signed into SentinelAI",
            [
                f"Hi {user.full_name}, your SentinelAI account was accessed from a new device ({device_label or 'Unknown device'}) using {method}.",
                "If this was not you, tap Sign out all devices in Settings immediately.",
            ],
        )
        background.add_task(send_email, user.email, "New device sign-in alert", html_body, text_body)


@router.post("/google")
def sign_in_with_google(body: GoogleSignInIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.firebase_api_key:
        raise HTTPException(400, "Firebase Google Sign-In is not configured on the server.")
    try:
        resp = httpx.post(
            f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={settings.firebase_api_key}",
            json={"idToken": body.id_token},
            timeout=15.0,
        )
        data = resp.json()
        users_list = data.get("users") or []
        fb_user = users_list[0] if users_list else {}
    except Exception:
        fb_user = {}
    email_raw = (fb_user.get("email") or "").strip().lower()
    if not email_raw:
        raise HTTPException(401, "Google sign-in could not be verified. Check Firebase Google Sign-In provider and retry.")
    email = normalise_email(email_raw, strict=False)
    display_name = (fb_user.get("displayName") or email.split("@", 1)[0]).strip()[:120]
    user = find_user(db, email)
    if user:
        if not user.is_active:
            raise HTTPException(403, "This account has been suspended by an administrator.")
        user.email_verified = True
        user.failed_logins = 0
        user.locked_until = None
        user.last_login_at = now()
        db.commit()
        db.refresh(user)
    else:
        is_first_user = db.scalar(select(func.count(User.id))) == 0
        is_admin = email in settings.admin_email_list or (is_first_user and not settings.admin_email_list)
        random_pw = secrets.token_urlsafe(24) + "A1!"
        user = User(
            email=email,
            full_name=display_name or "Guardian User",
            password_hash=hash_password(random_pw),
            is_admin=is_admin,
            email_verified=True,
            has_local_password=False,
            is_active=True,
            failed_logins=0,
            token_version=0,
            last_login_at=now(),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        seed_workspace(db, user)
        html_body, text_body = alert_email(
            "Welcome to SentinelAI (Google Sign-In)",
            [f"Hi {user.full_name}, your SentinelAI account is ready and linked to your verified Google account ({email})."],
        )
        background.add_task(send_email, user.email, "Welcome to SentinelAI", html_body, text_body)
    _record_trusted_device_login(db, user, body.device_id, body.device_label, "Google Account Picker", background)
    return token_response(user)


@router.post("/phone/login/firebase")
def login_with_firebase_phone(body: PhoneLoginFirebaseIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.firebase_api_key:
        raise HTTPException(400, "Firebase Phone SMS is not configured on the server.")
    try:
        resp = httpx.post(
            f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={settings.firebase_api_key}",
            json={"idToken": body.id_token},
            timeout=15.0,
        )
        data = resp.json()
        users_list = data.get("users") or []
        phone_number = users_list[0].get("phoneNumber") if users_list else ""
    except Exception:
        phone_number = ""
    if not phone_number:
        raise HTTPException(401, "Could not verify phone SMS token.")
    norm = normalise_phone(phone_number)
    user = db.scalar(select(User).where(User.phone_verified == True, User.verified_phone == norm))  # noqa: E712
    if not user:
        raise HTTPException(404, f"No verified SentinelAI account is linked to {norm}. Sign in with Google or Email first, then link this number.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended by an administrator.")
    user.last_login_at = now()
    db.commit()
    db.refresh(user)
    return token_response(user)


@router.post("/phone/login/send-otp")
def send_phone_login_otp(body: PhoneLoginSendIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    norm = normalise_phone(body.phone)
    user = db.scalar(select(User).where(User.phone_verified == True, User.verified_phone == norm))  # noqa: E712
    if not user:
        raise HTTPException(404, f"No SentinelAI account is linked to {norm}. Sign in with Email or Google first.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended.")
    masked_email = user.email[:2] + "***@" + user.email.split("@", 1)[1] if "@" in user.email else user.email
    return {"ok": True, "phone": norm, "masked_email": masked_email, **issue_code(db, user, "phone", background)}


@router.post("/phone/login/confirm-otp")
def confirm_phone_login_otp(body: PhoneLoginConfirmIn, db: Session = Depends(get_db)):
    norm = normalise_phone(body.phone)
    user = db.scalar(select(User).where(User.phone_verified == True, User.verified_phone == norm))  # noqa: E712
    if not user:
        raise HTTPException(404, "No verified SentinelAI account matches that phone number.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended.")
    consume_code(db, user, "phone", body.code)
    user.last_login_at = now()
    db.commit()
    db.refresh(user)
    return token_response(user)


@router.post("/try-email-otp/send")
def send_try_email_login_otp(body: EmailIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    user = find_user(db, normalise_email(body.email, strict=False))
    if not user:
        raise HTTPException(404, "No SentinelAI account found for this email.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended.")
    return {"ok": True, "email": user.email, **issue_code(db, user, "verify", background)}


@router.post("/try-email-otp/confirm")
def confirm_try_email_login_otp(body: VerifyIn, db: Session = Depends(get_db)):
    user = find_user(db, normalise_email(body.email, strict=False))
    if not user:
        raise HTTPException(404, "No SentinelAI account found for this email.")
    if not user.is_active:
        raise HTTPException(403, "This account has been suspended.")
    consume_code(db, user, "verify", body.code)
    user.email_verified = True
    user.failed_logins = 0
    user.locked_until = None
    user.last_login_at = now()
    db.commit()
    db.refresh(user)
    return token_response(user)


@router.get("/biometric/status")
def biometric_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    creds = db.scalars(select(UserBiometricCredential).where(UserBiometricCredential.user_id == user.id)).all()
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    return {
        "enrolled_devices": len(creds),
        "devices": [{"id": c.id, "device_id": c.device_id, "device_label": c.device_label, "kind": c.kind, "last_used_at": c.last_used_at} for c in creds],
        "biometric_lock_enabled": bool(guard.biometric_lock_enabled) if guard else False,
    }


@router.post("/biometric/register")
def biometric_register(body: BiometricRegisterIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    raw_secret = secrets.token_urlsafe(32)
    cred_id = body.credential_id or f"bio-{user.id}-{secrets.token_hex(8)}"
    existing = db.scalar(
        select(UserBiometricCredential).where(
            UserBiometricCredential.user_id == user.id,
            UserBiometricCredential.device_id == body.device_id,
        )
    )
    if existing:
        existing.secret_hash = hash_password(raw_secret)
        existing.device_label = body.device_label
        existing.kind = body.kind
        existing.credential_id = cred_id
        existing.last_used_at = now()
    else:
        db.add(UserBiometricCredential(
            user_id=user.id,
            device_id=body.device_id,
            device_label=body.device_label,
            kind=body.kind,
            credential_id=cred_id,
            secret_hash=hash_password(raw_secret),
            last_used_at=now(),
        ))
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if profile and not profile.trusted_device_id:
        profile.trusted_device_id = body.device_id[:128]
    db.commit()
    html_body, text_body = alert_email(
        "Fingerprint Sign-In Enabled",
        [f"Hi {user.full_name}, hardware fingerprint sign-in was registered on {body.device_label}."],
    )
    background.add_task(send_email, user.email, "Fingerprint Sign-In Enabled", html_body, text_body)
    return {"ok": True, "credential_id": cred_id, "biometric_token": raw_secret}


@router.post("/biometric/login")
def biometric_login(body: BiometricLoginIn, db: Session = Depends(get_db)):
    creds = db.scalars(
        select(UserBiometricCredential).where(UserBiometricCredential.device_id == body.device_id)
    ).all()
    matched: UserBiometricCredential | None = None
    for c in creds:
        if body.credential_id and c.credential_id != body.credential_id:
            continue
        if verify_password(body.biometric_token, c.secret_hash):
            matched = c
            break
    if not matched:
        raise HTTPException(401, "Fingerprint credential was revoked or invalid on this device. Sign in with password or Google once to re-link.")
    user = db.get(User, matched.user_id)
    if not user or not user.is_active:
        raise HTTPException(403, "This account is not active.")
    matched.last_used_at = now()
    user.last_login_at = now()
    db.commit()
    db.refresh(user)
    return token_response(user)


@router.post("/biometric/verify-action")
def biometric_verify_action(body: BiometricLoginIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    cred = db.scalar(
        select(UserBiometricCredential).where(
            UserBiometricCredential.user_id == user.id,
            UserBiometricCredential.device_id == body.device_id,
        )
    )
    if not cred or not verify_password(body.biometric_token, cred.secret_hash):
        raise HTTPException(401, "Fingerprint verification failed for this account.")
    cred.last_used_at = now()
    db.commit()
    return {"ok": True, "verified": True}


@router.delete("/biometric")
def biometric_revoke(device_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(UserBiometricCredential).where(UserBiometricCredential.user_id == user.id)).all()
    removed = 0
    for row in rows:
        if device_id and row.device_id != device_id:
            continue
        db.delete(row)
        removed += 1
    if not device_id or removed == len(rows):
        guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
        if guard:
            guard.biometric_lock_enabled = False
    db.commit()
    return {"ok": True, "removed": removed}


class TrustDeviceOtpIn(BaseModel):
    device_id: str = Field(min_length=6, max_length=128)
    code: str = Field(min_length=6, max_length=6)


@router.post("/trust-device/send-otp")
def send_trust_device_otp(background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"ok": True, "email": user.email, **issue_code(db, user, "verify", background)}


@router.post("/trust-device/confirm-otp")
def confirm_trust_device_otp(body: TrustDeviceOtpIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    consume_code(db, user, "verify", body.code)
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    trusted = _trusted_list(profile.trusted_device_id)
    did = body.device_id.strip()
    if did not in trusted:
        trusted = (trusted + [did])[-3:]
        joined = ",".join(trusted)
        while len(joined) > 128 and len(trusted) > 1:
            trusted = trusted[1:]
            joined = ",".join(trusted)
        profile.trusted_device_id = joined[:128]
    db.commit()
    return {"ok": True, "trusted": True}
