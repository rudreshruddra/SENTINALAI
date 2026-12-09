from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.core.config import get_settings
from app.models import NotificationPreference, SecurityEvent, User
from app.services.email import alert_email, send_email
from app.services.realtime import hub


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
                       extra: dict | None = None) -> SecurityEvent:
    """Persist a security event, stream it to the owner's open sessions and optionally email it."""
    event = SecurityEvent(user_id=user.id, title=title, severity=severity, description=description)
    db.add(event); db.commit(); db.refresh(event)
    payload = {"type": "security_alert", "id": event.id, "title": event.title, "severity": event.severity,
               "description": event.description, "occurred_at": event.occurred_at.isoformat(), **(extra or {})}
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
            html_body, text_body = alert_email(title, [description, f"Account: {user.full_name} <{user.email}>",
                                                       f"Time (UTC): {event.occurred_at:%Y-%m-%d %H:%M:%S}", f"Severity: {severity.upper()}"], action)
            background.add_task(send_email, sorted(recipients), title, html_body, text_body, attachments)
    return event
