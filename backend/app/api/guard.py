import json
import re
from datetime import datetime, timedelta, timezone
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.core.config import BACKEND_DIR, get_settings
from app.core.security import current_user, hash_password, verify_password
from app.database import get_db
from app.models import AccessGrant, AccessLog, Geofence, GuardSettings, IntrusionIncident, TrustedContact, User, UserProfile
from app.services.face import compute_face_signature, face_similarity, is_same_face
from app.services.notify import record_event

router = APIRouter(prefix="/guard", tags=["Device Guard"])
STREAK_RESET_MINUTES = 30
MAX_EVIDENCE_BYTES = 30_000_000
EVIDENCE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/webm": "webm", "video/mp4": "mp4"}


class PinIn(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    pin: str = Field(min_length=4, max_length=8)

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
    password: str | None = Field(default=None, max_length=128)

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
            "anchor_updated_at": guard.anchor_updated_at, "failed_streak": guard.failed_streak}

def _check_not_owner_or_duplicate_face(db: Session, user: User, sig: str, *, exclude_grant_id: int | None = None) -> None:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if profile and profile.face_signature and is_same_face(sig, profile.face_signature):
        raise HTTPException(409, "Security conflict: This face matches the Owner/Admin face. An accessed user cannot have the same face as the Admin.")
    for admin_prof in db.scalars(select(UserProfile).join(User, User.id == UserProfile.user_id).where(User.is_admin == True)).all():  # noqa: E712
        if admin_prof.face_signature and is_same_face(sig, admin_prof.face_signature):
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
    return {"id": item.id, "kind": item.kind, "attempts": item.attempts, "has_evidence": bool(item.evidence_file), "content_type": item.content_type,
            "device_label": item.device_label, "latitude": item.latitude, "longitude": item.longitude, "alarm_triggered": item.alarm_triggered,
            "reviewed": item.reviewed, "created_at": item.created_at}

def evidence_path(item: IntrusionIncident) -> Path:
    return Path(get_settings().evidence_dir) / item.evidence_file


@router.get("")
def get_guard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    return {**guard_payload(guard), "grants": len(active_grants(db, user))}

@router.post("/pin")
def set_pin(body: PinIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(400, "Your account password is incorrect.")
    require_digits(body.pin)
    if any(verify_password(body.pin, grant.pin_hash) for grant in active_grants(db, user)):
        raise HTTPException(409, "This PIN is already assigned to someone with access. Choose a different owner PIN.")
    guard = guard_for(db, user)
    first_setup = not guard.pin_hash
    guard.pin_hash = hash_password(body.pin); guard.failed_streak = 0; guard.updated_at = now()
    if first_setup:
        guard.enabled = True
    db.commit()
    return guard_payload(guard)

@router.post("/duress-pin")
def set_duress_pin(body: PinIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(400, "Your account password is incorrect.")
    require_digits(body.pin)
    guard = guard_for(db, user)
    if guard.pin_hash and verify_password(body.pin, guard.pin_hash):
        raise HTTPException(409, "Duress PIN must be different from your normal Owner PIN.")
    if any(verify_password(body.pin, grant.pin_hash) for grant in active_grants(db, user)):
        raise HTTPException(409, "Duress PIN cannot match an authorised guest PIN.")
    guard.duress_pin_hash = hash_password(body.pin); guard.updated_at = now()
    db.commit()
    return guard_payload(guard)

@router.post("/owner-face")
async def upload_owner_face(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(415, "Use a JPEG, PNG, or WebP image.")
    data = await file.read()
    if not data or len(data) > 5_000_000:
        raise HTTPException(413, "Face photo must be under 5 MB.")
    sig = compute_face_signature(data)
    for grant in db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all():  # noqa: E712
        if grant.face_signature and is_same_face(sig, grant.face_signature):
            raise HTTPException(409, f"Security conflict: This face is already assigned to accessed user '{grant.name}'. Revoke them first or use the Owner's face.")
    faces_dir = BACKEND_DIR / "uploads" / "faces"; faces_dir.mkdir(parents=True, exist_ok=True)
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[content_type]
    filename = f"owner-{user.id}-{uuid4().hex}.{ext}"
    (faces_dir / filename).write_bytes(data)
    face_url = f"/uploads/faces/{filename}"
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id); db.add(profile)
    profile.avatar_path = face_url
    profile.face_signature = sig
    guard = guard_for(db, user)
    guard.owner_face_path = face_url
    db.commit()
    return {"owner_face_path": face_url}

@router.put("/settings")
async def update_settings(body: GuardSettingsIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    if body.enabled and not guard.pin_hash:
        raise HTTPException(409, "Set an owner PIN before enabling Device Guard.")
    if guard.enabled and not body.enabled:
        if not body.password or not verify_password(body.password, user.password_hash):
            raise HTTPException(400, "Enter your account password to turn Device Guard off.")
    was_enabled = guard.enabled
    for key, value in body.model_dump(exclude={"password"}).items():
        setattr(guard, key, value)
    guard.updated_at = now(); db.commit()
    if was_enabled != guard.enabled:
        await record_event(db, user, "Device Guard armed" if guard.enabled else "Device Guard turned off", "low" if guard.enabled else "medium",
                           "Unauthorised access attempts will now be photographed, recorded and reported." if guard.enabled
                           else "Device Guard was disabled with the account password.", background=background, email=not guard.enabled)
    return guard_payload(guard)

@router.post("/anchor")
def set_anchor(body: AnchorIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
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
    )
    return {"locked": True, "distance_meters": round(distance), "allowed_meters": allowed, "reason": reason}

@router.post("/incidents/note")
async def record_incident_note(body: IncidentNoteIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    guard = guard_for(db, user)
    incident = IntrusionIncident(user_id=user.id, kind="attempt", attempts=body.attempts,
                                 device_label=body.device_label[:160], alarm_triggered=body.alarm)
    db.add(incident); db.commit(); db.refresh(incident)
    await record_event(db, user, "Intruder attempt recorded", "high",
                       f"{body.attempts} wrong PIN attempts on {body.device_label or 'your device'} ({body.reason}).",
                       background=background, email=guard.email_alerts, notify_admins=True, extra={"incident_id": incident.id})
    return incident_payload(incident)

@router.get("/grants")
def list_grants(user: User = Depends(current_user), db: Session = Depends(get_db)):
    grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id).order_by(AccessGrant.created_at.desc())).all()
    return [{"id": g.id, "name": g.name, "relationship": g.relationship, "face_path": g.face_path,
             "active": g.active and (not g.expires_at or aware(g.expires_at) > now()),
             "expires_at": g.expires_at, "last_used_at": g.last_used_at, "created_at": g.created_at} for g in grants]

@router.post("/grants")
async def add_grant(body: GrantIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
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
    grant.face_signature = sig
    db.commit()
    return {"face_path": grant.face_path}

@router.delete("/grants/{grant_id}")
async def revoke_grant(grant_id: int, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id: raise HTTPException(404, "Access grant not found")
    grant.active = False; db.commit()
    await record_event(db, user, "Device access revoked", "low", f"{grant.name} can no longer unlock this device.", background=background)
    return {"ok": True}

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

@router.post("/incidents")
async def upload_incident(background: BackgroundTasks, file: UploadFile = File(...), kind: str = Form(...), attempts: int = Form(0),
                          device_label: str = Form(""), latitude: str = Form(""), longitude: str = Form(""), alarm: bool = Form(False),
                          user: User = Depends(current_user), db: Session = Depends(get_db)):
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if kind not in {"photo", "video"} or content_type not in EVIDENCE_TYPES:
        raise HTTPException(415, "Evidence must be a JPEG/PNG/WebP photo or a WebM/MP4 video.")
    data = await file.read()
    if not data: raise HTTPException(400, "Evidence file is empty.")
    if len(data) > MAX_EVIDENCE_BYTES: raise HTTPException(413, "Evidence file is too large.")
    folder = Path(get_settings().evidence_dir); folder.mkdir(parents=True, exist_ok=True)
    filename = f"{user.id}-{uuid4().hex}.{EVIDENCE_TYPES[content_type]}"
    (folder / filename).write_bytes(data)
    incident = IntrusionIncident(user_id=user.id, kind=kind, attempts=attempts, evidence_file=filename, content_type=content_type,
                                 device_label=device_label[:160], latitude=latitude[:32], longitude=longitude[:32], alarm_triggered=alarm)
    db.add(incident); db.commit(); db.refresh(incident)
    guard = guard_for(db, user)
    what = "photo" if kind == "photo" else "short video"
    location = f" Approximate location: {latitude}, {longitude}." if latitude and longitude else ""
    attachments = [(f"intruder-{incident.id}.{EVIDENCE_TYPES[content_type]}", data, content_type)] if len(data) <= 15_000_000 else None
    await record_event(db, user, f"Intruder {what} captured", "high",
                       f"After {attempts} wrong PIN attempts on {device_label or 'your device'}, SentinelAI captured a {what} of the person trying to unlock it.{location}",
                       background=background, email=guard.email_alerts, notify_admins=True, attachments=attachments,
                       action="Open Device Guard in SentinelAI to review the evidence.", extra={"incident_id": incident.id})
    return incident_payload(incident)

@router.get("/incidents")
def list_incidents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    items = db.scalars(select(IntrusionIncident).where(IntrusionIncident.user_id == user.id).order_by(IntrusionIncident.created_at.desc()).limit(200)).all()
    return [incident_payload(item) for item in items]

@router.get("/incidents/{incident_id}/evidence")
def incident_evidence(incident_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(IntrusionIncident, incident_id)
    if not item or (item.user_id != user.id and not user.is_admin) or not item.evidence_file:
        raise HTTPException(404, "Evidence not found")
    path = evidence_path(item)
    if not path.exists(): raise HTTPException(404, "Evidence file is no longer available")
    return FileResponse(path, media_type=item.content_type, headers={"Cache-Control": "private, no-store"})

@router.post("/incidents/{incident_id}/review")
def review_incident(incident_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(IntrusionIncident, incident_id)
    if not item or item.user_id != user.id: raise HTTPException(404, "Incident not found")
    item.reviewed = True; db.commit()
    return {"ok": True}

@router.delete("/incidents/{incident_id}")
def delete_incident(incident_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(IntrusionIncident, incident_id)
    if not item or item.user_id != user.id: raise HTTPException(404, "Incident not found")
    if item.evidence_file:
        evidence_path(item).unlink(missing_ok=True)
    db.delete(item); db.commit()
    return {"ok": True}

@router.post("/logs/{log_id}/face")
async def upload_log_face(log_id: int, background: BackgroundTasks, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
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
    log.face_file = filename
    mismatch = False
    similarity = 1.0
    if log.outcome == "granted" and log.grant_id:
        grant = db.get(AccessGrant, log.grant_id)
        if grant and grant.face_signature:
            live_sig = compute_face_signature(data)
            similarity = face_similarity(live_sig, grant.face_signature)
            if similarity < 0.45:
                mismatch = True
                try: actions = json.loads(log.actions_json or "[]")
                except Exception: actions = []
                actions.append({"at": now().isoformat(), "page": "Face Security", "action": f"FACE MISMATCH ({round(similarity * 100)}% match) — lockdown triggered"})
                log.actions_json = json.dumps(actions)
                guard = guard_for(db, user)
                await record_event(db, user, "Face mismatch on granted unlock", "critical",
                                   f"Someone unlocked with {grant.name}'s PIN, but their live face did not match ({round(similarity * 100)}% match).",
                                   background=background, email=guard.email_alerts, notify_admins=True,
                                   attachments=[(f"mismatch-{log.id}.{ext}", data, content_type)],
                                   action="Device locked down and buzz alarm triggered.")
    db.commit()
    return {"ok": True, "face_verified": not mismatch, "mismatch": mismatch, "similarity": similarity}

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
            attachments = [(filename, data, content_type)]
    incident = IntrusionIncident(user_id=user.id, kind="photo", attempts=0, evidence_file=filename, content_type=content_type,
                                 device_label=device_label[:160], latitude=latitude[:32], longitude=longitude[:32], alarm_triggered=False)
    db.add(incident); db.commit(); db.refresh(incident)
    maps = f" Location: https://maps.google.com/?q={latitude},{longitude}" if latitude and longitude else ""
    await record_event(db, user, "Duress Beacon Evidence", "critical",
                       f"Silent duress evidence captured on {device_label or 'device'}.{maps}",
                       background=background, email=True, notify_admins=True, attachments=attachments, extra={"incident_id": incident.id})
    return {"ok": True, "incident_id": incident.id}

@router.get("/logs/{log_id}/face")
def get_log_face(log_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    log = db.get(AccessLog, log_id)
    if not log or (log.user_id != user.id and not user.is_admin) or not log.face_file:
        raise HTTPException(404, "Face capture not found")
    path = Path(get_settings().evidence_dir) / log.face_file
    if not path.exists(): raise HTTPException(404, "Face capture missing")
    return FileResponse(path, headers={"Cache-Control": "private, no-store"})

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
