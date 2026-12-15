import asyncio
import json
from datetime import datetime, timezone
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, File, Header, HTTPException, Query, Response, UploadFile, WebSocket, WebSocketDisconnect
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from app.api.auth import require_trusted_device_for_profile_edit, trust_device_id
from app.core.config import BACKEND_DIR
from app.core.security import current_user, verify_password, websocket_user_id
from app.database import SessionLocal, get_db
from app.models import BrowserDeviceState, BrowserStateMetric, Device, EventAcknowledgement, Geofence, GuardSettings, LiveLocationState, NotificationPreference, SecurityEvent, TrustedContact, User, UserProfile
from app.schemas import AskIn, BrowserConnectIn, BrowserSyncIn, ContactIn, DashboardOut, DeviceIn, DeviceUpdateIn, GeofenceIn, LocationUpdateIn, NotificationIn, ProfileIn
from app.services.ai import AIService
from app.services.face import compute_face_signature, is_same_face
from app.services.notify import record_event
from app.services.realtime import hub
from app.services.vault import read_vault_blob, save_vault_blob

router = APIRouter()
HEARTBEAT_SECONDS = 20
UPLOAD_DIR = BACKEND_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

def owned_or_404(db: Session, model, record_id: int, user_id: int):
    record = db.get(model, record_id)
    if not record or record.user_id != user_id: raise HTTPException(404, "Record not found")
    return record

def profile_for(db: Session, user: User) -> UserProfile:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    if not profile:
        profile = UserProfile(user_id=user.id); db.add(profile); db.commit(); db.refresh(profile)
    return profile

@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    profile = profile_for(db, user)
    phone_val = user.verified_phone or profile.phone or ""
    avatar_persisted = False
    if profile.avatar_path:
        clean_rel = profile.avatar_path.lstrip("/")
        if clean_rel.startswith("uploads/"):
            disk_candidate = (BACKEND_DIR / clean_rel).resolve()
            if disk_candidate.is_file():
                avatar_persisted = True
        if not avatar_persisted and read_vault_blob(db, profile.avatar_path) is not None:
            avatar_persisted = True
    if not avatar_persisted and read_vault_blob(db, f"owner-angle:{user.id}:0") is not None:
        avatar_persisted = True
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "is_admin": bool(user.is_admin),
            "email_verified": bool(user.email_verified), "phone_verified": bool(user.phone_verified),
            "verified_phone": user.verified_phone or "",
            "has_local_password": bool(getattr(user, "has_local_password", True)),
            "created_at": user.created_at,
            "last_login_at": user.last_login_at, "phone": phone_val, "location_label": profile.location_label,
            "avatar_path": profile.avatar_path, "avatar_persisted": avatar_persisted, "emergency_mode": profile.emergency_mode}

@router.get("/me/avatar")
def get_my_avatar(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Serve the user's persisted profile photo from disk or PostgreSQL MediaVaultBlob."""
    profile = profile_for(db, user)
    if profile.avatar_path:
        clean_rel = profile.avatar_path.lstrip("/")
        if clean_rel.startswith("uploads/"):
            disk_candidate = (BACKEND_DIR / clean_rel).resolve()
            if str(disk_candidate).startswith(str(UPLOAD_DIR.resolve())) and disk_candidate.is_file():
                return Response(content=disk_candidate.read_bytes(), media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
        found = read_vault_blob(db, profile.avatar_path)
        if found:
            data, ct = found
            return Response(content=data, media_type=ct or "image/jpeg", headers={"Cache-Control": "private, no-store"})
    fallback = read_vault_blob(db, f"owner-angle:{user.id}:0")
    if fallback:
        data, ct = fallback
        return Response(content=data, media_type=ct or "image/jpeg", headers={"Cache-Control": "private, no-store"})
    raise HTTPException(404, "Profile photo not saved in Vault yet")
@router.put("/me")
def update_me(body: ProfileIn, x_device_id: str | None = Header(default=None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_trusted_device_for_profile_edit(db, user, x_device_id)
    profile = profile_for(db, user)
    user.full_name = body.full_name; profile.phone = body.phone; profile.location_label = body.location_label; profile.emergency_mode = body.emergency_mode
    db.commit(); return {"ok": True}
@router.post("/me/avatar")
async def upload_avatar(
    file: UploadFile = File(...),
    x_device_id: str | None = Header(default=None),
    x_master_pin: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    if guard and guard.pin_hash:
        if not x_master_pin or not verify_password(x_master_pin, guard.pin_hash):
            raise HTTPException(403, "Incorrect Master Security PIN. Enter your active Master PIN to save your photo.")
        trust_device_id(db, user, x_device_id)
    else:
        require_trusted_device_for_profile_edit(db, user, x_device_id)
    raw_ct = (file.content_type or "").split(";")[0].strip().lower()
    if raw_ct == "image/jpg":
        raw_ct = "image/jpeg"
    content = await file.read()
    if not content: raise HTTPException(400, "Captured image was empty. Please retry.")
    if len(content) > 5_000_000: raise HTTPException(413, "Image must be smaller than 5 MB")
    if raw_ct in {"image/jpeg", "image/png", "image/webp"}:
        content_type = raw_ct
    elif raw_ct in {"", "application/octet-stream"}:
        if content[:3] == b"\xff\xd8\xff":
            content_type = "image/jpeg"
        elif content[:8] == b"\x89PNG\r\n\x1a\n":
            content_type = "image/png"
        elif content[:4] == b"RIFF" and content[8:12] == b"WEBP":
            content_type = "image/webp"
        else:
            raise HTTPException(415, "Use JPEG, PNG, or WebP images.")
    else:
        raise HTTPException(415, "Use JPEG, PNG, or WebP images.")
    extension = {"image/jpeg":"jpg", "image/png":"png", "image/webp":"webp"}[content_type]
    filename = f"{user.id}-{uuid4().hex}.{extension}"
    try:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        (UPLOAD_DIR / filename).write_bytes(content)
    except OSError:
        pass
    sig = compute_face_signature(content)
    profile = profile_for(db, user)
    profile.avatar_path = f"/uploads/{filename}"
    save_vault_blob(db, user.id, profile.avatar_path, content, content_type)
    profile.face_signature = sig
    try:
        items = json.loads(profile.face_signatures_json or "[]")
        if not isinstance(items, list):
            items = []
    except Exception:
        items = []
    items = ([sig] + [s for s in items if isinstance(s, str) and s and s != sig])[:8]
    profile.face_signatures_json = json.dumps(items)
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    if guard:
        guard.owner_face_path = profile.avatar_path
    db.commit(); return {"avatar_path": profile.avatar_path, "enrolled_angles_count": len(items)}
def compute_account_score(db: Session, user_id: int) -> tuple[int, list[Device], int]:
    devices = list(db.scalars(select(Device).where(Device.user_id == user_id)).all())
    if not devices:
        return 0, devices, 0
    acknowledged = select(EventAcknowledgement.event_id).where(EventAcknowledgement.user_id == user_id)
    unresolved = db.scalar(
        select(func.count(SecurityEvent.id)).where(SecurityEvent.user_id == user_id, SecurityEvent.id.not_in(acknowledged))
    ) or 0
    score = max(0, 100 - int(unresolved) * 12 - sum(d.risk_score for d in devices))
    return score, devices, int(unresolved)

@router.get("/dashboard", response_model=DashboardOut)
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    score, devices, unresolved = compute_account_score(db, user.id)
    events = list(db.scalars(select(SecurityEvent).where(SecurityEvent.user_id == user.id).order_by(SecurityEvent.occurred_at.desc()).limit(8)).all())
    if not devices:
        score, label, recommendations = 0, "Add a device to calculate your score", ["Add the device you want to track", "Add a trusted contact for recovery"]
    else:
        label = "No unresolved activity" if unresolved == 0 else f"{unresolved} item{'s' if unresolved != 1 else ''} need review"
        recommendations = ["Review each item in Threat detection"] if unresolved else ["No action is currently required"]
    return {"score": score, "score_label": label, "devices": [{"id": d.id, "name": d.name, "platform": d.platform, "status": d.status, "risk_score": d.risk_score, "last_seen": d.last_seen} for d in devices], "events": events, "recommendations": recommendations}
@router.post("/devices")
def add_device(body: DeviceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = Device(user_id=user.id, name=body.name, platform=body.platform); db.add(device); db.commit(); db.refresh(device); return {"id": device.id, "name": device.name}
@router.post("/devices/connect-browser")
async def connect_browser(body: BrowserConnectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = Device(user_id=user.id, name=body.name, platform=body.platform, status="monitoring")
    db.add(device); db.commit(); db.refresh(device)
    db.add(BrowserDeviceState(device_id=device.id, user_id=user.id, user_agent=body.user_agent)); db.commit()
    await record_event(db, user, "Live device protection connected", "low", f"{device.name} is now sending live session status.")
    return {"id":device.id,"name":device.name,"status":device.status}
@router.get("/devices")
def list_devices(user: User = Depends(current_user), db: Session = Depends(get_db)): return list(db.scalars(select(Device).where(Device.user_id == user.id)).all())
@router.put("/devices/{device_id}")
def update_device(device_id: int, body: DeviceUpdateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = owned_or_404(db, Device, device_id, user.id)
    for key, value in body.model_dump().items(): setattr(device, key, value)
    db.commit(); return {"ok": True}
@router.delete("/devices/{device_id}")
def delete_device(device_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = owned_or_404(db, Device, device_id, user.id)
    for model in (BrowserDeviceState, BrowserStateMetric):
        for row in db.scalars(select(model).where(model.device_id == device.id)).all(): db.delete(row)
    db.delete(device); db.commit(); return {"ok": True}
@router.post("/devices/{device_id}/check-in")
async def device_check_in(device_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = owned_or_404(db, Device, device_id, user.id); device.last_seen = datetime.now(timezone.utc); db.commit()
    await hub.publish(user.id, {"type":"device_check_in","device_id":device.id,"name":device.name,"at":device.last_seen.isoformat()})
    return {"ok": True, "last_seen": device.last_seen}
@router.post("/devices/{device_id}/browser-sync")
async def browser_sync(device_id: int, body: BrowserSyncIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device = owned_or_404(db, Device, device_id, user.id)
    state = db.scalar(select(BrowserDeviceState).where(BrowserDeviceState.device_id == device.id))
    if not state: raise HTTPException(409, "This device is not connected as a live session")
    changed = state.online != body.online
    state.online = body.online; state.battery_percent = body.battery_percent; state.network_type = body.network_type; state.user_agent = body.user_agent; state.updated_at = datetime.now(timezone.utc)
    device.last_seen = state.updated_at; device.status = "monitoring" if body.online else "offline"; db.commit()
    db.add(BrowserStateMetric(device_id=device.id, user_id=user.id, online=body.online, battery_percent=body.battery_percent, network_type=body.network_type, captured_at=state.updated_at)); db.commit()
    if changed:
        await record_event(db, user, "Device session went online" if body.online else "Device session went offline", "low", f"{device.name} changed connection state.")
    return {"ok":True,"updated_at":state.updated_at,"online":state.online,"battery_percent":state.battery_percent,"network_type":state.network_type}
@router.get("/devices/{device_id}/live")
def browser_status(device_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    owned_or_404(db, Device, device_id, user.id)
    state = db.scalar(select(BrowserDeviceState).where(BrowserDeviceState.device_id == device_id))
    if not state: raise HTTPException(404, "No live session for this device")
    return {"online":state.online,"battery_percent":state.battery_percent,"network_type":state.network_type,"updated_at":state.updated_at}
@router.get("/dashboard/metrics")
def dashboard_metrics(user: User = Depends(current_user), db: Session = Depends(get_db)):
    metrics = list(db.scalars(select(BrowserStateMetric).join(Device, Device.id == BrowserStateMetric.device_id).where(BrowserStateMetric.user_id == user.id, Device.user_id == user.id).order_by(BrowserStateMetric.captured_at.desc()).limit(90)).all())
    return [{"captured_at":item.captured_at,"online":1 if item.online else 0,"battery_percent":item.battery_percent,"network_type":item.network_type} for item in reversed(metrics)]
@router.get("/contacts")
def contacts(user: User = Depends(current_user), db: Session = Depends(get_db)): return list(db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id)).all())
@router.post("/contacts")
def add_contact(body: ContactIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    contact = TrustedContact(user_id=user.id, **body.model_dump()); db.add(contact); db.commit(); db.refresh(contact); return contact
@router.put("/contacts/{contact_id}")
def update_contact(contact_id: int, body: ContactIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    contact = owned_or_404(db, TrustedContact, contact_id, user.id)
    for key, value in body.model_dump().items(): setattr(contact, key, value)
    db.commit(); return contact
@router.delete("/contacts/{contact_id}")
def delete_contact(contact_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(owned_or_404(db, TrustedContact, contact_id, user.id)); db.commit(); return {"ok": True}
@router.post("/contacts/{contact_id}/face")
async def upload_contact_face(contact_id: int, background: BackgroundTasks, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    contact = owned_or_404(db, TrustedContact, contact_id, user.id)
    if file.content_type not in {"image/jpeg", "image/png", "image/webp"}: raise HTTPException(415, "Use a JPEG, PNG, or WebP image")
    content = await file.read()
    if len(content) > 5_000_000: raise HTTPException(413, "Image must be smaller than 5 MB")
    sig = compute_face_signature(content)
    profile = profile_for(db, user)
    if profile.face_signature and is_same_face(sig, profile.face_signature):
        await record_event(db, user, "Duplicate Admin face rejected", "high",
                           f"Blocked enrolling the Owner/Admin face onto Safety Circle member '{contact.name}'.",
                           background=background, notify_admins=True)
        raise HTTPException(409, "Security conflict: This face matches the Owner/Admin face. An accessed user cannot use the same face as the Admin.")
    for admin_prof in db.scalars(select(UserProfile).join(User, User.id == UserProfile.user_id).where(User.is_admin == True)).all():  # noqa: E712
        if admin_prof.face_signature and is_same_face(sig, admin_prof.face_signature):
            raise HTTPException(409, "Security conflict: This face matches an Administrator face. Use the person's own live face.")
    for other in db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id, TrustedContact.id != contact.id)).all():
        if other.face_signature and is_same_face(sig, other.face_signature):
            raise HTTPException(409, f"This face is already assigned to '{other.name}'. Each person must have a unique live face.")
    extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[file.content_type]
    faces_dir = UPLOAD_DIR / "faces"; faces_dir.mkdir(parents=True, exist_ok=True)
    filename = f"contact-{user.id}-{contact.id}-{uuid4().hex}.{extension}"
    (faces_dir / filename).write_bytes(content)
    contact.face_path = f"/uploads/faces/{filename}"
    save_vault_blob(db, user.id, contact.face_path, content, file.content_type)
    contact.face_signature = sig
    db.commit()
    return {"face_path": contact.face_path}
@router.get("/activity")
def activity(user: User = Depends(current_user), db: Session = Depends(get_db)): return list(db.scalars(select(SecurityEvent).where(SecurityEvent.user_id == user.id).order_by(SecurityEvent.occurred_at.desc())).all())
@router.get("/alerts")
def alerts(user: User = Depends(current_user), db: Session = Depends(get_db)):
    acknowledged = set(db.scalars(select(EventAcknowledgement.event_id).where(EventAcknowledgement.user_id == user.id)).all())
    return [{"id": e.id, "title": e.title, "severity": e.severity, "description": e.description, "occurred_at": e.occurred_at, "acknowledged": e.id in acknowledged} for e in db.scalars(select(SecurityEvent).where(SecurityEvent.user_id == user.id).order_by(SecurityEvent.occurred_at.desc()).limit(300)).all()]
@router.post("/alerts/{event_id}/acknowledge")
def acknowledge(event_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    owned_or_404(db, SecurityEvent, event_id, user.id)
    exists = db.scalar(select(EventAcknowledgement).where(EventAcknowledgement.user_id == user.id, EventAcknowledgement.event_id == event_id))
    if not exists: db.add(EventAcknowledgement(user_id=user.id, event_id=event_id)); db.commit()
    return {"ok": True}
@router.post("/alerts/acknowledge-all")
def acknowledge_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    acknowledged = set(db.scalars(select(EventAcknowledgement.event_id).where(EventAcknowledgement.user_id == user.id)).all())
    for event_id in db.scalars(select(SecurityEvent.id).where(SecurityEvent.user_id == user.id)).all():
        if event_id not in acknowledged: db.add(EventAcknowledgement(user_id=user.id, event_id=event_id))
    db.commit(); return {"ok": True}
@router.post("/alerts/test")
async def create_test_alert(background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    event = await record_event(db, user, "Security check requested", "medium", "A live security check was requested from your SentinelAI workspace. Email delivery and live alerts are working.", background=background, email=True)
    return {"type":"security_alert","id":event.id,"title":event.title,"severity":event.severity,"description":event.description,"occurred_at":event.occurred_at.isoformat()}
@router.get("/preferences/notifications")
def get_preferences(user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.scalar(select(NotificationPreference).where(NotificationPreference.user_id == user.id)) or NotificationPreference(user_id=user.id)
    if not item.id: db.add(item); db.commit(); db.refresh(item)
    return {"push_enabled":item.push_enabled,"email_enabled":item.email_enabled,"sms_enabled":item.sms_enabled,"weekly_summary":item.weekly_summary,"lockdown_on_security_error":bool(item.lockdown_on_security_error)}
@router.put("/preferences/notifications")
def update_preferences(body: NotificationIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.scalar(select(NotificationPreference).where(NotificationPreference.user_id == user.id)) or NotificationPreference(user_id=user.id)
    for key, value in body.model_dump().items(): setattr(item, key, value)
    db.add(item); db.commit(); return {"ok": True}
@router.get("/geofences")
def geofences(user: User = Depends(current_user), db: Session = Depends(get_db)): return list(db.scalars(select(Geofence).where(Geofence.user_id == user.id)).all())
@router.post("/geofences")
def add_geofence(body: GeofenceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = Geofence(user_id=user.id, name=body.name, latitude=str(body.latitude), longitude=str(body.longitude), radius_meters=body.radius_meters, enabled=body.enabled); db.add(item); db.commit(); db.refresh(item); return item
@router.put("/geofences/{geofence_id}")
def update_geofence(geofence_id: int, body: GeofenceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = owned_or_404(db, Geofence, geofence_id, user.id)
    item.name = body.name; item.latitude = str(body.latitude); item.longitude = str(body.longitude); item.radius_meters = body.radius_meters; item.enabled = body.enabled
    db.commit(); db.refresh(item); return item
@router.delete("/geofences/{geofence_id}")
def delete_geofence(geofence_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(owned_or_404(db, Geofence, geofence_id, user.id)); db.commit(); return {"ok": True}
class LiveLocationPrefIn(BaseModel):
    enabled: bool


@router.get("/location/preference")
def get_live_location_preference(user: User = Depends(current_user), db: Session = Depends(get_db)):
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    return {
        "enabled": bool(location and location.live_location_enabled),
        "latitude": location.latitude if location else "",
        "longitude": location.longitude if location else "",
        "accuracy_meters": location.accuracy_meters if location else 0,
        "updated_at": location.updated_at if location else None,
    }


@router.put("/location/preference")
def set_live_location_preference(
    body: LiveLocationPrefIn,
    x_zolguard_role: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if (x_zolguard_role or "").strip().lower() == "guest":
        raise HTTPException(403, "Only the Primary Holder (Owner) can enable or disable Always-On Live Location.")
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id)) or LiveLocationState(
        user_id=user.id, latitude="", longitude="",
    )
    location.live_location_enabled = bool(body.enabled)
    db.add(location)
    db.commit()
    return {"ok": True, "enabled": bool(location.live_location_enabled)}


@router.post("/location/update")
@router.post("/location/check")
async def check_location(body: LocationUpdateIn, background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    zones = list(db.scalars(select(Geofence).where(Geofence.user_id == user.id, Geofence.enabled == True)).all())  # noqa: E712
    outside: list[str] = []
    for zone in zones:
        lat1, lon1, lat2, lon2 = map(radians, [body.latitude, body.longitude, float(zone.latitude), float(zone.longitude)])
        distance = 2 * 6_371_000 * asin(sqrt(sin((lat2-lat1)/2)**2 + cos(lat1) * cos(lat2) * sin((lon2-lon1)/2)**2))
        if distance > zone.radius_meters: outside.append(zone.name)
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id)) or LiveLocationState(user_id=user.id, latitude="", longitude="")
    previous_outside = set(location.outside_zones.split(",")) if location.outside_zones else set()
    location.latitude = str(body.latitude); location.longitude = str(body.longitude); location.accuracy_meters = body.accuracy_meters; location.outside_zones = ",".join(outside); location.updated_at = datetime.now(timezone.utc)
    db.add(location); db.commit()
    if outside and set(outside) != previous_outside:
        await record_event(db, user, "Location boundary exited", "medium", f"Current location is outside: {', '.join(outside)}.", background=background, email=True)
    return {"zones_checked":len(zones),"outside_zones":outside}
@router.get("/security/live-context")
def live_security_context(user: User = Depends(current_user), db: Session = Depends(get_db)):
    contacts = list(db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id)).all())
    browser = db.scalar(select(BrowserDeviceState).join(Device, Device.id == BrowserDeviceState.device_id).where(BrowserDeviceState.user_id == user.id, Device.user_id == user.id).order_by(BrowserDeviceState.updated_at.desc()))
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    now_time = datetime.now(timezone.utc)
    location_fresh = False
    if location and location.updated_at:
        updated = location.updated_at if location.updated_at.tzinfo else location.updated_at.replace(tzinfo=timezone.utc)
        location_fresh = (now_time - updated).total_seconds() < 90
    outside = location.outside_zones.split(",") if location and location.outside_zones else []
    points = 0
    if browser and browser.online: points += 25
    if location_fresh: points += 25
    if location_fresh and not outside: points += 25
    if contacts: points += 25
    status = "Ready" if points >= 75 else "Partial context" if points >= 40 else "Needs setup"
    return {"readiness_score":points,"status":status,"browser_online":bool(browser and browser.online),"location_active":location_fresh,"live_location_enabled":bool(location and location.live_location_enabled),"location_accuracy_meters":location.accuracy_meters if location_fresh and location else None,"outside_zones":outside,"contacts":[{"id":c.id,"name":c.name,"phone":c.phone,"relationship":c.relationship} for c in contacts],"explanation":"Readiness is based on live device presence, a location update less than 90 seconds old, whether that update is inside enabled boundaries, and at least one trusted contact. It is not a threat probability."}
@router.post("/security/safety-check")
async def create_safety_check(background: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    contacts = list(db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id)).all())
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    location_text = "No live location is active." if not location else (f"Outside boundaries: {location.outside_zones}." if location.outside_zones else "Current live location is inside enabled boundaries.")
    event = await record_event(db, user, "Safety check initiated", "low", f"Safety check recorded with {len(contacts)} trusted contact(s) available. {location_text}", background=background, email=True)
    return {"event_id":event.id,"contacts_ready":len(contacts),"location_summary":location_text}
@router.post("/ai/ask")
async def ask_ai(body: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    score, _, _ = compute_account_score(db, user.id)
    response = await AIService().ask(body.message, score, history=body.history)
    return {"answer": response, "score": score}
@router.post("/ai/live-briefing")
async def live_briefing(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.models import AccessGrant, GuardSettings, IntrusionIncident
    score, devices, unreviewed_count = compute_account_score(db, user.id)
    events = list(db.scalars(select(SecurityEvent).where(SecurityEvent.user_id == user.id).order_by(SecurityEvent.occurred_at.desc()).limit(5)).all())
    states = list(db.scalars(select(BrowserDeviceState).join(Device, Device.id == BrowserDeviceState.device_id).where(BrowserDeviceState.user_id == user.id, Device.user_id == user.id).order_by(BrowserDeviceState.updated_at.desc()).limit(1)).all())
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    active_grant_count = len(db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all())  # noqa: E712
    incident_count = len(db.scalars(select(IntrusionIncident).where(IntrusionIncident.user_id == user.id)).all())
    contacts_count = len(db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id)).all())

    browser_context = (
        "No connected browser session."
        if not states
        else f"Browser is {'online' if states[0].online else 'offline'}, battery {states[0].battery_percent if states[0].battery_percent is not None else 'unavailable'}%, network {states[0].network_type}."
    )
    guard_context = (
        f"Device Guard is {'ARMED' if guard and guard.enabled else 'DISARMED'} ({active_grant_count} active authorised person(s))."
    )
    anchor_context = (
        f"Safe Anchor '{guard.anchor_label or 'Safe Anchor'}' set ({guard.move_range_meters or 200}m range)."
        if guard and guard.anchor_lat and guard.anchor_lon
        else "No GPS Safe Anchor configured."
    )
    event_context = "; ".join(f"{event.severity}: {event.title}" for event in events) or "No recorded security events."

    gaps: list[str] = []
    if not states:
        gaps.append("Browser telemetry is not connected yet (connect this browser in Live Protection).")
    elif states[0].battery_percent is None:
        gaps.append("Battery percentage is not exposed by this browser.")
    if not (guard and guard.anchor_lat and guard.anchor_lon):
        gaps.append("Safe Anchor GPS boundary is not set (set one in Device Guard or Evidence & Map).")
    if contacts_count == 0:
        gaps.append("No trusted recovery contacts configured yet.")

    if unreviewed_count > 0:
        next_action = f"Open Threats and review your {unreviewed_count} unreviewed alert(s) to investigate activity and restore your security score."
    elif not (guard and guard.enabled):
        next_action = "Open Device Guard, set an Owner PIN, and arm Device Guard so unauthorised unlock attempts capture photo/video proof."
    elif not (guard and guard.anchor_lat and guard.anchor_lon):
        next_action = "Open Evidence & Map and click 'Set Current GPS as Safe Anchor' to lock movement boundaries."
    elif contacts_count == 0:
        next_action = "Add at least one trusted contact in the Contacts tab for emergency check-ins."
    else:
        next_action = "Your workspace safeguards are active and up to date — keep monitoring live telemetry and review Evidence & Map after any lock event."

    snapshot = {
        "device_count": len(devices),
        "browser_context": browser_context,
        "guard_context": guard_context,
        "anchor_context": anchor_context,
        "unreviewed_count": unreviewed_count,
        "incident_count": incident_count,
        "contacts_count": contacts_count,
        "event_context": event_context,
        "gaps": gaps,
        "next_action": next_action,
    }
    return {"answer": await AIService().live_briefing(snapshot, score), "score": score, "generated_at": datetime.now(timezone.utc)}
@router.websocket("/ws")
async def websocket_feed(ws: WebSocket, token: str = Query(...), client: str = Query("web")):
    user_id = await run_in_threadpool(websocket_user_id, token)
    if not user_id:
        await ws.close(code=1008); return
    is_web = client != "android"
    await hub.connect(ws, user_id, is_web=is_web)
    if hub.has_active_usb(user_id):
        await ws.send_json({"type": "usb_pair_status", "connected": True})
        await hub.send_mirror_snapshot(ws, user_id)
    receive_task = asyncio.create_task(ws.receive())
    try:
        while True:
            heartbeat_task = asyncio.create_task(asyncio.sleep(HEARTBEAT_SECONDS))
            done, _ = await asyncio.wait({receive_task, heartbeat_task}, return_when=asyncio.FIRST_COMPLETED)
            if receive_task in done:
                heartbeat_task.cancel()
                message = receive_task.result()
                if message.get("type") == "websocket.disconnect":
                    break
                raw_text = message.get("text")
                if raw_text and len(raw_text) <= 64_000:
                    try:
                        frame = json.loads(raw_text)
                        if isinstance(frame, dict):
                            if frame.get("type") == "usb_presence":
                                await hub.set_usb_presence(ws, user_id, bool(frame.get("active")))
                            elif frame.get("type") == "ui_mirror":
                                await hub.publish_except(user_id, ws, frame)
                    except Exception:
                        pass
                receive_task = asyncio.create_task(ws.receive())
            else:
                await ws.send_json({"type": "heartbeat", "at": datetime.now(timezone.utc).isoformat()})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        receive_task.cancel()
        was_usb = hub.usb_clients.get(ws, False)
        hub.disconnect(ws)
        if was_usb:
            await hub.broadcast_usb_status(user_id)
