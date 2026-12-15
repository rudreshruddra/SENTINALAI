import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.api.auth import require_trusted_device_for_profile_edit, trust_device_id
from app.core.config import BACKEND_DIR, get_settings
from app.core.security import current_user, hash_password, verify_password
from app.database import get_db
from app.models import AccessGrant, AccessLog, Geofence, GuardSettings, IntrusionIncident, TrustedContact, UnknownPerson, User, UserBiometricCredential, UserProfile
from app.services.face import check_face_readability, check_liveness_pair, compute_face_signature, face_similarity, is_same_face, is_sface_available, match_face_gallery, parse_face_bbox, parse_landmark2d_vector, parse_landmark_vector, stamp_geotag_on_image
from app.services.notify import record_event
from app.services.vault import delete_vault_blob, read_vault_blob, save_vault_blob

ALLOWED_ALARM_SOUNDS = {"classic_siren", "tactical_chime", "strobe_pulse", "deep_klaxon", "silent_vibrate"}


def _require_holder_role(x_zolguard_role: str | None) -> None:
    """Enforce Holder vs Accessed Person (Guest) separation on privileged configuration/vault mutations."""
    if (x_zolguard_role or "").strip().lower() == "guest":
        raise HTTPException(403, "Restricted action: Accessed Guest sessions cannot modify Primary Holder security settings, PINs, or evidence vaults.")

router = APIRouter(prefix="/guard", tags=["Device Guard"])
STREAK_RESET_MINUTES = 30
MAX_EVIDENCE_BYTES = 30_000_000
EVIDENCE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/webm": "webm", "video/mp4": "mp4"}


class PinIn(BaseModel):
    password: str | None = Field(default=None, max_length=128)
    current_pin: str | None = Field(default=None, max_length=8)
    pin: str = Field(min_length=4, max_length=8)

class VerifyMasterPinIn(BaseModel):
    pin: str = Field(min_length=4, max_length=8)

class PasswordConfirmIn(BaseModel):
    password: str = Field(min_length=1, max_length=128)

class GuardSettingsIn(BaseModel):
    enabled: bool
    photo_after: int = Field(ge=1, le=10)
    video_after: int = Field(ge=1, le=15)
    alarm_after: int = Field(ge=1, le=20)
    video_seconds: int = Field(ge=3, le=20)
    alarm_enabled: bool = True
    email_alerts: bool = True
    lock_on_open: bool = True
    lock_on_move: bool = True
    move_range_meters: int = Field(default=200, ge=25, le=50000)
    screen_record_enabled: bool = False
    biometric_lock_enabled: bool = False
    alarm_sound: str = Field(default="classic_siren", max_length=32)
    stealth_non_owner: bool = True
    password: str | None = Field(default=None, max_length=128)
    master_pin: str | None = Field(default=None, max_length=8)

class GrantIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    relationship: str = Field(default="", max_length=80)
    pin: str = Field(min_length=4, max_length=8)
    expires_hours: int | None = Field(default=None, ge=1, le=24 * 365)
    face_path: str = Field(default="", max_length=255)

class UnlockIn(BaseModel):
    pin: str = Field(min_length=1, max_length=8)
    device_label: str = Field(default="", max_length=160)

class LogActivityIn(BaseModel):
    page: str = Field(min_length=1, max_length=80)
    action: str = Field(min_length=1, max_length=200)
    ended: bool = False

class AnchorIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy_meters: int = Field(default=0, ge=0, le=100000)
    label: str = Field(default="Safe Anchor", max_length=120)

class LocationGuardIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    log_id: int | None = None
    actor: str = Field(default="", max_length=120)

class IncidentNoteIn(BaseModel):
    attempts: int = Field(ge=1, le=50)
    device_label: str = Field(default="", max_length=160)
    reason: str = Field(default="Camera unavailable", max_length=200)
    alarm: bool = False

class QuickHandoffIn(BaseModel):
    duration_minutes: int = Field(default=15, ge=1, le=240)
    range_meters: int = Field(default=150, ge=25, le=50000)
    device_label: str = Field(default="", max_length=160)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    accuracy_meters: int = Field(default=0, ge=0, le=100000)


def now() -> datetime: return datetime.now(timezone.utc)
def aware(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=timezone.utc) if value is not None and value.tzinfo is None else value

def require_digits(pin: str) -> str:
    if not re.fullmatch(r"\d{4,8}", pin):
        raise HTTPException(422, "PIN must be 4 to 8 digits.")
    return pin

def guard_for(db: Session, user: User) -> GuardSettings:
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    if not guard:
        guard = GuardSettings(user_id=user.id); db.add(guard); db.commit(); db.refresh(guard)
    return guard

def active_grants(db: Session, user: User) -> list[AccessGrant]:
    grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all()  # noqa: E712
    return [grant for grant in grants if not grant.expires_at or aware(grant.expires_at) > now()]

def guard_payload(guard: GuardSettings) -> dict:
    return {"configured": bool(guard.pin_hash), "duress_configured": bool(guard.duress_pin_hash), "owner_face_path": guard.owner_face_path or "",
            "enabled": guard.enabled, "photo_after": guard.photo_after, "video_after": guard.video_after,
            "alarm_after": guard.alarm_after, "video_seconds": guard.video_seconds, "alarm_enabled": guard.alarm_enabled,
            "email_alerts": guard.email_alerts, "lock_on_open": guard.lock_on_open, "lock_on_move": bool(guard.lock_on_move),
            "move_range_meters": guard.move_range_meters or 200, "anchor_lat": guard.anchor_lat or "", "anchor_lon": guard.anchor_lon or "",
            "anchor_accuracy": guard.anchor_accuracy or 0, "anchor_label": guard.anchor_label or "",
            "anchor_updated_at": guard.anchor_updated_at, "screen_record_enabled": bool(guard.screen_record_enabled),
            "biometric_lock_enabled": bool(guard.biometric_lock_enabled),
            "alarm_sound": (guard.alarm_sound or "classic_siren") if (guard.alarm_sound or "") in ALLOWED_ALARM_SOUNDS else "classic_siren",
            "stealth_non_owner": bool(guard.stealth_non_owner),
            "failed_streak": guard.failed_streak}

def _check_not_owner_or_duplicate_face(db: Session, user: User, sig: str, *, exclude_grant_id: int | None = None) -> None:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if profile and match_face_gallery(sig, profile.face_signatures_json or "", profile.face_signature or "") >= 0.60:
        raise HTTPException(409, "Security conflict: This face matches the Owner/Admin face. An accessed user cannot have the same face as the Admin.")
    for admin_prof in db.scalars(select(UserProfile).join(User, User.id == UserProfile.user_id).where(User.is_admin == True)).all():  # noqa: E712
        if match_face_gallery(sig, admin_prof.face_signatures_json or "", admin_prof.face_signature or "") >= 0.60:
            raise HTTPException(409, "Security conflict: This face matches an Administrator face. Use the accessed person's own live face.")
    for other in db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all():  # noqa: E712
        if exclude_grant_id and other.id == exclude_grant_id:
            continue
        if other.face_signature and is_same_face(sig, other.face_signature):
            raise HTTPException(409, f"This face is already assigned to '{other.name}'. Each accessed user must have a unique live face.")

def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rlat1, rlon1, rlat2, rlon2 = map(radians, [lat1, lon1, lat2, lon2])
    return 2 * 6_371_000 * asin(sqrt(sin((rlat2 - rlat1) / 2) ** 2 + cos(rlat1) * cos(rlat2) * sin((rlon2 - rlon1) / 2) ** 2))

def incident_payload(item: IntrusionIncident) -> dict:
    return {"id": item.id, "unknown_person_id": item.unknown_person_id, "kind": item.kind, "app_name": item.app_name or "",
            "attempts": item.attempts, "has_evidence": bool(item.evidence_file), "content_type": item.content_type,
            "device_label": item.device_label, "latitude": item.latitude, "longitude": item.longitude, "alarm_triggered": item.alarm_triggered,
            "reviewed": item.reviewed, "created_at": item.created_at}


def _sync_live_gps(db: Session, user: User, lat: str, lon: str) -> None:
    """Persist fresh camera/device GPS coordinates into LiveLocationState so maps & alerts stay exact."""
    lat_s = (lat or "").strip()[:32]
    lon_s = (lon or "").strip()[:32]
    if not lat_s or not lon_s:
        return
    try:
        lat_f, lon_f = float(lat_s), float(lon_s)
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
            return
        if abs(lat_f) < 1e-6 and abs(lon_f) < 1e-6:
            return
    except Exception:
        return
    from app.models import LiveLocationState
    live = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    if not live:
        live = LiveLocationState(user_id=user.id, latitude=lat_s, longitude=lon_s, updated_at=now())
        db.add(live)
    else:
        live.latitude = lat_s
        live.longitude = lon_s
        live.updated_at = now()


def _best_gps_for_user(db: Session, user: User, lat: str, lon: str) -> tuple[str, str]:
    lat_s = (lat or "").strip()[:32]
    lon_s = (lon or "").strip()[:32]
    if lat_s and lon_s:
        _sync_live_gps(db, user, lat_s, lon_s)
        return lat_s, lon_s
    from app.models import LiveLocationState
    live = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    if live and live.latitude and live.longitude:
        return str(live.latitude)[:32], str(live.longitude)[:32]
    guard = guard_for(db, user)
    if guard.anchor_lat and guard.anchor_lon:
        return str(guard.anchor_lat)[:32], str(guard.anchor_lon)[:32]
    return "", ""


def _is_sig_v4(raw_sig: str) -> bool:
    if not raw_sig:
        return False
    try:
        return json.loads(raw_sig).get("v") == 4
    except Exception:
        return False


def _has_sface_sig(raw_sig: str) -> bool:
    if not raw_sig:
        return False
    try:
        obj = json.loads(raw_sig)
        return obj.get("v") == 4 and isinstance(obj.get("sface"), list) and len(obj["sface"]) == 128
    except Exception:
        return False


def _read_owner_photo_bytes(db: Session, rel_path: str) -> bytes | None:
    if not rel_path:
        return None
    found = read_vault_blob(db, rel_path)
    if found:
        return found[0]
    p = BACKEND_DIR / rel_path.lstrip("/")
    if p.exists():
        try:
            return p.read_bytes()
        except OSError:
            return None
    return None


def _ensure_v4_owner_signatures(db: Session, user: User, profile: UserProfile) -> None:
    """Lazily upgrade Owner face signatures to OpenCV YuNet+SFace neural v4 using saved Vault/Profile photos."""
    if not profile:
        return
    need_v4 = not _is_sig_v4(profile.face_signature or "")
    need_sface = is_sface_available() and not _has_sface_sig(profile.face_signature or "")
    if not need_v4 and not need_sface:
        return

    old_sigs: list[str] = []
    try:
        parsed = json.loads(profile.face_signatures_json or "[]")
        if isinstance(parsed, list):
            old_sigs = [s for s in parsed if isinstance(s, str)]
    except Exception:
        old_sigs = []
    if not old_sigs and profile.face_signature:
        old_sigs = [profile.face_signature]

    new_sigs: list[str] = []
    seen_shas: set[str] = set()

    def _append_sig(sig: str) -> None:
        if not _is_sig_v4(sig):
            return
        try:
            sha = json.loads(sig).get("sha") or sig[:48]
        except Exception:
            sha = sig[:48]
        if sha not in seen_shas:
            seen_shas.add(sha)
            new_sigs.append(sig)

    # 1. Recompute from all saved 5-angle Vault photos
    for idx in range(8):
        found = read_vault_blob(db, f"owner-angle:{user.id}:{idx}")
        if not found:
            continue
        lm_vec = None
        lm2d_vec = None
        if idx < len(old_sigs):
            try:
                old_obj = json.loads(old_sigs[idx])
                if isinstance(old_obj.get("lm"), list):
                    lm_vec = old_obj["lm"]
                if isinstance(old_obj.get("lm2d"), list):
                    lm2d_vec = old_obj["lm2d"]
            except Exception:
                pass
        _append_sig(compute_face_signature(found[0], lm_vec, lm2d_vec=lm2d_vec))

    # 2. Always include Profile avatar_path and Guard owner_face_path so Profile photo ALWAYS matches Owner
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    candidate_paths = []
    if profile.avatar_path:
        candidate_paths.append(profile.avatar_path)
    if guard and guard.owner_face_path and guard.owner_face_path not in candidate_paths:
        candidate_paths.append(guard.owner_face_path)
    for rel_path in candidate_paths:
        photo_bytes = _read_owner_photo_bytes(db, rel_path)
        if not photo_bytes:
            continue
        lm_vec = None
        try:
            old_obj = json.loads(profile.face_signature or "{}")
            if isinstance(old_obj.get("lm"), list):
                lm_vec = old_obj["lm"]
        except Exception:
            pass
        _append_sig(compute_face_signature(photo_bytes, lm_vec))

    # Prioritize SFace-enabled signatures at the front; avoid rewriting if only synthetic non-face v4 existed
    if new_sigs:
        sface_sigs = [s for s in new_sigs if _has_sface_sig(s)]
        if sface_sigs:
            ordered = (sface_sigs + [s for s in new_sigs if s not in sface_sigs])[:8]
            profile.face_signature = ordered[0]
            profile.face_signatures_json = json.dumps(ordered)
            db.commit()
        elif need_v4:
            profile.face_signature = new_sigs[0]
            profile.face_signatures_json = json.dumps(new_sigs[:8])
            db.commit()


def _authorized_face_match(db: Session, user: User, captured_sig: str) -> tuple[str | None, float]:
    """Returns ('Owner' or grant name, best_owner_score) if the face matches an allowed user."""
    if not captured_sig:
        return None, 0.0
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if profile:
        _ensure_v4_owner_signatures(db, user, profile)
    owner_score = (
        match_face_gallery(captured_sig, profile.face_signatures_json or "", profile.face_signature or "")
        if profile
        else 0.0
    )
    if owner_score >= 0.56:
        return "Owner", owner_score
    for grant in active_grants(db, user):
        if grant.face_signature and face_similarity(captured_sig, grant.face_signature) >= 0.60:
            return grant.name, owner_score
    return None, owner_score


def match_or_create_unknown_person(
    db: Session,
    user: User,
    image_bytes: bytes,
    sample_filename: str,
) -> UnknownPerson:
    """Compare face against all previously seen Unknown Users for this owner,
    returning the existing folder if seen before (even days later or out-of-order),
    or creating Unknown User N if new."""
    sig = compute_face_signature(image_bytes)
    existing = db.scalars(
        select(UnknownPerson).where(UnknownPerson.user_id == user.id).order_by(UnknownPerson.id.asc())
    ).all()
    best_person: UnknownPerson | None = None
    best_score = 0.0
    if sig:
        for person in existing:
            if not person.face_signature:
                continue
            score = face_similarity(sig, person.face_signature)
            if is_same_face(sig, person.face_signature) or score >= 0.46:
                if score >= best_score:
                    best_score = score
                    best_person = person
    if best_person is not None:
        best_person.last_seen_at = now()
        best_person.total_sightings = (best_person.total_sightings or 0) + 1
        old_sample = best_person.sample_photo_file or ""
        old_exists = bool(old_sample) and (
            (Path(get_settings().evidence_dir) / old_sample).exists()
            or read_vault_blob(db, f"evidence:{old_sample}") is not None
        )
        if sample_filename and (not old_sample or not old_exists):
            best_person.sample_photo_file = sample_filename
        db.flush()
        return best_person

    next_index = len(existing) + 1
    existing_labels = {p.label for p in existing}
    while f"Unknown User {next_index}" in existing_labels:
        next_index += 1
    person = UnknownPerson(
        user_id=user.id,
        label=f"Unknown User {next_index}",
        face_signature=sig,
        sample_photo_file=sample_filename,
        total_sightings=1,
        first_seen_at=now(),
        last_seen_at=now(),
    )
    db.add(person)
    db.flush()
    return person

def evidence_path(item: IntrusionIncident) -> Path:
    return Path(get_settings().evidence_dir) / item.evidence_file


def _purge_revoked_locations(db: Session, user: User, guard: GuardSettings) -> bool:
    """Ensure any anchor or geofence tied to a revoked person (with no active grant of the same name) is removed."""
    all_grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id)).all()
    active_names = {
        g.name.strip().lower()
        for g in all_grants
        if g.active and (not g.expires_at or aware(g.expires_at) > now())
    }
    revoked_names = {
        g.name.strip().lower()
        for g in all_grants
        if not g.active and g.name.strip().lower() not in active_names
    }
    if not revoked_names:
        return False
    changed = False
    if guard.anchor_label and guard.anchor_label.strip().lower() in revoked_names:
        guard.anchor_lat = ""
        guard.anchor_lon = ""
        guard.anchor_label = ""
        guard.anchor_accuracy = 0
        guard.anchor_updated_at = None
        guard.updated_at = now()
        changed = True
    for zone in db.scalars(select(Geofence).where(Geofence.user_id == user.id)).all():
        if zone.name.strip().lower() in revoked_names:
            db.delete(zone)
            changed = True
    if changed:
        db.commit()
    return changed


def _enrolled_angles_count(db: Session, user: User) -> int:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        return 0
    try:
        items = json.loads(profile.face_signatures_json or "[]")
        if isinstance(items, list) and items:
            return len([x for x in items if isinstance(x, str) and x])
    except Exception:
        pass
    return 1 if profile.face_signature else 0


def _biometric_vault_summary(db: Session, user: User, guard: GuardSettings) -> dict:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    angles: list[dict] = []
    if profile and profile.owner_angles_meta_json:
        try:
            parsed = json.loads(profile.owner_angles_meta_json)
            if isinstance(parsed, list):
                angles = [a for a in parsed if isinstance(a, dict)]
        except Exception:
            angles = []
    has_landmarks = False
    if profile and profile.face_signature:
        try:
            has_landmarks = bool(json.loads(profile.face_signature).get("lm"))
        except Exception:
            has_landmarks = False
    keystore_bound = bool(
        db.scalar(select(UserBiometricCredential.id).where(UserBiometricCredential.user_id == user.id))
    )
    last_enrolled_at = None
    if angles:
        last_enrolled_at = angles[0].get("enrolled_at")
    return {
        "angles": angles,
        "angles_count": _enrolled_angles_count(db, user),
        "has_3d_landmarks": has_landmarks,
        "hardware_keystore_bound": keystore_bound,
        "last_enrolled_at": last_enrolled_at,
        "media_persisted": True,
        "owner_face_path": guard.owner_face_path or "",
    }


@router.get("")
def get_guard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    _purge_revoked_locations(db, user, guard)
    return {
        **guard_payload(guard),
        "grants": len(active_grants(db, user)),
        "enrolled_angles_count": _enrolled_angles_count(db, user),
        "biometric_vault": _biometric_vault_summary(db, user, guard),
    }

def _verify_owner_credential(user: User, guard: GuardSettings, password: str | None, current_pin: str | None) -> bool:
    if password and verify_password(password, user.password_hash):
        return True
    if current_pin and guard.pin_hash and verify_password(current_pin, guard.pin_hash):
        return True
    return False

@router.post("/verify-master-pin")
def verify_master_pin_route(body: VerifyMasterPinIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    if not guard.pin_hash:
        return {"ok": True, "configured": False}
    if not verify_password(body.pin, guard.pin_hash):
        raise HTTPException(401, "Incorrect Master Security PIN.")
    return {"ok": True, "configured": True}

@router.post("/pin")
def set_pin(body: PinIn, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    needs_credential = bool(guard.pin_hash) or bool(getattr(user, "has_local_password", True))
    if needs_credential and not _verify_owner_credential(user, guard, body.password, body.current_pin):
        msg = "Incorrect account password or current Master Security PIN." if guard.pin_hash else "Your account password is incorrect."
        raise HTTPException(400, msg)
    require_digits(body.pin)
    if guard.duress_pin_hash and verify_password(body.pin, guard.duress_pin_hash):
        raise HTTPException(409, "This PIN is currently set as your Duress Trap PIN. Choose a different Master PIN or disable Duress PIN first.")
    if any(verify_password(body.pin, grant.pin_hash) for grant in active_grants(db, user)):
        raise HTTPException(409, "This PIN is already assigned to an Authorized Guest. Choose a different Master PIN.")
    guard.pin_hash = hash_password(body.pin); guard.failed_streak = 0; guard.updated_at = now()
    # Auto-activate full protection as soon as the Master Security PIN is configured
    guard.enabled = True
    guard.lock_on_open = True
    guard.lock_on_move = True
    guard.alarm_enabled = True
    guard.email_alerts = True
    db.commit()
    return guard_payload(guard)

@router.post("/duress-pin")
def set_duress_pin(body: PinIn, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    if not body.password or not verify_password(body.password, user.password_hash):
        raise HTTPException(400, "Your account password is incorrect.")
    require_digits(body.pin)
    if guard.pin_hash and verify_password(body.pin, guard.pin_hash):
        raise HTTPException(409, "Duress PIN must be different from your Master Security PIN.")
    if any(verify_password(body.pin, grant.pin_hash) for grant in active_grants(db, user)):
        raise HTTPException(409, "Duress PIN cannot match an Authorized Guest PIN.")
    guard.duress_pin_hash = hash_password(body.pin); guard.updated_at = now()
    db.commit()
    return guard_payload(guard)

@router.post("/duress-pin/disable")
def disable_duress_pin(body: PasswordConfirmIn, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(400, "Your account password is incorrect.")
    guard.duress_pin_hash = ""; guard.updated_at = now()
    db.commit()
    return guard_payload(guard)

@router.post("/owner-face")
async def upload_owner_face(
    file: UploadFile = File(...),
    landmarks_json: str = Form(""),
    landmarks_2d_json: str = Form(""),
    face_bbox: str = Form(""),
    x_device_id: str | None = Header(default=None),
    x_master_pin: str | None = Header(default=None),
    x_zolguard_role: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    if guard.pin_hash:
        if not x_master_pin or not verify_password(x_master_pin, guard.pin_hash):
            raise HTTPException(403, "Incorrect Master Security PIN. Enter your active Master PIN to save your photo.")
        trust_device_id(db, user, x_device_id)
    else:
        require_trusted_device_for_profile_edit(db, user, x_device_id)
    raw_ct = (file.content_type or "").split(";")[0].strip().lower()
    if raw_ct == "image/jpg":
        raw_ct = "image/jpeg"
    data = await file.read()
    if not data or len(data) > 5_000_000:
        raise HTTPException(413, "Face photo must be under 5 MB.")
    if raw_ct in {"image/jpeg", "image/png", "image/webp"}:
        content_type = raw_ct
    elif raw_ct in {"", "application/octet-stream"}:
        if data[:3] == b"\xff\xd8\xff":
            content_type = "image/jpeg"
        elif data[:8] == b"\x89PNG\r\n\x1a\n":
            content_type = "image/png"
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            content_type = "image/webp"
        else:
            raise HTTPException(415, "Use JPEG, PNG, or WebP images.")
    else:
        raise HTTPException(415, "Use JPEG, PNG, or WebP images.")
    sig = compute_face_signature(
        data,
        parse_landmark_vector(landmarks_json),
        face_bbox=parse_face_bbox(face_bbox),
        lm2d_vec=parse_landmark2d_vector(landmarks_2d_json),
    )
    for grant in db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all():  # noqa: E712
        if grant.face_signature and is_same_face(sig, grant.face_signature):
            raise HTTPException(409, f"Security conflict: This face is already assigned to accessed user '{grant.name}'. Revoke them first or use the Owner's face.")
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[content_type]
    filename = f"owner-{user.id}-{uuid4().hex}.{ext}"
    try:
        faces_dir = BACKEND_DIR / "uploads" / "faces"; faces_dir.mkdir(parents=True, exist_ok=True)
        (faces_dir / filename).write_bytes(data)
    except OSError:
        pass
    face_url = f"/uploads/faces/{filename}"
    save_vault_blob(db, user.id, face_url, data, content_type)
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id); db.add(profile)
    profile.avatar_path = face_url
    profile.face_signature = sig
    try:
        existing_list = json.loads(profile.face_signatures_json or "[]")
        if not isinstance(existing_list, list):
            existing_list = []
    except Exception:
        existing_list = []
    existing_list = ([sig] + [s for s in existing_list if isinstance(s, str) and s and s != sig])[:8]
    profile.face_signatures_json = json.dumps(existing_list)
    guard = guard_for(db, user)
    guard.owner_face_path = face_url
    db.commit()
    return {"owner_face_path": face_url, "enrolled_angles_count": len(existing_list)}


@router.get("/owner-face/angle/{idx}")
def get_owner_angle_image(idx: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if idx < 0 or idx > 7:
        raise HTTPException(404, "Angle not found")
    found = read_vault_blob(db, f"owner-angle:{user.id}:{idx}")
    if not found:
        raise HTTPException(404, "Angle thumbnail not saved")
    data, ct = found
    return Response(content=data, media_type=ct, headers={"Cache-Control": "private, max-age=300"})


@router.post("/owner-face/enroll-pack")
async def enroll_owner_face_pack(
    files: list[UploadFile] = File(...),
    liveness_frame: UploadFile | None = File(None),
    landmarks_json: str = Form("[]"),
    landmarks_2d_json: str = Form("[]"),
    face_bboxes_json: str = Form("[]"),
    angles_meta: str = Form("[]"),
    x_device_id: str | None = Header(default=None),
    x_master_pin: str | None = Header(default=None),
    x_zolguard_role: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """5-Angle + Anti-Spoof Liveness Owner Face Profile Enrollment."""
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    if guard.pin_hash:
        if not x_master_pin or not verify_password(x_master_pin, guard.pin_hash):
            raise HTTPException(403, "Incorrect Master Security PIN. Enter your active Master PIN to save your 5-Angle Profile.")
        trust_device_id(db, user, x_device_id)
    else:
        require_trusted_device_for_profile_edit(db, user, x_device_id)
    if not files or len(files) > 8:
        raise HTTPException(422, "Provide 1 to 8 clear Owner angle captures.")
    raw_frames: list[tuple[bytes, str]] = []
    for f in files:
        ct = (f.content_type or "image/jpeg").split(";")[0].strip().lower()
        if ct not in {"image/jpeg", "image/png", "image/webp"}:
            raise HTTPException(415, "Use JPEG, PNG, or WebP images.")
        data = await f.read()
        if not data or len(data) > 5_000_000:
            raise HTTPException(413, "Each angle image must be under 5 MB.")
        raw_frames.append((data, ct))

    if liveness_frame is not None and raw_frames:
        live_bytes = await liveness_frame.read()
        if live_bytes:
            ok_live, live_reason = check_liveness_pair(raw_frames[-1][0], live_bytes)
            if not ok_live and len(raw_frames) >= 2:
                # Fallback check across multi-angle pose frames (e.g. phone camera had AE lock at step 5)
                ok_pose, _ = check_liveness_pair(raw_frames[0][0], raw_frames[-1][0])
                if ok_pose:
                    ok_live = True
            if not ok_live:
                raise HTTPException(422, live_reason)

    try:
        lm_list = json.loads(landmarks_json or "[]")
        if not isinstance(lm_list, list):
            lm_list = []
    except Exception:
        lm_list = []
    try:
        lm2d_list = json.loads(landmarks_2d_json or "[]")
        if not isinstance(lm2d_list, list):
            lm2d_list = []
    except Exception:
        lm2d_list = []
    try:
        bbox_list = json.loads(face_bboxes_json or "[]")
        if not isinstance(bbox_list, list):
            bbox_list = []
    except Exception:
        bbox_list = []
    try:
        meta_in = json.loads(angles_meta or "[]")
        if not isinstance(meta_in, list):
            meta_in = []
    except Exception:
        meta_in = []

    sigs: list[str] = []
    saved_meta: list[dict] = []
    enrolled_iso = now().isoformat()
    default_labels = ["Front Straight", "Turn Left", "Turn Right", "Chin Up", "Live Liveness", "Extra 1", "Extra 2", "Extra 3"]
    active_user_grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all()  # noqa: E712
    for idx, (data, ct) in enumerate(raw_frames):
        raw_lm = lm_list[idx] if idx < len(lm_list) else None
        lm_vec = [round(float(v), 5) for v in raw_lm] if isinstance(raw_lm, list) and len(raw_lm) >= 12 else None
        raw_lm2d = lm2d_list[idx] if idx < len(lm2d_list) else None
        lm2d_vec = [round(float(v), 5) for v in raw_lm2d] if isinstance(raw_lm2d, list) and len(raw_lm2d) >= 8 else None
        raw_bbox = bbox_list[idx] if idx < len(bbox_list) else None
        bbox_tup = (
            parse_face_bbox(",".join(str(v) for v in raw_bbox))
            if isinstance(raw_bbox, list) and len(raw_bbox) == 4
            else parse_face_bbox(raw_bbox if isinstance(raw_bbox, str) else None)
        )
        sig = compute_face_signature(data, lm_vec, face_bbox=bbox_tup, lm2d_vec=lm2d_vec)
        if not sig:
            continue
        for grant in active_user_grants:
            if grant.face_signature and is_same_face(sig, grant.face_signature):
                raise HTTPException(409, f"Security conflict: One of the captures matches accessed user '{grant.name}'.")
        sigs.append(sig)
        save_vault_blob(db, user.id, f"owner-angle:{user.id}:{len(saved_meta)}", data, ct)
        m_item = meta_in[idx] if idx < len(meta_in) and isinstance(meta_in[idx], dict) else {}
        saved_meta.append({
            "index": len(saved_meta),
            "label": str(m_item.get("label") or default_labels[idx % len(default_labels)])[:40],
            "pose": str(m_item.get("pose") or "")[:64],
            "liveness_verified": bool(m_item.get("liveness_verified", True)),
            "landmark_engine": "mediapipe_3d" if lm_vec else "adaptive_oval",
            "enrolled_at": enrolled_iso,
            "url": f"/api/v1/guard/owner-face/angle/{len(saved_meta)}",
        })

    if not sigs:
        raise HTTPException(422, "Could not extract clear Owner face features. Ensure good front lighting and retry.")

    lead_bytes, lead_ct = raw_frames[0]
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[lead_ct]
    filename = f"owner-{user.id}-{uuid4().hex}.{ext}"
    try:
        faces_dir = BACKEND_DIR / "uploads" / "faces"
        faces_dir.mkdir(parents=True, exist_ok=True)
        (faces_dir / filename).write_bytes(lead_bytes)
    except OSError:
        pass
    face_url = f"/uploads/faces/{filename}"
    save_vault_blob(db, user.id, face_url, lead_bytes, lead_ct)

    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    profile.avatar_path = face_url
    profile.face_signature = sigs[0]
    profile.face_signatures_json = json.dumps(sigs[:8])
    profile.owner_angles_meta_json = json.dumps(saved_meta[:8])
    guard = guard_for(db, user)
    guard.owner_face_path = face_url
    guard.updated_at = now()
    db.commit()
    return {"ok": True, "owner_face_path": face_url, "enrolled_angles_count": len(sigs[:8]), "angles": saved_meta[:8]}


@router.post("/liveness-check")
async def verify_live_pair(
    frame_a: UploadFile = File(...),
    frame_b: UploadFile = File(...),
    user: User = Depends(current_user),
):
    a_bytes = await frame_a.read()
    b_bytes = await frame_b.read()
    ok, message = check_liveness_pair(a_bytes, b_bytes)
    return {"live": ok, "message": message}

@router.put("/settings")
async def update_settings(body: GuardSettingsIn, background: BackgroundTasks, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    if body.enabled and not guard.pin_hash:
        raise HTTPException(409, "Set an owner PIN before enabling Device Guard.")
    if guard.enabled and not body.enabled:
        if not _verify_owner_credential(user, guard, body.password, body.master_pin):
            raise HTTPException(400, "Enter your Master Security PIN or account password to turn Device Guard off.")
    was_enabled = guard.enabled
    for key, value in body.model_dump(exclude={"password", "master_pin"}).items():
        if key == "alarm_sound" and value not in ALLOWED_ALARM_SOUNDS:
            value = "classic_siren"
        setattr(guard, key, value)
    guard.updated_at = now(); db.commit()
    if was_enabled != guard.enabled:
        await record_event(db, user, "Device Guard armed" if guard.enabled else "Device Guard turned off", "low" if guard.enabled else "medium",
                           "Unauthorised access attempts will now be photographed, recorded and reported." if guard.enabled
                           else "Device Guard was disabled with the account password.", background=background, email=not guard.enabled)
    return guard_payload(guard)

@router.post("/anchor")
def set_anchor(body: AnchorIn, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    guard.anchor_lat = str(body.latitude)
    guard.anchor_lon = str(body.longitude)
    guard.anchor_accuracy = body.accuracy_meters
    guard.anchor_label = body.label.strip() or "Safe Anchor"
    guard.anchor_updated_at = now()
    guard.updated_at = now()
    # Sync with Geofence & LiveLocationState so Live Protection and Safety Center stay updated
    zone = db.scalar(select(Geofence).where(Geofence.user_id == user.id, Geofence.name == guard.anchor_label))
    if not zone:
        zone = Geofence(user_id=user.id, name=guard.anchor_label, latitude=guard.anchor_lat, longitude=guard.anchor_lon,
                        radius_meters=guard.move_range_meters or 200, enabled=True)
        db.add(zone)
    else:
        zone.latitude = guard.anchor_lat; zone.longitude = guard.anchor_lon
        zone.radius_meters = guard.move_range_meters or 200; zone.enabled = True
    from app.models import LiveLocationState
    loc = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id)) or LiveLocationState(user_id=user.id, latitude="", longitude="")
    loc.latitude = guard.anchor_lat; loc.longitude = guard.anchor_lon
    loc.accuracy_meters = body.accuracy_meters; loc.outside_zones = ""; loc.updated_at = now()
    db.add(loc)
    db.commit()
    return guard_payload(guard)

@router.delete("/anchor")
def delete_anchor(x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    guard = guard_for(db, user)
    old_label = (guard.anchor_label or "").strip().lower()
    guard.anchor_lat = ""
    guard.anchor_lon = ""
    guard.anchor_label = ""
    guard.anchor_accuracy = 0
    guard.anchor_updated_at = None
    guard.updated_at = now()
    if old_label:
        for zone in db.scalars(select(Geofence).where(Geofence.user_id == user.id)).all():
            if zone.name.strip().lower() == old_label:
                db.delete(zone)
    db.commit()
    return guard_payload(guard)

@router.post("/location-guard")
async def check_location_guard(body: LocationGuardIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    if not guard.enabled or not guard.lock_on_move:
        return {"locked": False, "distance_meters": 0, "allowed_meters": guard.move_range_meters or 200}

    allowed = guard.move_range_meters or 200
    distance = 0.0
    reason = ""

    if guard.anchor_lat and guard.anchor_lon:
        distance = haversine_meters(body.latitude, body.longitude, float(guard.anchor_lat), float(guard.anchor_lon))
        if distance > allowed:
            reason = f"Moved {round(distance)}m from safe anchor (limit {allowed}m)."
    else:
        zones = list(db.scalars(select(Geofence).where(Geofence.user_id == user.id, Geofence.enabled == True)).all())  # noqa: E712
        for zone in zones:
            d = haversine_meters(body.latitude, body.longitude, float(zone.latitude), float(zone.longitude))
            if d > zone.radius_meters:
                distance = d
                allowed = zone.radius_meters
                reason = f"Moved outside '{zone.name}' ({round(d)}m > {zone.radius_meters}m)."
                break

    if not reason:
        return {"locked": False, "distance_meters": round(distance), "allowed_meters": allowed}

    actor_label = body.actor or "Authorised user"
    if body.log_id:
        log = db.get(AccessLog, body.log_id)
        if log and log.user_id == user.id:
            try: actions = json.loads(log.actions_json or "[]")
            except Exception: actions = []
            actions.append({"at": now().isoformat(), "page": "Location Guard", "action": f"AUTO-LOCKED: {reason}"})
            log.actions_json = json.dumps(actions)
            log.ended_at = now()
            db.commit()

    await record_event(
        db, user, "Device locked: moved outside allowed range", "critical",
        f"{actor_label} moved the device to another location. {reason}",
        background=background, email=guard.email_alerts, notify_admins=True,
        action="Device access was automatically locked. Review Device Guard immediately.",
        latitude=str(body.latitude), longitude=str(body.longitude),
    )
    incident = IntrusionIncident(
        user_id=user.id,
        kind="location",
        attempts=1,
        device_label=f"Boundary breach ({actor_label}): {reason}"[:160],
        latitude=str(body.latitude)[:32],
        longitude=str(body.longitude)[:32],
        alarm_triggered=True,
    )
    db.add(incident); db.commit()
    return {"locked": True, "distance_meters": round(distance), "allowed_meters": allowed, "reason": reason, "incident_id": incident.id}

@router.post("/incidents/note")
async def record_incident_note(body: IncidentNoteIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    lat, lon = _best_gps_for_user(db, user, "", "")
    incident = IntrusionIncident(user_id=user.id, kind="attempt", attempts=body.attempts,
                                 device_label=body.device_label[:160], latitude=lat[:32], longitude=lon[:32], alarm_triggered=body.alarm)
    db.add(incident); db.commit(); db.refresh(incident)
    await record_event(db, user, "Intruder attempt recorded", "high",
                       f"{body.attempts} wrong PIN attempts on {body.device_label or 'your device'} ({body.reason}).",
                       background=background, email=guard.email_alerts, notify_admins=True,
                       extra={"incident_id": incident.id}, latitude=lat, longitude=lon)
    return incident_payload(incident)

class PowerEventIn(BaseModel):
    event_type: str = Field(default="shutdown_attempt", max_length=40)
    actor: str = Field(default="Locked / Unverified session", max_length=120)
    device_label: str = Field(default="Protected device", max_length=160)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    battery_percent: int | None = Field(default=None, ge=0, le=100)

@router.post("/power-event")
async def record_power_event(body: PowerEventIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    loc_str = f" at GPS ({body.latitude:.5f}, {body.longitude:.5f})" if body.latitude is not None and body.longitude is not None else ""
    batt_str = f" · Battery {body.battery_percent}%" if body.battery_percent is not None else ""
    title_map = {
        "shutdown_attempt": "Power-off / app exit detected while guarded",
        "boot_resume": "Device restarted — Guard Lock re-engaged",
        "test_shutdown": "Power-off tamper shield test recorded",
        "silent_sos": "Silent SOS activated — live GPS & Guardian alert triggered",
    }
    title = title_map.get(body.event_type, "Device power state alert")
    sev = "medium" if body.event_type == "test_shutdown" else "high"
    lat_val, lon_val = _best_gps_for_user(
        db,
        user,
        str(body.latitude) if body.latitude is not None else "",
        str(body.longitude) if body.longitude is not None else "",
    )
    incident = IntrusionIncident(
        user_id=user.id,
        kind="power",
        attempts=1,
        device_label=f"{body.device_label} ({body.actor}){batt_str}"[:160],
        latitude=lat_val[:32],
        longitude=lon_val[:32],
        alarm_triggered=body.event_type != "test_shutdown",
    )
    db.add(incident); db.commit(); db.refresh(incident)
    await record_event(
        db, user, title, sev,
        f"{body.actor} triggered '{body.event_type}' on {body.device_label}{loc_str}{batt_str}. Last-gasp telemetry preserved.",
        background=background, email=guard.email_alerts, notify_admins=True,
        extra={"incident_id": incident.id, "event_type": body.event_type},
        latitude=lat_val, longitude=lon_val,
    )
    return {"ok": True, "incident_id": incident.id, "event_type": body.event_type, "recorded_at": now().isoformat()}

@router.get("/grants")
def list_grants(user: User = Depends(current_user), db: Session = Depends(get_db)):
    grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id).order_by(AccessGrant.created_at.desc())).all()
    return [{"id": g.id, "name": g.name, "relationship": g.relationship, "face_path": g.face_path,
             "active": g.active and (not g.expires_at or aware(g.expires_at) > now()),
             "expires_at": g.expires_at, "last_used_at": g.last_used_at, "created_at": g.created_at} for g in grants]

@router.post("/grants")
async def add_grant(body: GrantIn, background: BackgroundTasks, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    require_digits(body.pin)
    guard = guard_for(db, user)
    if guard.pin_hash and verify_password(body.pin, guard.pin_hash):
        raise HTTPException(409, "This PIN matches your owner PIN. Give each person a different PIN.")
    if any(verify_password(body.pin, grant.pin_hash) for grant in active_grants(db, user)):
        raise HTTPException(409, "Another person already uses this PIN.")
    if guard.duress_pin_hash and verify_password(body.pin, guard.duress_pin_hash):
        raise HTTPException(409, "This PIN is reserved as your Duress Trap PIN.")
    face_sig = ""
    if body.face_path.strip():
        contact = db.scalar(select(TrustedContact).where(TrustedContact.user_id == user.id, TrustedContact.face_path == body.face_path.strip()))
        if contact and contact.face_signature:
            _check_not_owner_or_duplicate_face(db, user, contact.face_signature)
            face_sig = contact.face_signature
    grant = AccessGrant(user_id=user.id, name=body.name.strip(), relationship=body.relationship.strip(), pin_hash=hash_password(body.pin),
                        face_path=body.face_path.strip(), face_signature=face_sig, expires_at=now() + timedelta(hours=body.expires_hours) if body.expires_hours else None)
    db.add(grant); db.commit(); db.refresh(grant)
    await record_event(db, user, "Device access granted", "low", f"{grant.name} can now unlock this device with a personal PIN"
                       + (f" until {grant.expires_at:%Y-%m-%d %H:%M} UTC." if grant.expires_at else "."), background=background)
    return {"id": grant.id, "name": grant.name, "face_path": grant.face_path}

@router.post("/grants/{grant_id}/face")
async def upload_grant_face(grant_id: int, background: BackgroundTasks, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(415, "Use a JPEG, PNG, or WebP image.")
    data = await file.read()
    if not data or len(data) > 5_000_000:
        raise HTTPException(413, "Face photo must be between 1 byte and 5 MB.")
    sig = compute_face_signature(data)
    try:
        _check_not_owner_or_duplicate_face(db, user, sig, exclude_grant_id=grant.id)
    except HTTPException as exc:
        # Remove the partially created grant if it had no valid face yet so invalid enrollments don't linger
        if not grant.face_path:
            db.delete(grant); db.commit()
        await record_event(db, user, "Duplicate/Admin face rejected on Access Grant", "high",
                           f"Blocked enrolling a duplicate or Admin face onto '{grant.name}'.", background=background, notify_admins=True)
        raise exc
    faces_dir = BACKEND_DIR / "uploads" / "faces"; faces_dir.mkdir(parents=True, exist_ok=True)
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[content_type]
    filename = f"grant-{user.id}-{grant.id}-{uuid4().hex}.{ext}"
    (faces_dir / filename).write_bytes(data)
    grant.face_path = f"/uploads/faces/{filename}"
    save_vault_blob(db, user.id, grant.face_path, data, content_type)
    grant.face_signature = sig
    db.commit()
    return {"face_path": grant.face_path}

@router.delete("/grants/{grant_id}")
async def revoke_grant(grant_id: int, background: BackgroundTasks, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    grant.active = False
    # Also terminate any active access sessions and revoke/remove saved location anchor & geofence for this person
    open_logs = db.scalars(select(AccessLog).where(AccessLog.user_id == user.id, AccessLog.grant_id == grant.id, AccessLog.ended_at == None)).all()  # noqa: E711
    for log in open_logs:
        try: actions = json.loads(log.actions_json or "[]")
        except Exception: actions = []
        actions.append({"at": now().isoformat(), "page": "Evidence & Map", "action": f"REVOKED: {grant.name}'s device and map access terminated by owner"})
        log.actions_json = json.dumps(actions)
        log.ended_at = now()
    db.commit()
    guard = guard_for(db, user)
    _purge_revoked_locations(db, user, guard)
    await record_event(db, user, "Device & map access revoked", "low", f"{grant.name}'s device access and saved location details have been revoked.", background=background)
    return {"ok": True, "grant_id": grant.id, "access_status": "REVOKED", "map_status": "MAP_REVOKED"}

class GrantUpdateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    relationship: str = Field(default="", max_length=80)
    expires_hours: int | None = Field(default=None, ge=0, le=720)

@router.put("/grants/{grant_id}")
async def update_grant(grant_id: int, body: GrantUpdateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    old_name = grant.name
    grant.name = body.name.strip()
    grant.relationship = body.relationship.strip()
    if body.expires_hours is not None:
        grant.expires_at = now() + timedelta(hours=body.expires_hours) if body.expires_hours > 0 else None
    if old_name != grant.name:
        for z in db.scalars(select(Geofence).where(Geofence.user_id == user.id, Geofence.name == old_name)).all():
            z.name = grant.name
        guard = guard_for(db, user)
        if guard.anchor_label == old_name:
            guard.anchor_label = grant.name
    db.commit()
    return {"ok": True, "id": grant.id, "name": grant.name, "relationship": grant.relationship, "expires_at": grant.expires_at}

@router.post("/grants/{grant_id}/reactivate")
async def reactivate_grant(grant_id: int, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    grant.active = True
    if grant.expires_at and aware(grant.expires_at) <= now():
        grant.expires_at = now() + timedelta(hours=24)
    db.commit()
    await record_event(db, user, "Device access restored", "low", f"Restored device access for {grant.name}.", background=background)
    return {"ok": True, "id": grant.id, "active": True, "expires_at": grant.expires_at}

@router.delete("/grants/{grant_id}/purge")
async def purge_grant(grant_id: int, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    name = grant.name
    grant.active = False
    db.commit()
    guard = guard_for(db, user)
    _purge_revoked_locations(db, user, guard)
    db.delete(grant)
    db.commit()
    await record_event(db, user, "Access grant deleted", "low", f"Permanently removed {name} and cleared their saved venue/location records.", background=background)
    return {"ok": True, "deleted": True, "name": name}

@router.post("/quick-handoff")
async def start_quick_handoff(body: QuickHandoffIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import LiveLocationState
    guard = guard_for(db, user)
    existing_quick = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.relationship == "Quick Hand-Off")).all()
    guest_name = f"Quick Guest #{len(existing_quick) + 1}"
    expires_at = now() + timedelta(minutes=body.duration_minutes)
    random_pin = str(secrets.randbelow(900_000) + 100_000)

    grant = AccessGrant(
        user_id=user.id,
        name=guest_name,
        relationship="Quick Hand-Off",
        pin_hash=hash_password(random_pin),
        face_path="",
        face_signature="",
        expires_at=expires_at,
        active=True,
        last_used_at=now(),
    )
    db.add(grant)
    db.flush()

    anchor_set = False
    if body.latitude is not None and body.longitude is not None:
        guard.anchor_lat = str(body.latitude)
        guard.anchor_lon = str(body.longitude)
        guard.anchor_accuracy = body.accuracy_meters
        guard.anchor_label = guest_name
        guard.move_range_meters = body.range_meters
        guard.lock_on_move = True
        guard.anchor_updated_at = now()
        guard.updated_at = now()
        zone = Geofence(
            user_id=user.id,
            name=guest_name,
            latitude=str(body.latitude),
            longitude=str(body.longitude),
            radius_meters=body.range_meters,
            enabled=True,
        )
        db.add(zone)
        loc = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id)) or LiveLocationState(user_id=user.id, latitude="", longitude="")
        loc.latitude = str(body.latitude)
        loc.longitude = str(body.longitude)
        loc.accuracy_meters = body.accuracy_meters
        loc.outside_zones = ""
        loc.updated_at = now()
        db.add(loc)
        anchor_set = True

    label = body.device_label or "This device"
    log = AccessLog(
        user_id=user.id,
        grant_id=grant.id,
        actor=guest_name,
        outcome="granted",
        device_label=label,
        actions_json=json.dumps([
            {
                "at": now().isoformat(),
                "page": "Quick Hand-Off",
                "action": f"Started {body.duration_minutes}-min Quick Hand-Off (auto-face + {body.range_meters}m boundary)",
            }
        ]),
    )
    db.add(log)
    db.commit()
    db.refresh(log)

    await record_event(
        db,
        user,
        "Quick Hand-Off started",
        "low",
        f"{guest_name} granted {body.duration_minutes} min temporary access"
        + (f" locked within {body.range_meters}m of your current GPS." if anchor_set else "."),
        background=background,
    )
    return {
        "grant_id": grant.id,
        "log_id": log.id,
        "actor": guest_name,
        "expires_at": expires_at.isoformat(),
        "duration_minutes": body.duration_minutes,
        "range_meters": body.range_meters,
        "anchor_set": anchor_set,
    }

@router.post("/quick-handoff/{grant_id}/end")
async def end_quick_handoff(grant_id: int, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id:
        raise HTTPException(404, "Quick Hand-Off session not found")
    grant.active = False
    open_logs = db.scalars(select(AccessLog).where(AccessLog.user_id == user.id, AccessLog.grant_id == grant.id, AccessLog.ended_at == None)).all()  # noqa: E711
    for log in open_logs:
        try: actions = json.loads(log.actions_json or "[]")
        except Exception: actions = []
        actions.append({"at": now().isoformat(), "page": "Quick Hand-Off", "action": f"Quick Hand-Off ended — {grant.name} revoked & device locked"})
        log.actions_json = json.dumps(actions)
        log.ended_at = now()
    db.commit()
    guard = guard_for(db, user)
    _purge_revoked_locations(db, user, guard)
    await record_event(
        db,
        user,
        "Quick Hand-Off ended & revoked",
        "low",
        f"{grant.name}'s temporary hand-off expired or ended. Access and saved GPS boundary were revoked.",
        background=background,
    )
    return {"ok": True, "grant_id": grant.id, "access_status": "REVOKED", "map_status": "MAP_REVOKED"}

@router.get("/map-status")
def map_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import LiveLocationState
    guard = guard_for(db, user)
    _purge_revoked_locations(db, user, guard)
    loc = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    zones = db.scalars(select(Geofence).where(Geofence.user_id == user.id).order_by(Geofence.id.desc())).all()
    grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id).order_by(AccessGrant.created_at.desc())).all()
    logs = db.scalars(select(AccessLog).where(AccessLog.user_id == user.id).order_by(AccessLog.created_at.desc()).limit(200)).all()
    incidents = db.scalars(select(IntrusionIncident).where(IntrusionIncident.user_id == user.id).order_by(IntrusionIncident.created_at.desc()).limit(100)).all()

    latest_log_by_grant: dict[int, AccessLog] = {}
    for lg in logs:
        if lg.grant_id and lg.grant_id not in latest_log_by_grant:
            latest_log_by_grant[lg.grant_id] = lg

    has_anchor = bool(guard.anchor_lat and guard.anchor_lon)
    people = []
    for g in grants:
        is_expired = bool(g.expires_at and aware(g.expires_at) <= now())
        if not g.active:
            access_status = "REVOKED"
            map_st = "MAP_REVOKED"
            allowed_radius = 0
        elif is_expired:
            access_status = "EXPIRED"
            map_st = "MAP_EXPIRED"
            allowed_radius = 0
        else:
            access_status = "ACTIVE"
            map_st = "MAP_ACTIVE" if has_anchor else "AWAITING_ANCHOR"
            allowed_radius = guard.move_range_meters or 200

        last_log = latest_log_by_grant.get(g.id)
        last_action = ""
        if last_log:
            try:
                acts = json.loads(last_log.actions_json or "[]")
                if acts:
                    last_action = f"{acts[-1].get('page', '')}: {acts[-1].get('action', '')}".strip(": ")
            except Exception:
                last_action = ""

        people.append({
            "id": g.id,
            "name": g.name,
            "relationship": g.relationship,
            "face_path": g.face_path,
            "access_status": access_status,
            "map_status": map_st,
            "allowed_radius_meters": allowed_radius,
            "anchor_lat": guard.anchor_lat if access_status == "ACTIVE" else "",
            "anchor_lon": guard.anchor_lon if access_status == "ACTIVE" else "",
            "expires_at": g.expires_at,
            "last_used_at": g.last_used_at,
            "created_at": g.created_at,
            "last_action": last_action,
            "session_active": bool(last_log and last_log.ended_at is None and access_status == "ACTIVE"),
        })

    return {
        "anchor": {
            "configured": has_anchor,
            "label": guard.anchor_label or "Safe Anchor",
            "latitude": guard.anchor_lat or "",
            "longitude": guard.anchor_lon or "",
            "accuracy_meters": guard.anchor_accuracy or 0,
            "radius_meters": guard.move_range_meters or 200,
            "lock_on_move": bool(guard.lock_on_move),
            "updated_at": guard.anchor_updated_at,
        },
        "live_location": {
            "latitude": loc.latitude if loc else "",
            "longitude": loc.longitude if loc else "",
            "accuracy_meters": loc.accuracy_meters if loc else 0,
            "outside_zones": [z for z in (loc.outside_zones.split(",") if loc and loc.outside_zones else []) if z],
            "updated_at": loc.updated_at if loc else None,
        },
        "geofences": [
            {"id": z.id, "name": z.name, "latitude": z.latitude, "longitude": z.longitude, "radius_meters": z.radius_meters, "enabled": z.enabled}
            for z in zones
        ],
        "people": people,
        "incident_pins": [
            incident_payload(inc) for inc in incidents if inc.latitude and inc.longitude
        ],
    }

@router.post("/unlock")
async def unlock(body: UnlockIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    if not guard.pin_hash:
        raise HTTPException(409, "Owner PIN is not configured yet. Set an Owner PIN first.")
    label = body.device_label or "This device"
    if verify_password(body.pin, guard.pin_hash):
        had_failures = guard.failed_streak
        guard.failed_streak = 0; guard.last_failed_at = None
        log = AccessLog(user_id=user.id, actor="Owner", outcome="owner", device_label=label)
        db.add(log); db.commit(); db.refresh(log)
        return {"result": "owner", "attempts": 0, "actor": "Owner", "log_id": log.id, "previous_failures": had_failures, "actions": {}}
    if guard.duress_pin_hash and verify_password(body.pin, guard.duress_pin_hash):
        log = AccessLog(user_id=user.id, actor="Duress Trap", outcome="duress", device_label=label,
                        actions_json=json.dumps([{"at": now().isoformat(), "page": "Device Guard", "action": "DURESS TRAP ACTIVATED (silent decoy unlock)"}]))
        db.add(log); db.commit(); db.refresh(log)
        await record_event(db, user, "DURESS TRAP ACTIVATED", "critical",
                           f"Silent duress PIN entered on {label}. Decoy workspace shown while silent evidence & GPS beacon are sent.",
                           background=background, email=True, notify_admins=True,
                           action="Immediate attention: treat this as coerced access and check Device Guard evidence.")
        return {"result": "duress", "attempts": 0, "actor": "Owner", "log_id": log.id, "actions": {"silent_duress": True}}
    for grant in active_grants(db, user):
        if verify_password(body.pin, grant.pin_hash):
            grant.last_used_at = now(); guard.failed_streak = 0
            log = AccessLog(user_id=user.id, grant_id=grant.id, actor=grant.name, outcome="granted", device_label=label,
                            actions_json=json.dumps([{"at": now().isoformat(), "page": "Device Guard", "action": f"Unlocked device as {grant.name}"}]))
            db.add(log); db.commit(); db.refresh(log)
            await record_event(db, user, "Authorised person unlocked your device", "low", f"{grant.name} unlocked {label} using their granted PIN.",
                               background=background, email=guard.email_alerts)
            return {"result": "granted", "attempts": 0, "actor": grant.name, "grant_id": grant.id, "log_id": log.id,
                    "enrolled_face_path": grant.face_path, "actions": {}}

    last = aware(guard.last_failed_at)
    if last and (now() - last) > timedelta(minutes=STREAK_RESET_MINUTES):
        guard.failed_streak = 0
    guard.failed_streak += 1; guard.last_failed_at = now()
    streak = guard.failed_streak
    log = AccessLog(user_id=user.id, actor="Unknown person", outcome="denied", device_label=label)
    db.add(log); db.commit(); db.refresh(log)
    actions = {"photo": streak >= guard.photo_after, "video": streak >= guard.video_after,
               "alarm": guard.alarm_enabled and streak >= guard.alarm_after, "video_seconds": guard.video_seconds}
    if streak == 1:
        await record_event(db, user, "Unauthorised unlock attempt", "medium", f"A wrong PIN was entered on {label}.", background=background)
    if actions["alarm"] and streak == guard.alarm_after:
        await record_event(db, user, "Intruder alarm triggered", "critical", f"{streak} wrong PIN attempts on {label}. The alarm is sounding.",
                           background=background, email=guard.email_alerts, notify_admins=True,
                           action="Check the Device Guard evidence in SentinelAI and secure your device.")
    return {"result": "denied", "attempts": streak, "log_id": log.id, "actions": actions}


@router.post("/unlock-biometric")
def unlock_with_biometric(
    body: dict,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    device_id = str(body.get("device_id") or "")
    bio_token = str(body.get("biometric_token") or "")
    device_label = str(body.get("device_label") or "This device")
    cred = db.scalar(
        select(UserBiometricCredential).where(
            UserBiometricCredential.user_id == user.id,
            UserBiometricCredential.device_id == device_id,
        )
    )
    if not cred or not bio_token or not verify_password(bio_token, cred.secret_hash):
        raise HTTPException(401, "Fingerprint verification failed for this account.")
    cred.last_used_at = now()
    guard = guard_for(db, user)
    guard.failed_streak = 0
    guard.last_failed_at = None
    log = AccessLog(user_id=user.id, actor="Owner (Fingerprint)", outcome="owner", device_label=device_label)
    db.add(log)
    db.commit()
    db.refresh(log)
    return {"result": "owner", "attempts": 0, "actor": "Owner (Fingerprint)", "log_id": log.id}

@router.post("/incidents")
async def upload_incident(background: BackgroundTasks, file: UploadFile = File(...), kind: str = Form(...), attempts: int = Form(0),
                          device_label: str = Form(""), latitude: str = Form(""), longitude: str = Form(""), alarm: bool = Form(False),
                          user: User = Depends(current_user), db: Session = Depends(get_db)):
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    data = await file.read()
    if content_type in {"", "application/octet-stream"} and data:
        if data[:3] == b"\xff\xd8\xff":
            content_type = "image/jpeg"
        elif data[:8] == b"\x89PNG\r\n\x1a\n":
            content_type = "image/png"
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            content_type = "image/webp"
        elif data[:4] == b"\x1a\x45\xdf\xa3":
            content_type = "video/webm"
        elif data[4:8] == b"ftyp":
            content_type = "video/mp4"
    if kind not in {"photo", "video"} or content_type not in EVIDENCE_TYPES:
        raise HTTPException(415, "Evidence must be a JPEG/PNG/WebP photo or a WebM/MP4 video.")
    if not data: raise HTTPException(400, "Evidence file is empty.")
    if len(data) > MAX_EVIDENCE_BYTES: raise HTTPException(413, "Evidence file is too large.")
    folder = Path(get_settings().evidence_dir); folder.mkdir(parents=True, exist_ok=True)
    filename = f"{user.id}-{uuid4().hex}.{EVIDENCE_TYPES[content_type]}"
    latitude, longitude = _best_gps_for_user(db, user, latitude, longitude)
    person = match_or_create_unknown_person(db, user, data, filename) if kind == "photo" else None
    bytes_to_save = data
    if kind == "photo" and content_type in {"image/jpeg", "image/png", "image/webp"}:
        bytes_to_save = stamp_geotag_on_image(
            data,
            subject_label=person.label if person else "Intruder Evidence",
            app_name="Pin / Manual Capture",
            device_label=device_label or "Protected Device",
            latitude=latitude,
            longitude=longitude,
        )
    (folder / filename).write_bytes(bytes_to_save)
    save_vault_blob(db, user.id, f"evidence:{filename}", bytes_to_save, "image/jpeg" if kind == "photo" else content_type)
    incident = IntrusionIncident(user_id=user.id, unknown_person_id=person.id if person else None, kind=kind, attempts=attempts,
                                 evidence_file=filename, content_type="image/jpeg" if kind == "photo" else content_type,
                                 device_label=device_label[:160], latitude=latitude[:32], longitude=longitude[:32], alarm_triggered=alarm)
    db.add(incident); db.commit(); db.refresh(incident)
    guard = guard_for(db, user)
    what = "photo" if kind == "photo" else "short video"
    who_tag = f" ({person.label})" if person else ""
    location = f" Approximate location: {latitude}, {longitude}." if latitude and longitude else ""
    attachments = [(f"intruder-{incident.id}.{EVIDENCE_TYPES[content_type]}", data, content_type)] if len(data) <= 15_000_000 else None
    await record_event(db, user, f"Intruder {what} captured{who_tag}", "high",
                       f"After {attempts} wrong PIN attempts on {device_label or 'your device'}, SentinelAI captured a {what} of {person.label if person else 'the person'} trying to unlock it.{location}",
                       background=background, email=guard.email_alerts, notify_admins=True, attachments=attachments,
                       action="Open Unknown Persons or Evidence & Map in SentinelAI to review.",
                       extra={"incident_id": incident.id, "unknown_person_id": person.id if person else None},
                       latitude=latitude, longitude=longitude)
    return incident_payload(incident)

@router.get("/incidents")
def list_incidents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    items = db.scalars(select(IntrusionIncident).where(IntrusionIncident.user_id == user.id).order_by(IntrusionIncident.created_at.desc()).limit(200)).all()
    return [incident_payload(item) for item in items]

@router.get("/incidents/{incident_id}/evidence")
def incident_evidence(
    incident_id: int,
    range_header: str | None = Header(default=None, alias="Range"),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    item = db.get(IntrusionIncident, incident_id)
    if not item or (item.user_id != user.id and not user.is_admin) or not item.evidence_file:
        raise HTTPException(404, "Evidence not found")
    path = evidence_path(item)
    data: bytes | None = None
    media_type = item.content_type or "application/octet-stream"
    if path.exists():
        if not range_header:
            return FileResponse(path, media_type=media_type, headers={"Cache-Control": "private, no-store", "Accept-Ranges": "bytes"})
        data = path.read_bytes()
    else:
        found = read_vault_blob(db, f"evidence:{item.evidence_file}")
        if found:
            data, ct = found
            media_type = item.content_type or ct or media_type
    if data is None:
        raise HTTPException(404, "Evidence file is no longer available")
    total = len(data)
    if range_header and range_header.startswith("bytes="):
        spec = range_header.replace("bytes=", "", 1).split(",")[0].strip()
        start_s, _, end_s = spec.partition("-")
        try:
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else total - 1
        except ValueError:
            start, end = 0, total - 1
        start = max(0, min(start, max(0, total - 1)))
        end = max(start, min(end, max(0, total - 1)))
        chunk = data[start : end + 1]
        return Response(
            content=chunk,
            status_code=206,
            media_type=media_type,
            headers={
                "Cache-Control": "private, no-store",
                "Accept-Ranges": "bytes",
                "Content-Range": f"bytes {start}-{end}/{total}",
                "Content-Length": str(len(chunk)),
            },
        )
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "Accept-Ranges": "bytes",
            "Content-Length": str(total),
        },
    )

@router.post("/incidents/{incident_id}/review")
def review_incident(incident_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(IntrusionIncident, incident_id)
    if not item or item.user_id != user.id: raise HTTPException(404, "Incident not found")
    item.reviewed = True; db.commit()
    return {"ok": True}

@router.post("/incidents/{incident_id}/mark-owner")
def mark_incident_as_owner(
    incident_id: int,
    x_zolguard_role: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Owner confirms a captured snapshot was actually themselves — teaches this lighting/angle
    to their Owner Biometric Profile and removes the false threat snapshot."""
    _require_holder_role(x_zolguard_role)
    item = db.get(IntrusionIncident, incident_id)
    if not item or item.user_id != user.id:
        raise HTTPException(404, "Incident not found")
    learned = 0
    img_bytes: bytes | None = None
    if item.evidence_file:
        p = evidence_path(item)
        if p.exists():
            img_bytes = p.read_bytes()
        else:
            found = read_vault_blob(db, f"evidence:{item.evidence_file}")
            if found:
                img_bytes = found[0]
    if img_bytes and item.kind == "photo":
        sig = compute_face_signature(img_bytes)
        if sig:
            profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
            if not profile:
                profile = UserProfile(user_id=user.id)
                db.add(profile)
            _ensure_v4_owner_signatures(db, user, profile)
            try:
                items = json.loads(profile.face_signatures_json or "[]")
                if not isinstance(items, list):
                    items = []
            except Exception:
                items = []
            if profile.face_signature and profile.face_signature not in items:
                items.insert(0, profile.face_signature)
            if sig not in items:
                items.append(sig)
            items = items[-8:]
            profile.face_signatures_json = json.dumps(items)
            learned = len(items)
    if item.evidence_file:
        evidence_path(item).unlink(missing_ok=True)
        delete_vault_blob(db, f"evidence:{item.evidence_file}")
    db.delete(item)
    db.commit()
    return {"ok": True, "learned_angles": learned}


@router.delete("/incidents/{incident_id}")
def delete_incident(incident_id: int, x_zolguard_role: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_holder_role(x_zolguard_role)
    item = db.get(IntrusionIncident, incident_id)
    if not item or item.user_id != user.id: raise HTTPException(404, "Incident not found")
    if item.evidence_file:
        evidence_path(item).unlink(missing_ok=True)
        delete_vault_blob(db, f"evidence:{item.evidence_file}")
    db.delete(item); db.commit()
    return {"ok": True}

@router.post("/logs/{log_id}/face")
async def upload_log_face(
    log_id: int,
    background: BackgroundTasks,
    file: UploadFile = File(...),
    latitude: str = Form(""),
    longitude: str = Form(""),
    landmarks_json: str = Form(""),
    landmarks_2d_json: str = Form(""),
    face_bbox: str = Form(""),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    log = db.get(AccessLog, log_id)
    if not log or log.user_id != user.id: raise HTTPException(404, "Access log not found")
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}: raise HTTPException(415, "Use JPEG/PNG/WebP")
    data = await file.read()
    if not data or len(data) > 5_000_000: raise HTTPException(413, "Face image too large")
    folder = Path(get_settings().evidence_dir); folder.mkdir(parents=True, exist_ok=True)
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[content_type]
    filename = f"log-{user.id}-{log.id}-{uuid4().hex}.{ext}"
    (folder / filename).write_bytes(data)
    save_vault_blob(db, user.id, f"logface:{filename}", data, content_type)
    log.face_file = filename
    guard = guard_for(db, user)
    lm_vec = parse_landmark_vector(landmarks_json)
    lm2d_vec = parse_landmark2d_vector(landmarks_2d_json)
    bbox_tup = parse_face_bbox(face_bbox)
    mismatch = False
    owner_mismatch = False
    unreadable = False
    reason = ""
    similarity = 1.0
    if log.outcome == "owner":
        profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
        if profile and (profile.face_signature or profile.face_signatures_json):
            _ensure_v4_owner_signatures(db, user, profile)
            live_sig = compute_face_signature(data, lm_vec, face_bbox=bbox_tup, lm2d_vec=lm2d_vec)
            similarity = match_face_gallery(live_sig, profile.face_signatures_json or "", profile.face_signature or "")
            if similarity < 0.56:
                owner_mismatch = True
                mismatch = True
                pct = round(similarity * 100)
                reason = f"Non-owner face detected using your SentinelAI Owner PIN ({pct}% match)."
                try: actions = json.loads(log.actions_json or "[]")
                except Exception: actions = []
                actions.append({"at": now().isoformat(), "page": "Owner Face Security", "action": f"NON-OWNER FACE DETECTED ON OWNER PIN ({pct}% match) — photo & GPS saved"})
                log.actions_json = json.dumps(actions)
                latitude, longitude = _best_gps_for_user(db, user, latitude, longitude)
                person = match_or_create_unknown_person(db, user, data, filename)
                stamped_owner = stamp_geotag_on_image(
                    data,
                    subject_label=f"{person.label} (Used Owner PIN)",
                    app_name="ZolGuard",
                    device_label=log.device_label or "Device",
                    latitude=latitude,
                    longitude=longitude,
                )
                (folder / filename).write_bytes(stamped_owner)
                save_vault_blob(db, user.id, f"logface:{filename}", stamped_owner, "image/jpeg")
                save_vault_blob(db, user.id, f"evidence:{filename}", stamped_owner, "image/jpeg")
                owner_inc = IntrusionIncident(
                    user_id=user.id, unknown_person_id=person.id, kind="photo", app_name="SentinelAI", attempts=0,
                    evidence_file=filename, content_type="image/jpeg",
                    device_label=f"{person.label} used Owner PIN ({pct}% match) · {log.device_label or 'Device'}"[:160],
                    latitude=latitude[:32], longitude=longitude[:32],
                    alarm_triggered=False,
                )
                db.add(owner_inc)
                db.flush()
                loc_text = f" GPS: {latitude}, {longitude}." if latitude and longitude else ""
                await record_event(
                    db, user, f"Non-Owner Face Detected ({person.label}) Using Owner PIN", "critical",
                    f"Someone unlocked ZolGuard with your Master PIN on {log.device_label or 'your device'}, but their live face did not match the Primary Holder ({pct}% match).{loc_text}",
                    background=background, email=guard.email_alerts, notify_admins=True,
                    attachments=[(f"owner-pin-intruder-{log.id}.{ext}", data, content_type)],
                    action="Review the capture in Evidence & Map and change your Master PIN immediately.",
                    extra={"incident_id": owner_inc.id, "owner_mismatch": True, "unknown_person_id": person.id},
                    latitude=latitude, longitude=longitude,
                )
    elif log.outcome == "granted" and log.grant_id:
        readable, read_reason = check_face_readability(data)
        grant = db.get(AccessGrant, log.grant_id)
        if not readable:
            unreadable = True
            mismatch = True
            reason = read_reason
            similarity = 0.0
            try: actions = json.loads(log.actions_json or "[]")
            except Exception: actions = []
            actions.append({"at": now().isoformat(), "page": "Face Security", "action": f"FACE NOT READ PROPERLY ({read_reason}) — immediate mobile lock triggered"})
            log.actions_json = json.dumps(actions)
            log.ended_at = now()
            guard = guard_for(db, user)
            await record_event(
                db, user, "Guest face not read properly — device locked", "critical",
                f"Guest access for {log.actor} was locked immediately because the live face could not be read properly ({read_reason}).",
                background=background, email=guard.email_alerts, notify_admins=True,
                attachments=[(f"unreadable-{log.id}.{ext}", data, content_type)],
                action="Mobile was locked immediately. Review captured snapshot in Evidence & Map.",
            )
            save_vault_blob(db, user.id, f"evidence:{filename}", data, content_type)
            unreadable_inc = IntrusionIncident(
                user_id=user.id, kind="photo", attempts=1, evidence_file=filename, content_type=content_type,
                device_label=f"Guest face unreadable ({log.actor}): {read_reason}"[:160],
                alarm_triggered=bool(guard.alarm_enabled and not guard.stealth_non_owner),
            )
            db.add(unreadable_inc)
        elif grant and not grant.face_path:
            # Quick Hand-Off: auto-save the live face snapshot onto the temporary grant so it shows in Guard & Evidence Map
            faces_dir = BACKEND_DIR / "uploads" / "faces"; faces_dir.mkdir(parents=True, exist_ok=True)
            grant_fname = f"quick-{user.id}-{grant.id}-{uuid4().hex}.{ext}"
            (faces_dir / grant_fname).write_bytes(data)
            grant.face_path = f"/uploads/faces/{grant_fname}"
            save_vault_blob(db, user.id, grant.face_path, data, content_type)
            grant.face_signature = compute_face_signature(data, lm_vec)
        elif grant and grant.face_signature:
            live_sig = compute_face_signature(data, lm_vec)
            similarity = face_similarity(live_sig, grant.face_signature)
            if similarity < 0.45:
                mismatch = True
                reason = f"Live face did not match {grant.name} ({round(similarity * 100)}% match)."
                try: actions = json.loads(log.actions_json or "[]")
                except Exception: actions = []
                actions.append({"at": now().isoformat(), "page": "Face Security", "action": f"FACE MISMATCH ({round(similarity * 100)}% match) — lockdown triggered"})
                log.actions_json = json.dumps(actions)
                log.ended_at = now()
                save_vault_blob(db, user.id, f"evidence:{filename}", data, content_type)
                await record_event(db, user, "Face mismatch on granted unlock", "critical",
                                   f"Someone unlocked with {grant.name}'s PIN, but their live face did not match ({round(similarity * 100)}% match).",
                                   background=background, email=guard.email_alerts, notify_admins=True,
                                   attachments=[(f"mismatch-{log.id}.{ext}", data, content_type)],
                                   action="Device locked down." if guard.stealth_non_owner else "Device locked down and buzz alarm triggered.")
                mismatch_inc = IntrusionIncident(
                    user_id=user.id, kind="photo", attempts=1, evidence_file=filename, content_type=content_type,
                    device_label=f"Face mismatch ({grant.name}, {round(similarity * 100)}% match)"[:160],
                    alarm_triggered=bool(guard.alarm_enabled and not guard.stealth_non_owner),
                )
                db.add(mismatch_inc)
    db.commit()
    return {
        "ok": True,
        "face_verified": not mismatch and not unreadable,
        "mismatch": mismatch,
        "owner_mismatch": owner_mismatch,
        "unreadable": unreadable,
        "stealth": bool(guard.stealth_non_owner),
        "reason": reason,
        "similarity": similarity,
    }

@router.post("/duress-beacon")
async def duress_beacon(background: BackgroundTasks, file: UploadFile | None = File(default=None),
                        latitude: str = Form(""), longitude: str = Form(""), device_label: str = Form(""),
                        user: User = Depends(current_user), db: Session = Depends(get_db)):
    attachments = None
    content_type = ""
    filename = ""
    if file is not None:
        content_type = (file.content_type or "").split(";")[0].strip().lower()
        data = await file.read()
        if data and content_type in EVIDENCE_TYPES:
            folder = Path(get_settings().evidence_dir); folder.mkdir(parents=True, exist_ok=True)
            filename = f"duress-{user.id}-{uuid4().hex}.{EVIDENCE_TYPES[content_type]}"
            (folder / filename).write_bytes(data)
            save_vault_blob(db, user.id, f"evidence:{filename}", data, content_type)
            attachments = [(filename, data, content_type)]
    lat_val, lon_val = _best_gps_for_user(db, user, latitude, longitude)
    incident = IntrusionIncident(user_id=user.id, kind="photo" if filename else "attempt", attempts=0, evidence_file=filename, content_type=content_type,
                                 device_label=device_label[:160], latitude=lat_val[:32], longitude=lon_val[:32], alarm_triggered=False)
    db.add(incident); db.commit(); db.refresh(incident)
    maps = f" Location: https://maps.google.com/?q={lat_val},{lon_val}" if lat_val and lon_val else ""
    await record_event(db, user, "Duress Beacon Evidence", "critical",
                       f"Silent duress evidence captured on {device_label or 'device'}.{maps}",
                       background=background, email=True, notify_admins=True, attachments=attachments,
                       extra={"incident_id": incident.id}, latitude=lat_val, longitude=lon_val)
    return {"ok": True, "incident_id": incident.id}

@router.get("/logs/{log_id}/face")
def get_log_face(log_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    log = db.get(AccessLog, log_id)
    if not log or (log.user_id != user.id and not user.is_admin) or not log.face_file:
        raise HTTPException(404, "Face capture not found")
    path = Path(get_settings().evidence_dir) / log.face_file
    if path.exists():
        return FileResponse(path, headers={"Cache-Control": "private, no-store"})
    found = read_vault_blob(db, f"logface:{log.face_file}")
    if found:
        data, ct = found
        return Response(content=data, media_type=ct, headers={"Cache-Control": "private, no-store"})
    raise HTTPException(404, "Face capture missing")

@router.post("/logs/{log_id}/activity")
def append_log_activity(log_id: int, body: LogActivityIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    log = db.get(AccessLog, log_id)
    if not log or log.user_id != user.id: raise HTTPException(404, "Access log not found")
    try: actions = json.loads(log.actions_json or "[]")
    except Exception: actions = []
    if not isinstance(actions, list): actions = []
    if len(actions) < 100:
        actions.append({"at": now().isoformat(), "page": body.page, "action": body.action})
    log.actions_json = json.dumps(actions)
    if body.ended: log.ended_at = now()
    db.commit()
    return {"ok": True, "count": len(actions)}

@router.get("/access-logs")
def access_logs(user: User = Depends(current_user), db: Session = Depends(get_db)):
    logs = db.scalars(select(AccessLog).where(AccessLog.user_id == user.id).order_by(AccessLog.created_at.desc()).limit(100)).all()
    grant_faces = {g.id: g.face_path for g in db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id)).all()}
    result = []
    for log in logs:
        try: actions = json.loads(log.actions_json or "[]")
        except Exception: actions = []
        result.append({
            "id": log.id, "grant_id": log.grant_id, "actor": log.actor, "outcome": log.outcome,
            "device_label": log.device_label, "has_face": bool(log.face_file),
            "enrolled_face_path": grant_faces.get(log.grant_id, "") if log.grant_id else "",
            "actions": actions if isinstance(actions, list) else [],
            "ended_at": log.ended_at, "created_at": log.created_at,
        })
    return result


class DeviceMonitorActivityIn(BaseModel):
    app_name: str = Field(min_length=1, max_length=120)
    package_name: str = Field(default="", max_length=180)
    event_kind: str = Field(default="app_opened", max_length=40)
    device_label: str = Field(default="Android Device", max_length=160)
    latitude: str = Field(default="", max_length=32)
    longitude: str = Field(default="", max_length=32)


def _owner_setup_complete(db: Session, user: User) -> bool:
    guard = guard_for(db, user)
    if not guard.pin_hash or not guard.enabled:
        return False
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    return bool(profile and profile.face_signature)


@router.post("/device-monitor/activity")
async def record_device_monitor_activity(
    body: DeviceMonitorActivityIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Logs foreground app usage detected by Android 24/7 UsageStatsManager Live Device Monitor."""
    if not _owner_setup_complete(db, user):
        return {"ok": True, "setup_complete": False, "sensitive": False}
    sensitive_keywords = ("whatsapp", "instagram", "gallery", "photos", "settings", "bank", "pay", "mail", "messages", "contacts", "files", "chrome")
    lower_pkg = f"{body.app_name} {body.package_name}".lower()
    is_sensitive = any(k in lower_pkg for k in sensitive_keywords)
    lat_val, lon_val = _best_gps_for_user(db, user, body.latitude, body.longitude)
    loc_str = f" · GPS: {lat_val}, {lon_val}" if (lat_val and lon_val) else ""
    title = (
        f"Live Device Monitor: Phone unlocked"
        if body.event_kind == "device_unlocked"
        else f"Live Device Monitor: Opened {body.app_name}"
    )
    desc = f"App used: {body.app_name} ({body.package_name or 'system'}) on {body.device_label}{loc_str}."
    await record_event(
        db,
        user,
        title,
        "medium" if is_sensitive else "low",
        desc,
        latitude=lat_val,
        longitude=lon_val,
    )
    return {"ok": True, "sensitive": is_sensitive}


@router.post("/device-monitor/snapshot")
async def record_device_monitor_snapshot(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    app_name: str = Form("Unknown App"),
    package_name: str = Form(""),
    device_label: str = Form("Android Device"),
    latitude: str = Form(""),
    longitude: str = Form(""),
    landmarks_json: str = Form(""),
    landmarks_2d_json: str = Form(""),
    face_bbox: str = Form(""),
    recent_apps: str = Form(""),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Receives a live background front-camera face capture, compares against Owner + Active Grants,
    and saves non-owner faces into Unknown User 1..N folders + Evidence & Threats."""
    if not _owner_setup_complete(db, user):
        return {"ok": True, "setup_complete": False, "is_owner": False, "is_non_owner": False, "saved_threat": False, "owner_score": 0.0}
    content = await file.read()
    if not content or len(content) > MAX_EVIDENCE_BYTES:
        raise HTTPException(400, "Invalid snapshot image")

    readable, read_reason = check_face_readability(content)
    if not readable:
        # Ignore pitch-dark pocket / covered camera frames instead of raising false unknown-user threats
        return {"ok": True, "unreadable": True, "reason": read_reason, "is_owner": False, "is_non_owner": False, "saved_threat": False, "owner_score": 0.0}

    captured_sig = compute_face_signature(
        content,
        parse_landmark_vector(landmarks_json),
        face_bbox=parse_face_bbox(face_bbox),
        lm2d_vec=parse_landmark2d_vector(landmarks_2d_json),
    )
    if latitude and longitude:
        _sync_live_gps(db, user, latitude, longitude)
    authorized_actor, owner_score = _authorized_face_match(db, user, captured_sig)
    if authorized_actor:
        db.commit()
        return {
            "ok": True,
            "is_owner": True,
            "is_non_owner": False,
            "authorized_actor": authorized_actor,
            "saved_threat": False,
            "owner_score": round(owner_score, 4),
        }

    # Non-owner face detected! Match or create Unknown User 1..N folder and store clean capture + apps used
    latitude, longitude = _best_gps_for_user(db, user, latitude, longitude)
    ev_dir = Path(get_settings().evidence_dir)
    ev_dir.mkdir(parents=True, exist_ok=True)
    fname = f"monitor-{user.id}-{uuid4().hex[:10]}.jpg"
    person = match_or_create_unknown_person(db, user, content, fname)
    (ev_dir / fname).write_bytes(content)
    save_vault_blob(db, user.id, f"evidence:{fname}", content, "image/jpeg")

    recent_clean = recent_apps.strip()
    combined_app = f"{app_name} · Also used: {recent_clean}"[:120] if recent_clean else app_name[:120]
    inc = IntrusionIncident(
        user_id=user.id,
        unknown_person_id=person.id,
        kind="photo",
        app_name=combined_app,
        attempts=1,
        evidence_file=fname,
        content_type="image/jpeg",
        device_label=f"{person.label} · {device_label}"[:160],
        latitude=latitude[:32],
        longitude=longitude[:32],
        alarm_triggered=False,
        reviewed=False,
    )
    db.add(inc)
    db.commit()
    db.refresh(inc)

    loc_str = f" · GPS: {latitude}, {longitude}" if (latitude and longitude) else ""
    recent_str = f" Recent apps opened: {recent_clean}." if recent_clean else ""
    guard = guard_for(db, user)
    await record_event(
        db,
        user,
        f"Non-Owner Face Detected ({person.label}) Using {app_name}",
        "high",
        f"Live Device Monitor detected an unrecognized face (owner match {round(owner_score * 100)}%) while '{app_name}' ({package_name or 'android'}) was open on {device_label}{loc_str}.{recent_str} Saved to Evidence & Map.",
        background=background,
        email=guard.email_alerts,
        attachments=[(fname, content, "image/jpeg")],
        action="Open Evidence & Map in ZolGuard to review the captured intruder photo and location.",
        extra={
            "incident_id": inc.id,
            "unknown_person_id": person.id,
            "unknown_person_label": person.label,
            "owner_score": round(owner_score, 4),
            "stealth": bool(guard.stealth_non_owner),
            "alarm_triggered": False,
        },
        latitude=latitude,
        longitude=longitude,
    )
    return {
        "ok": True,
        "is_owner": False,
        "is_non_owner": True,
        "saved_threat": True,
        "incident_id": inc.id,
        "unknown_person_id": person.id,
        "unknown_person_label": person.label,
        "owner_score": round(owner_score, 4),
    }


@router.post("/device-monitor/video")
async def record_device_monitor_video(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    unknown_person_id: int = Form(0),
    face_incident_id: int = Form(0),
    app_name: str = Form("Screen Activity"),
    package_name: str = Form(""),
    device_label: str = Form("Android Device"),
    latitude: str = Form(""),
    longitude: str = Form(""),
    landmarks_json: str = Form(""),
    recent_apps: str = Form(""),
    video_source: str = Form("screen"),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Receives a background whole-phone screen recording captured while a non-owner was using the phone,
    saves it to Evidence & Map (PostgreSQL MediaVaultBlob + disk), and emails both the video and
    matching intruder face photo to the owner's Gmail."""
    if not _owner_setup_complete(db, user):
        return {"ok": True, "setup_complete": False}
    content = await file.read()
    if not content or len(content) > MAX_EVIDENCE_BYTES:
        raise HTTPException(400, "Invalid video file")
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in {"video/mp4", "video/webm"}:
        content_type = "video/webm" if content[:4] == b"\x1a\x45\xdf\xa3" else "video/mp4"
    ext = EVIDENCE_TYPES.get(content_type, "mp4")

    person = db.get(UnknownPerson, unknown_person_id) if unknown_person_id else None
    if person and person.user_id != user.id:
        person = None
    if not person:
        person = db.scalar(
            select(UnknownPerson).where(UnknownPerson.user_id == user.id).order_by(UnknownPerson.last_seen_at.desc())
        )

    latitude, longitude = _best_gps_for_user(db, user, latitude, longitude)
    ev_dir = Path(get_settings().evidence_dir)
    ev_dir.mkdir(parents=True, exist_ok=True)
    fname = f"screenrec-{user.id}-{uuid4().hex[:10]}.{ext}"
    (ev_dir / fname).write_bytes(content)
    save_vault_blob(db, user.id, f"evidence:{fname}", content, content_type)

    recent_clean = recent_apps.strip()
    is_cam_video = video_source.strip().lower() == "camera"
    video_kind_label = "Front-Camera Video" if is_cam_video else "Screen Video"
    combined_app = f"{app_name} · Apps: {recent_clean}"[:120] if recent_clean else app_name[:120]
    inc = IntrusionIncident(
        user_id=user.id,
        unknown_person_id=person.id if person else None,
        kind="video",
        app_name=combined_app,
        attempts=1,
        evidence_file=fname,
        content_type=content_type,
        device_label=f"{person.label if person else 'Non-Owner'} {video_kind_label} ({app_name}) · {device_label}"[:160],
        latitude=latitude[:32],
        longitude=longitude[:32],
        alarm_triggered=False,
        reviewed=False,
    )
    db.add(inc)
    db.commit()
    db.refresh(inc)

    # Pair recorded MP4 video with the matching captured intruder face photo in the Gmail alert
    email_attachments: list[tuple[str, bytes, str]] = []
    if len(content) <= 14_000_000:
        email_attachments.append((fname, content, content_type))
    face_inc: IntrusionIncident | None = db.get(IntrusionIncident, face_incident_id) if face_incident_id else None
    if not face_inc or face_inc.user_id != user.id or face_inc.kind != "photo":
        face_inc = db.scalar(
            select(IntrusionIncident)
            .where(IntrusionIncident.user_id == user.id, IntrusionIncident.kind == "photo", IntrusionIncident.evidence_file != "")
            .order_by(IntrusionIncident.created_at.desc())
            .limit(1)
        )
    if face_inc and face_inc.evidence_file:
        face_bytes: bytes | None = None
        face_ct = face_inc.content_type or "image/jpeg"
        fp = evidence_path(face_inc)
        if fp.exists():
            face_bytes = fp.read_bytes()
        else:
            found_face = read_vault_blob(db, f"evidence:{face_inc.evidence_file}")
            if found_face:
                face_bytes, face_ct = found_face
        if face_bytes and len(face_bytes) <= 4_000_000:
            email_attachments.append((f"intruder-face-{face_inc.id}.jpg", face_bytes, face_ct))

    who = person.label if person else "Non-Owner"
    loc_str = f" · GPS: {latitude}, {longitude}" if (latitude and longitude) else ""
    apps_used_str = f" Apps used on device: {recent_clean}." if recent_clean else ""
    guard = guard_for(db, user)
    event_title = (
        f"Intruder Front-Camera Video Proof ({who}) · {app_name}"
        if is_cam_video
        else f"Intruder Screen Video Proof ({who}) · {app_name}"
    )
    event_desc = (
        f"Recorded live front-camera video of {who} on {app_name} ({package_name or 'android'}) on {device_label}{loc_str}.{apps_used_str} Both the video and captured face photo are saved in Evidence & Map."
        if is_cam_video
        else f"Recorded background mobile screen activity video for {who} while using {app_name} ({package_name or 'android'}) on {device_label}{loc_str}.{apps_used_str} Both the video and captured face photo are saved in Evidence & Map."
    )
    await record_event(
        db,
        user,
        event_title,
        "high",
        event_desc,
        background=background,
        email=guard.email_alerts,
        attachments=email_attachments or None,
        action="Open Evidence & Map in ZolGuard to play the video recording and inspect the captured intruder photo.",
        extra={
            "incident_id": inc.id,
            "face_incident_id": face_inc.id if face_inc else None,
            "unknown_person_id": person.id if person else None,
            "video_source": "camera" if is_cam_video else "screen",
            "stealth": bool(guard.stealth_non_owner),
            "alarm_triggered": False,
        },
        latitude=latitude,
        longitude=longitude,
    )
    return {"ok": True, "incident_id": inc.id, "unknown_person_id": person.id if person else None}


@router.post("/device-monitor/screenshot")
async def record_device_monitor_screenshot(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    unknown_person_id: int = Form(0),
    app_name: str = Form("Screen Snapshot"),
    package_name: str = Form(""),
    device_label: str = Form("Android Device"),
    latitude: str = Form(""),
    longitude: str = Form(""),
    landmarks_json: str = Form(""),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Receives a full-phone screen screenshot captured while an unauthorized user is using any app on the device."""
    if not _owner_setup_complete(db, user):
        return {"ok": True, "setup_complete": False}
    content = await file.read()
    if not content or len(content) > MAX_EVIDENCE_BYTES:
        raise HTTPException(400, "Invalid screenshot image")
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        content_type = "image/png" if content[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg"
    ext = EVIDENCE_TYPES.get(content_type, "jpg")

    person = db.get(UnknownPerson, unknown_person_id) if unknown_person_id else None
    if person and person.user_id != user.id:
        person = None
    if not person:
        person = db.scalar(
            select(UnknownPerson).where(UnknownPerson.user_id == user.id).order_by(UnknownPerson.last_seen_at.desc())
        )

    latitude, longitude = _best_gps_for_user(db, user, latitude, longitude)
    ev_dir = Path(get_settings().evidence_dir)
    ev_dir.mkdir(parents=True, exist_ok=True)
    fname = f"screensnap-{user.id}-{uuid4().hex[:10]}.{ext}"
    (ev_dir / fname).write_bytes(content)
    save_vault_blob(db, user.id, f"evidence:{fname}", content, content_type)

    if person and not person.sample_photo_file:
        person.sample_photo_file = fname

    inc = IntrusionIncident(
        user_id=user.id,
        unknown_person_id=person.id if person else None,
        kind="photo",
        app_name=f"Screenshot · {app_name}"[:120],
        attempts=1,
        evidence_file=fname,
        content_type=content_type,
        device_label=f"Mobile Screenshot ({app_name}) · {device_label}"[:160],
        latitude=latitude[:32],
        longitude=longitude[:32],
        alarm_triggered=False,
        reviewed=False,
    )
    db.add(inc)
    db.commit()
    db.refresh(inc)

    guard = guard_for(db, user)
    await record_event(
        db,
        user,
        f"Mobile Screen Screenshot Saved ({person.label if person else 'Non-Owner'})",
        "high",
        f"Captured full-phone screen snapshot while '{app_name}' ({package_name or 'android'}) was open.",
        background=background,
        email=guard.email_alerts,
        attachments=[(fname, content, content_type)] if len(content) <= 3_500_000 else None,
        extra={
            "incident_id": inc.id,
            "unknown_person_id": person.id if person else None,
            "stealth": bool(guard.stealth_non_owner),
            "alarm_triggered": False,
        },
        latitude=latitude,
        longitude=longitude,
    )
    return {"ok": True, "incident_id": inc.id, "unknown_person_id": person.id if person else None}
