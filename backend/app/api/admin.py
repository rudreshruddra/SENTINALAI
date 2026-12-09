from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session
from app.api.auth import issue_code
from app.core.config import get_settings
from app.core.security import admin_user
from app.database import get_db
from app.models import Device, GuardSettings, IntrusionIncident, SecurityEvent, User
from app.services.realtime import hub

router = APIRouter(prefix="/admin", tags=["Administration"])


class UserUpdateIn(BaseModel):
    is_active: bool | None = None
    is_admin: bool | None = None

class GuardRangeIn(BaseModel):
    move_range_meters: int = Field(ge=25, le=50000)
    lock_on_move: bool = True


def since(hours: int) -> datetime: return datetime.now(timezone.utc) - timedelta(hours=hours)


@router.get("/overview")
def overview(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    settings = get_settings()
    count = lambda statement: db.scalar(statement) or 0  # noqa: E731
    recent = db.execute(select(SecurityEvent, User.email).join(User, User.id == SecurityEvent.user_id)
                        .order_by(SecurityEvent.occurred_at.desc()).limit(12)).all()
    incidents = db.scalars(select(IntrusionIncident.created_at).where(IntrusionIncident.created_at >= since(24 * 14))).all()
    days: dict[str, int] = {}
    for offset in range(13, -1, -1):
        days[(datetime.now(timezone.utc) - timedelta(days=offset)).strftime("%m-%d")] = 0
    for created in incidents:
        key = created.strftime("%m-%d")
        if key in days: days[key] += 1
    return {
        "users": count(select(func.count(User.id))),
        "active_users": count(select(func.count(User.id)).where(User.is_active == True)),  # noqa: E712
        "admins": count(select(func.count(User.id)).where(User.is_admin == True)),  # noqa: E712
        "unverified": count(select(func.count(User.id)).where(User.email_verified == False)),  # noqa: E712
        "devices": count(select(func.count(Device.id))),
        "events_24h": count(select(func.count(SecurityEvent.id)).where(SecurityEvent.occurred_at >= since(24))),
        "critical_7d": count(select(func.count(SecurityEvent.id)).where(SecurityEvent.severity.in_(["high", "critical"]), SecurityEvent.occurred_at >= since(24 * 7))),
        "incidents": count(select(func.count(IntrusionIncident.id))),
        "unreviewed_incidents": count(select(func.count(IntrusionIncident.id)).where(IntrusionIncident.reviewed == False)),  # noqa: E712
        "live_sessions": hub.active_count,
        "email_delivery": "smtp" if settings.smtp_configured else "outbox",
        "verification_required": settings.verification_required,
        "incident_trend": [{"day": day, "incidents": value} for day, value in days.items()],
        "recent_events": [{"id": event.id, "title": event.title, "severity": event.severity, "description": event.description,
                           "occurred_at": event.occurred_at, "user_email": email} for event, email in recent],
    }

@router.get("/users")
def users(q: str = Query(default="", max_length=120), _: User = Depends(admin_user), db: Session = Depends(get_db)):
    statement = select(User).order_by(User.created_at.desc())
    if q.strip():
        like = f"%{q.strip().lower()}%"
        statement = statement.where(or_(func.lower(User.email).like(like), func.lower(User.full_name).like(like)))
    rows = db.scalars(statement.limit(500)).all()
    device_counts = dict(db.execute(select(Device.user_id, func.count(Device.id)).group_by(Device.user_id)).all())
    incident_counts = dict(db.execute(select(IntrusionIncident.user_id, func.count(IntrusionIncident.id)).group_by(IntrusionIncident.user_id)).all())
    guards = {g.user_id: g for g in db.scalars(select(GuardSettings)).all()}
    return [{"id": u.id, "email": u.email, "full_name": u.full_name, "is_admin": bool(u.is_admin), "is_active": bool(u.is_active),
             "email_verified": bool(u.email_verified), "created_at": u.created_at, "last_login_at": u.last_login_at,
             "devices": device_counts.get(u.id, 0), "incidents": incident_counts.get(u.id, 0),
             "move_range_meters": guards[u.id].move_range_meters if u.id in guards else 200,
             "lock_on_move": bool(guards[u.id].lock_on_move) if u.id in guards else True} for u in rows]

@router.patch("/users/{user_id}/guard-range")
def set_user_guard_range(user_id: int, body: GuardRangeIn, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target: raise HTTPException(404, "User not found")
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == target.id))
    if not guard:
        guard = GuardSettings(user_id=target.id)
        db.add(guard)
    guard.move_range_meters = body.move_range_meters
    guard.lock_on_move = body.lock_on_move
    guard.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, "move_range_meters": guard.move_range_meters, "lock_on_move": guard.lock_on_move}

@router.patch("/users/{user_id}")
def update_user(user_id: int, body: UserUpdateIn, admin: User = Depends(admin_user), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target: raise HTTPException(404, "User not found")
    if target.id == admin.id and (body.is_active is False or body.is_admin is False):
        raise HTTPException(400, "You cannot suspend or demote your own administrator account.")
    if body.is_active is not None:
        target.is_active = body.is_active
        if not body.is_active: target.token_version = (target.token_version or 0) + 1
    if body.is_admin is not None:
        target.is_admin = body.is_admin
        target.token_version = (target.token_version or 0) + 1
    db.commit()
    return {"ok": True}

@router.post("/users/{user_id}/send-reset")
def send_reset(user_id: int, background: BackgroundTasks, _: User = Depends(admin_user), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target: raise HTTPException(404, "User not found")
    result = issue_code(db, target, "reset", background)
    result.pop("dev_code", None)  # never expose another user's code to an administrator
    return {"ok": True, **result}

@router.get("/incidents")
def incidents(_: User = Depends(admin_user), db: Session = Depends(get_db)):
    rows = db.execute(select(IntrusionIncident, User.email, User.full_name).join(User, User.id == IntrusionIncident.user_id)
                      .order_by(IntrusionIncident.created_at.desc()).limit(300)).all()
    return [{"id": item.id, "kind": item.kind, "attempts": item.attempts, "has_evidence": bool(item.evidence_file), "content_type": item.content_type,
             "device_label": item.device_label, "latitude": item.latitude, "longitude": item.longitude, "alarm_triggered": item.alarm_triggered,
             "reviewed": item.reviewed, "created_at": item.created_at, "user_email": email, "user_name": name} for item, email, name in rows]

@router.get("/events")
def events(severity: str = Query(default=""), _: User = Depends(admin_user), db: Session = Depends(get_db)):
    statement = select(SecurityEvent, User.email).join(User, User.id == SecurityEvent.user_id).order_by(SecurityEvent.occurred_at.desc())
    if severity: statement = statement.where(SecurityEvent.severity == severity)
    return [{"id": e.id, "title": e.title, "severity": e.severity, "description": e.description, "occurred_at": e.occurred_at, "user_email": email}
            for e, email in db.execute(statement.limit(300)).all()]
