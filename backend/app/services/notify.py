from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.core.config import get_settings
from app.models import GuardSettings, LiveLocationState, NotificationPreference, SecurityEvent, User
from app.services.email import alert_email, send_email
from app.services.realtime import hub


def _resolve_event_location(
    db: Session,
    user: User,
    latitude: str,
    longitude: str,
    extra: dict | None,
) -> tuple[str, str]:
    lat = (latitude or "").strip()[:32]
    lon = (longitude or "").strip()[:32]
    if (not lat or not lon) and extra:
        ex_lat = str(extra.get("latitude") or "").strip()[:32]
        ex_lon = str(extra.get("longitude") or "").strip()[:32]
        if ex_lat and ex_lon:
            lat, lon = ex_lat, ex_lon
    if not lat or not lon:
        live = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
        if live and live.latitude and live.longitude:
            lat, lon = str(live.latitude).strip()[:32], str(live.longitude).strip()[:32]
    if not lat or not lon:
        guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
        if guard and guard.anchor_lat and guard.anchor_lon:
            lat, lon = str(guard.anchor_lat).strip()[:32], str(guard.anchor_lon).strip()[:32]
    return lat, lon


def admin_recipients(db: Session) -> list[str]:
    emails = set(get_settings().admin_email_list)
    emails.update(email for email in db.scalars(select(User.email).where(User.is_admin == True, User.is_active == True)).all())  # noqa: E712
    return sorted(emails)


def wants_email(db: Session, user: User) -> bool:
    preference = db.scalar(select(NotificationPreference).where(NotificationPreference.user_id == user.id))
    return True if preference is None else bool(preference.email_enabled)


async def record_event(db: Session, user: User, title: str, severity: str, description: str, *,
                       background: BackgroundTasks | None = None, email: bool = False, notify_admins: bool = False,
                       action: str | None = None, attachments: list[tuple[str, bytes, str]] | None = None,
                       extra: dict | None = None, latitude: str = "", longitude: str = "") -> SecurityEvent:
    """Persist a security event with detection map link, stream it to open sessions, and optionally email it."""
    lat, lon = _resolve_event_location(db, user, latitude, longitude, extra)
    map_url = f"https://maps.google.com/?q={lat},{lon}" if (lat and lon) else ""
    stored_description = description
    if map_url and "maps.google.com/?q=" not in stored_description:
        stored_description = f"{stored_description.rstrip()} Map: {map_url}"

    event = SecurityEvent(user_id=user.id, title=title, severity=severity, description=stored_description)
    db.add(event); db.commit(); db.refresh(event)
    payload = {"type": "security_alert", "id": event.id, "title": event.title, "severity": event.severity,
               "description": event.description, "occurred_at": event.occurred_at.isoformat(),
               "latitude": lat, "longitude": lon, "map_url": map_url, **(extra or {})}
    await hub.publish(user.id, payload)
    if notify_admins:
        await hub.publish_admins({**payload, "type": "admin_alert", "user_email": user.email})

    if background is not None and (email or notify_admins):
        recipients: set[str] = set()
        if email and wants_email(db, user):
            recipients.add(user.email)
        if notify_admins:
            recipients.update(admin_recipients(db))
        if recipients:
            lines = [
                description,
                f"Account: {user.full_name} <{user.email}>",
                f"Time (UTC): {event.occurred_at:%Y-%m-%d %H:%M:%S}",
                f"Severity: {severity.upper()}",
            ]
            if lat and lon:
                lines.append(f"Location Coordinates: {lat}, {lon}")
            html_body, text_body = alert_email(
                title,
                lines,
                action,
                map_url=map_url or None,
                coords_label=f"{lat}, {lon}" if (lat and lon) else None,
            )
            background.add_task(send_email, sorted(recipients), title, html_body, text_body, attachments)
    return event
