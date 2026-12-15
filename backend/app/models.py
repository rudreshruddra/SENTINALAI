from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, LargeBinary, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from app.database import Base

def now(): return datetime.now(timezone.utc)

class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    verified_phone: Mapped[str] = mapped_column(String(40), default="")
    phone_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    has_local_password: Mapped[bool] = mapped_column(Boolean, default=True)
    locked_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    last_login_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)

class EmailCode(Base):
    """One-time 6-digit codes for email verification and password reset (stored hashed)."""
    __tablename__ = "email_codes"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    purpose: Mapped[str] = mapped_column(String(20))
    code_hash: Mapped[str] = mapped_column(String(255))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class GuardSettings(Base):
    """Device Guard: owner PIN and escalation thresholds for unauthorised access attempts."""
    __tablename__ = "guard_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    pin_hash: Mapped[str] = mapped_column(String(255), default="")
    photo_after: Mapped[int] = mapped_column(Integer, default=2)
    video_after: Mapped[int] = mapped_column(Integer, default=3)
    alarm_after: Mapped[int] = mapped_column(Integer, default=4)
    video_seconds: Mapped[int] = mapped_column(Integer, default=6)
    alarm_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    email_alerts: Mapped[bool] = mapped_column(Boolean, default=True)
    lock_on_open: Mapped[bool] = mapped_column(Boolean, default=True)
    lock_on_move: Mapped[bool] = mapped_column(Boolean, default=True)
    move_range_meters: Mapped[int] = mapped_column(Integer, default=200)
    anchor_lat: Mapped[str] = mapped_column(String(32), default="")
    anchor_lon: Mapped[str] = mapped_column(String(32), default="")
    anchor_accuracy: Mapped[int] = mapped_column(Integer, default=0)
    anchor_label: Mapped[str] = mapped_column(String(120), default="")
    anchor_updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    duress_pin_hash: Mapped[str] = mapped_column(String(255), default="")
    owner_face_path: Mapped[str] = mapped_column(String(255), default="")
    screen_record_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    biometric_lock_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    alarm_sound: Mapped[str] = mapped_column(String(32), default="classic_siren")
    stealth_non_owner: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_streak: Mapped[int] = mapped_column(Integer, default=0)
    last_failed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class AccessGrant(Base):
    """A person the owner has explicitly allowed to use the device, each with a personal PIN."""
    __tablename__ = "access_grants"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    relationship: Mapped[str] = mapped_column(String(80), default="")
    pin_hash: Mapped[str] = mapped_column(String(255))
    face_path: Mapped[str] = mapped_column(String(255), default="")
    face_signature: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class AccessLog(Base):
    __tablename__ = "access_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    grant_id: Mapped[int] = mapped_column(Integer, nullable=True)
    actor: Mapped[str] = mapped_column(String(120))
    outcome: Mapped[str] = mapped_column(String(20))  # owner | granted | denied
    device_label: Mapped[str] = mapped_column(String(160), default="")
    face_file: Mapped[str] = mapped_column(String(255), default="")
    actions_json: Mapped[str] = mapped_column(Text, default="[]")
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class UnknownPerson(Base):
    """Distinct unknown face detected by SentinelAI, persisted across days for repeat-intruder folder grouping."""
    __tablename__ = "unknown_persons"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    label: Mapped[str] = mapped_column(String(120))  # e.g. Unknown User 1
    face_signature: Mapped[str] = mapped_column(Text, default="")
    sample_photo_file: Mapped[str] = mapped_column(String(255), default="")
    total_sightings: Mapped[int] = mapped_column(Integer, default=1)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class IntrusionIncident(Base):
    __tablename__ = "intrusion_incidents"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    unknown_person_id: Mapped[int] = mapped_column(Integer, nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(20))  # photo | video | attempt
    app_name: Mapped[str] = mapped_column(String(120), default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    evidence_file: Mapped[str] = mapped_column(String(255), default="")
    content_type: Mapped[str] = mapped_column(String(60), default="")
    device_label: Mapped[str] = mapped_column(String(160), default="")
    latitude: Mapped[str] = mapped_column(String(32), default="")
    longitude: Mapped[str] = mapped_column(String(32), default="")
    alarm_triggered: Mapped[bool] = mapped_column(Boolean, default=False)
    reviewed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class Device(Base):
    __tablename__ = "devices"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    platform: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(30), default="registered")
    risk_score: Mapped[int] = mapped_column(Integer, default=0)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class SecurityEvent(Base):
    __tablename__ = "security_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(180))
    severity: Mapped[str] = mapped_column(String(20))
    description: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class TrustedContact(Base):
    __tablename__ = "trusted_contacts"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str] = mapped_column(String(40), default="")
    relationship: Mapped[str] = mapped_column(String(80))
    face_path: Mapped[str] = mapped_column(String(255), default="")
    face_signature: Mapped[str] = mapped_column(Text, default="")

class UserProfile(Base):
    __tablename__ = "user_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    phone: Mapped[str] = mapped_column(String(40), default="")
    location_label: Mapped[str] = mapped_column(String(120), default="")
    avatar_path: Mapped[str] = mapped_column(String(255), default="")
    face_signature: Mapped[str] = mapped_column(Text, default="")
    face_signatures_json: Mapped[str] = mapped_column(Text, default="[]")
    owner_angles_meta_json: Mapped[str] = mapped_column(Text, default="[]")
    trusted_device_id: Mapped[str] = mapped_column(String(128), default="")
    emergency_mode: Mapped[bool] = mapped_column(Boolean, default=False)

class NotificationPreference(Base):
    __tablename__ = "notification_preferences"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    push_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    email_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    sms_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    weekly_summary: Mapped[bool] = mapped_column(Boolean, default=True)
    lockdown_on_security_error: Mapped[bool] = mapped_column(Boolean, default=True)

class Geofence(Base):
    __tablename__ = "geofences"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    latitude: Mapped[str] = mapped_column(String(32))
    longitude: Mapped[str] = mapped_column(String(32))
    radius_meters: Mapped[int] = mapped_column(Integer, default=200)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)

class EventAcknowledgement(Base):
    __tablename__ = "event_acknowledgements"
    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("security_events.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    acknowledged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class BrowserDeviceState(Base):
    __tablename__ = "browser_device_states"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id"), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    online: Mapped[bool] = mapped_column(Boolean, default=True)
    # SQLAlchemy 2.0.36 cannot resolve PEP 604 nullable mapped types on Python 3.14.
    battery_percent: Mapped[int] = mapped_column(Integer, nullable=True)
    network_type: Mapped[str] = mapped_column(String(40), default="unknown")
    user_agent: Mapped[str] = mapped_column(Text, default="")
    latitude: Mapped[str] = mapped_column(String(32), default="")
    longitude: Mapped[str] = mapped_column(String(32), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class BrowserStateMetric(Base):
    __tablename__ = "browser_state_metrics"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    online: Mapped[bool] = mapped_column(Boolean)
    battery_percent: Mapped[int] = mapped_column(Integer, nullable=True)
    network_type: Mapped[str] = mapped_column(String(40), default="unknown")
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class LiveLocationState(Base):
    __tablename__ = "live_location_states"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    latitude: Mapped[str] = mapped_column(String(32))
    longitude: Mapped[str] = mapped_column(String(32))
    accuracy_meters: Mapped[int] = mapped_column(Integer, default=0)
    outside_zones: Mapped[str] = mapped_column(Text, default="")
    live_location_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class UserBiometricCredential(Base):
    """Hardware-bound fingerprint / passkey credentials for seamless sign-in and Dual-Lock owner control."""
    __tablename__ = "user_biometric_credentials"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    device_id: Mapped[str] = mapped_column(String(128), index=True)
    device_label: Mapped[str] = mapped_column(String(120), default="")
    kind: Mapped[str] = mapped_column(String(32), default="android_keystore")
    credential_id: Mapped[str] = mapped_column(String(255), default="")
    secret_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)


class MediaVaultBlob(Base):
    """Persistent PostgreSQL binary storage for biometric photos, evidence captures, and videos across restarts."""
    __tablename__ = "media_vault_blobs"
    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    content_type: Mapped[str] = mapped_column(String(80), default="application/octet-stream")
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
