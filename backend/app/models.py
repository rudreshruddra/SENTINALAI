from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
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
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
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

class IntrusionIncident(Base):
    __tablename__ = "intrusion_incidents"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # photo | video | attempt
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
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# ==============================================================================
# SENTINELAI 4.0 — ULTIMATE INTELLIGENT DEVICE SECURITY PLATFORM MODELS
# Additive, backward-compatible tables for Modules 1–10.
# ==============================================================================

class ThreatAssessment(Base):
    """Module 1: AI Behavioral Threat Prediction."""
    __tablename__ = "threat_assessments"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    risk_score: Mapped[int] = mapped_column(Integer, default=0)
    risk_level: Mapped[str] = mapped_column(String(20), default="low")
    factors_json: Mapped[str] = mapped_column(Text, default="[]")
    recommendations_json: Mapped[str] = mapped_column(Text, default="[]")
    metrics_json: Mapped[str] = mapped_column(Text, default="{}")
    model_version: Mapped[str] = mapped_column(String(40), default="sentinel-rule-v4.0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class ForensicCase(Base):
    """Module 2: AI Digital Crime Scene Reconstruction."""
    __tablename__ = "forensic_cases"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    case_code: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(200))
    severity: Mapped[str] = mapped_column(String(20), default="medium")
    status: Mapped[str] = mapped_column(String(30), default="open")
    summary: Mapped[str] = mapped_column(Text, default="")
    observed_facts_json: Mapped[str] = mapped_column(Text, default="[]")
    ai_interpretation_json: Mapped[str] = mapped_column(Text, default="[]")
    evidence_gaps_json: Mapped[str] = mapped_column(Text, default="[]")
    timeline_json: Mapped[str] = mapped_column(Text, default="[]")
    linked_evidence_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class EvidenceVaultItem(Base):
    """Module 3: Tamper-Evident Evidence Vault."""
    __tablename__ = "evidence_vault_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    evidence_uid: Mapped[str] = mapped_column(String(48), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("intrusion_incidents.id"), nullable=True, index=True)
    case_id: Mapped[int] = mapped_column(ForeignKey("forensic_cases.id"), nullable=True, index=True)
    original_filename: Mapped[str] = mapped_column(String(255))
    storage_path: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(80), default="application/octet-stream")
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    sha256_hash: Mapped[str] = mapped_column(String(64), index=True)
    manifest_signature: Mapped[str] = mapped_column(String(128))
    integrity_status: Mapped[str] = mapped_column(String(30), default="verified")
    notes: Mapped[str] = mapped_column(Text, default="")
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)


class EvidenceIntegrityCheck(Base):
    """Module 3: SHA-256 verification history for tamper detection."""
    __tablename__ = "evidence_integrity_checks"
    id: Mapped[int] = mapped_column(primary_key=True)
    vault_item_id: Mapped[int] = mapped_column(ForeignKey("evidence_vault_items.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    expected_sha256: Mapped[str] = mapped_column(String(64))
    actual_sha256: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(30))  # verified | tampered | missing_file
    detail: Mapped[str] = mapped_column(Text, default="")
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class EvidenceAccessLog(Base):
    """Module 3: Chain-of-custody access log."""
    __tablename__ = "evidence_access_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    vault_item_id: Mapped[int] = mapped_column(ForeignKey("evidence_vault_items.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    actor_email: Mapped[str] = mapped_column(String(255), default="")
    action: Mapped[str] = mapped_column(String(40))  # created | viewed | downloaded | verified | exported
    ip_address: Mapped[str] = mapped_column(String(64), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DeviceTrustRecord(Base):
    """Module 4: SentinelAI Guardian Network multi-device trust registry."""
    __tablename__ = "device_trust_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("devices.id"), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    trust_status: Mapped[str] = mapped_column(String(24), default="trusted")  # trusted | review | revoked
    device_fingerprint: Mapped[str] = mapped_column(String(128), default="")
    platform: Mapped[str] = mapped_column(String(60), default="web")
    last_sync_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    revoked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class OfflineSyncEvent(Base):
    """Module 5: Offline Survival Intelligence deduplicated sync records."""
    __tablename__ = "offline_sync_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    client_event_id: Mapped[str] = mapped_column(String(96), index=True)
    event_type: Mapped[str] = mapped_column(String(60))
    severity: Mapped[str] = mapped_column(String(20), default="medium")
    payload_json: Mapped[str] = mapped_column(Text, default="{}")
    payload_sha256: Mapped[str] = mapped_column(String(64), default="")
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    sync_status: Mapped[str] = mapped_column(String(24), default="synced")


class EmergencyPolicy(Base):
    """Module 6: Adaptive Emergency Lockdown configurable policy."""
    __tablename__ = "emergency_policies"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    auto_escalate: Mapped[bool] = mapped_column(Boolean, default=True)
    low_action: Mapped[str] = mapped_column(String(80), default="informational_alert")
    medium_action: Mapped[str] = mapped_column(String(80), default="require_additional_auth")
    high_action: Mapped[str] = mapped_column(String(80), default="revoke_sessions_protect_vault")
    critical_action: Mapped[str] = mapped_column(String(80), default="emergency_workflow_notify_contacts")
    lockdown_active: Mapped[bool] = mapped_column(Boolean, default=False)
    active_level: Mapped[str] = mapped_column(String(20), default="normal")
    recovery_code_hash: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class EmergencyActionLog(Base):
    """Module 6: Audit trail of all emergency responses & owner overrides."""
    __tablename__ = "emergency_action_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    risk_level: Mapped[str] = mapped_column(String(20))  # LOW | MEDIUM | HIGH | CRITICAL | RECOVERY
    action_taken: Mapped[str] = mapped_column(String(120))
    reason: Mapped[str] = mapped_column(Text, default="")
    triggered_by: Mapped[str] = mapped_column(String(60), default="owner")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class PrivacyAuditFinding(Base):
    """Module 7: Privacy Leak Detector findings."""
    __tablename__ = "privacy_audit_findings"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    category: Mapped[str] = mapped_column(String(48))  # permissions | account | sessions | configuration
    title: Mapped[str] = mapped_column(String(180))
    severity: Mapped[str] = mapped_column(String(20), default="medium")
    status: Mapped[str] = mapped_column(String(24), default="open")  # open | resolved
    evidence: Mapped[str] = mapped_column(Text, default="")
    recommendation: Mapped[str] = mapped_column(Text, default="")
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class GuestTrustAssessment(Base):
    """Module 8: Dynamic Trust Score for authorized guest sessions."""
    __tablename__ = "guest_trust_assessments"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    grant_id: Mapped[int] = mapped_column(ForeignKey("access_grants.id"), index=True)
    trust_score: Mapped[int] = mapped_column(Integer, default=100)
    trust_tier: Mapped[str] = mapped_column(String(24), default="high")  # high | moderate | low | reapproval_required
    reasons_json: Mapped[str] = mapped_column(Text, default="[]")
    requires_reapproval: Mapped[bool] = mapped_column(Boolean, default=False)
    evaluated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class DecoyProfile(Base):
    """Module 9: AI Decoy Environment opt-in owner-configured profile."""
    __tablename__ = "decoy_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    decoy_pin_hash: Mapped[str] = mapped_column(String(255), default="")
    workspace_title: Mapped[str] = mapped_column(String(120), default="Personal Notes & Tasks")
    decoy_notes_json: Mapped[str] = mapped_column(Text, default="[]")
    notify_owner_on_access: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DecoyAccessEvent(Base):
    """Module 9: Logged decoy workspace access events."""
    __tablename__ = "decoy_access_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    device_label: Mapped[str] = mapped_column(String(120), default="")
    ip_address: Mapped[str] = mapped_column(String(64), default="")
    latitude: Mapped[str] = mapped_column(String(32), default="")
    longitude: Mapped[str] = mapped_column(String(32), default="")
    owner_notified: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class SafetyJourney(Base):
    """Module 10: Safety Journey Intelligence."""
    __tablename__ = "safety_journeys"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    destination: Mapped[str] = mapped_column(String(240))
    expected_arrival_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(24), default="active")  # active | completed | overdue | escalated | cancelled
    share_location: Mapped[bool] = mapped_column(Boolean, default=False)
    last_latitude: Mapped[str] = mapped_column(String(32), default="")
    last_longitude: Mapped[str] = mapped_column(String(32), default="")
    contact_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    escalation_minutes: Mapped[int] = mapped_column(Integer, default=15)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    completed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=True)


class JourneyCheckin(Base):
    """Module 10: Safety Journey check-in records."""
    __tablename__ = "journey_checkins"
    id: Mapped[int] = mapped_column(primary_key=True)
    journey_id: Mapped[int] = mapped_column(ForeignKey("safety_journeys.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    status: Mapped[str] = mapped_column(String(24), default="safe")  # safe | delayed | sos
    note: Mapped[str] = mapped_column(Text, default="")
    latitude: Mapped[str] = mapped_column(String(32), default="")
    longitude: Mapped[str] = mapped_column(String(32), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
