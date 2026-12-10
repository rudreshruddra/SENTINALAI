"""SentinelAI 4.0 core intelligence services (Modules 1, 2, 3, 7, 8)."""
from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.config import BACKEND_DIR, get_settings
from app.models import (
    AccessGrant,
    AccessLog,
    Device,
    DeviceTrustRecord,
    EvidenceAccessLog,
    EvidenceIntegrityCheck,
    EvidenceVaultItem,
    ForensicCase,
    GuardSettings,
    GuestTrustAssessment,
    IntrusionIncident,
    LiveLocationState,
    NotificationPreference,
    PrivacyAuditFinding,
    SecurityEvent,
    ThreatAssessment,
    User,
    UserProfile,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def compute_sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sign_manifest(evidence_uid: str, sha256_hash: str, captured_iso: str) -> str:
    secret = get_settings().jwt_secret.encode("utf-8")
    payload = f"{evidence_uid}|{sha256_hash}|{captured_iso}".encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


# ==============================================================================
# MODULE 1: AI BEHAVIORAL THREAT PREDICTION
# ==============================================================================

def evaluate_behavioral_threat(db: Session, user: User) -> ThreatAssessment:
    """Transparent, explainable rule-based behavioral risk scoring (0-100)."""
    now = _utcnow()
    since_24h = now - timedelta(hours=24)
    since_7d = now - timedelta(days=7)

    events_7d = db.scalars(
        select(SecurityEvent)
        .where(SecurityEvent.user_id == user.id, SecurityEvent.occurred_at >= since_7d)
        .order_by(desc(SecurityEvent.occurred_at))
    ).all()
    incidents_7d = db.scalars(
        select(IntrusionIncident)
        .where(IntrusionIncident.user_id == user.id, IntrusionIncident.created_at >= since_7d)
        .order_by(desc(IntrusionIncident.created_at))
    ).all()
    access_logs_7d = db.scalars(
        select(AccessLog)
        .where(AccessLog.user_id == user.id, AccessLog.created_at >= since_7d)
        .order_by(desc(AccessLog.created_at))
    ).all()
    devices = db.scalars(select(Device).where(Device.user_id == user.id)).all()
    trust_records = {
        r.device_id: r
        for r in db.scalars(select(DeviceTrustRecord).where(DeviceTrustRecord.user_id == user.id)).all()
    }
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))

    score = 0
    factors: list[dict] = []
    recommendations: list[str] = []

    # 1. Repeated failed authentication attempts
    failed_logins = int(user.failed_logins or 0)
    if failed_logins >= 3:
        pts = min(25, failed_logins * 5)
        score += pts
        factors.append({
            "code": "repeated_failed_auth",
            "title": "Repeated failed sign-in attempts",
            "weight": pts,
            "detail": f"{failed_logins} consecutive failed password attempts recorded on your account.",
        })
        recommendations.append("Review recent sign-in activity and rotate your account password if unrecognized.")
    elif failed_logins > 0:
        pts = failed_logins * 4
        score += pts
        factors.append({
            "code": "failed_auth_notice",
            "title": "Recent failed sign-in",
            "weight": pts,
            "detail": f"{failed_logins} failed sign-in attempt(s) recorded.",
        })

    # 2. Recent intrusion incidents / unreviewed captures
    unreviewed_incidents = [i for i in incidents_7d if not i.reviewed]
    if unreviewed_incidents:
        pts = min(30, len(unreviewed_incidents) * 10)
        score += pts
        factors.append({
            "code": "unreviewed_intrusions",
            "title": "Unreviewed intrusion incidents",
            "weight": pts,
            "detail": f"{len(unreviewed_incidents)} intrusion incident(s) captured in the last 7 days have not been reviewed.",
        })
        recommendations.append("Inspect unreviewed incidents in Incident Investigation and lock evidence hashes in Evidence Vault.")

    # 3. High/critical security events in last 24h
    high_24h = [
        e for e in events_7d
        if (_aware(e.occurred_at) or now) >= since_24h and (e.severity or "").lower() in {"high", "critical"}
    ]
    if high_24h:
        pts = min(25, len(high_24h) * 8)
        score += pts
        factors.append({
            "code": "recent_high_alerts",
            "title": "Elevated high-severity alerts (24h)",
            "weight": pts,
            "detail": f"{len(high_24h)} high/critical security alert(s) triggered in the past 24 hours.",
        })
        recommendations.append("Run a Digital Crime Scene Reconstruction to correlate recent high-severity events.")

    # 4. Denied / abnormal access sequences
    denied_logs = [a for a in access_logs_7d if (a.outcome or "").lower() in {"denied", "alarm", "failed", "blocked"}]
    if denied_logs:
        pts = min(20, len(denied_logs) * 6)
        score += pts
        factors.append({
            "code": "abnormal_access_sequence",
            "title": "Denied or blocked access attempts",
            "weight": pts,
            "detail": f"{len(denied_logs)} denied/blocked access log(s) detected in the past 7 days.",
        })
        recommendations.append("Audit active guest grants in Trust Management and revoke unused sessions.")

    # 5. Unusual late-night activity (00:00-04:59 UTC)
    night_events = [
        e for e in events_7d
        if (_aware(e.occurred_at) or now).hour in {0, 1, 2, 3, 4} and (e.severity or "").lower() != "low"
    ]
    if len(night_events) >= 2:
        pts = min(12, len(night_events) * 3)
        score += pts
        factors.append({
            "code": "unusual_time_pattern",
            "title": "Off-hours security activity",
            "weight": pts,
            "detail": f"{len(night_events)} non-low security events occurred during late-night hours (00:00–05:00 UTC).",
        })

    # 6. Unfamiliar / revoked / under-review devices
    untrusted_devices = [
        d for d in devices
        if d.id in trust_records and trust_records[d.id].trust_status in {"review", "revoked"}
    ]
    if untrusted_devices:
        pts = min(15, len(untrusted_devices) * 8)
        score += pts
        factors.append({
            "code": "untrusted_devices",
            "title": "Unfamiliar or revoked devices detected",
            "weight": pts,
            "detail": f"{len(untrusted_devices)} device(s) flagged as review or revoked in Guardian Network.",
        })
        recommendations.append("Verify connected devices in Guardian Network and revoke sessions for unrecognized hardware.")

    # 7. Weak guard posture (missing PIN or owner face)
    if not guard or not guard.pin_hash:
        score += 8
        factors.append({
            "code": "guard_pin_missing",
            "title": "Owner Guard PIN not configured",
            "weight": 8,
            "detail": "Device Guardian PIN is not set, reducing local lock resilience.",
        })
        recommendations.append("Set an Owner Guard PIN in Device Guardian to harden local access control.")

    score = max(0, min(100, score))
    if score >= 75:
        level = "critical"
    elif score >= 50:
        level = "high"
    elif score >= 25:
        level = "medium"
    else:
        level = "low"

    if not factors:
        factors.append({
            "code": "baseline_normal",
            "title": "Baseline behavioral activity normal",
            "weight": 0,
            "detail": "No anomalous authentication, intrusion, or device patterns detected in the past 7 days.",
        })
    if not recommendations:
        recommendations.append("Maintain current security posture and periodically verify evidence integrity hashes.")

    metrics = {
        "events_7d": len(events_7d),
        "high_alerts_24h": len(high_24h),
        "incidents_7d": len(incidents_7d),
        "unreviewed_incidents": len(unreviewed_incidents),
        "denied_access_7d": len(denied_logs),
        "registered_devices": len(devices),
        "failed_logins": failed_logins,
        "disclaimer": "Risk score is an explainable heuristic indicator and does not guarantee an active attack.",
    }

    row = ThreatAssessment(
        user_id=user.id,
        risk_score=score,
        risk_level=level,
        factors_json=json.dumps(factors),
        recommendations_json=json.dumps(recommendations),
        metrics_json=json.dumps(metrics),
        model_version="sentinel-rule-v4.0",
        created_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


# ==============================================================================
# MODULE 2: AI DIGITAL CRIME SCENE RECONSTRUCTION
# ==============================================================================

def correlate_forensic_case(db: Session, user: User, case: ForensicCase, hours: int = 72) -> ForensicCase:
    """Correlate real auth, GPS, device, access, and intrusion events into a chronological timeline."""
    now = _utcnow()
    since = now - timedelta(hours=max(1, min(hours, 720)))

    events = db.scalars(
        select(SecurityEvent)
        .where(SecurityEvent.user_id == user.id, SecurityEvent.occurred_at >= since)
        .order_by(SecurityEvent.occurred_at.asc())
    ).all()
    incidents = db.scalars(
        select(IntrusionIncident)
        .where(IntrusionIncident.user_id == user.id, IntrusionIncident.created_at >= since)
        .order_by(IntrusionIncident.created_at.asc())
    ).all()
    access_logs = db.scalars(
        select(AccessLog)
        .where(AccessLog.user_id == user.id, AccessLog.created_at >= since)
        .order_by(AccessLog.created_at.asc())
    ).all()
    location = db.scalar(select(LiveLocationState).where(LiveLocationState.user_id == user.id))
    vault_items = db.scalars(select(EvidenceVaultItem).where(EvidenceVaultItem.user_id == user.id)).all()

    timeline: list[dict] = []
    observed_facts: list[str] = []
    evidence_gaps: list[str] = []
    ai_interpretations: list[str] = []

    for ev in events:
        ts = (_aware(ev.occurred_at) or now).isoformat()
        timeline.append({
            "timestamp": ts,
            "source": "security_event",
            "category": "security_event",
            "severity": ev.severity,
            "title": ev.title,
            "detail": ev.description,
            "record_id": ev.id,
        })
    for inc in incidents:
        ts = (_aware(inc.created_at) or now).isoformat()
        timeline.append({
            "timestamp": ts,
            "source": "intrusion_incident",
            "category": inc.kind,
            "severity": "high" if inc.alarm_triggered else "medium",
            "title": f"Intrusion capture: {inc.device_label or 'Unknown device'}",
            "detail": f"Attempts: {inc.attempts}. Media: {inc.content_type or 'none'}. Reviewed: {inc.reviewed}.",
            "record_id": inc.id,
            "media_path": inc.evidence_file,
        })
    for al in access_logs:
        ts = (_aware(al.created_at) or now).isoformat()
        timeline.append({
            "timestamp": ts,
            "source": "access_log",
            "category": al.mode,
            "severity": "high" if (al.outcome or "").lower() in {"denied", "alarm"} else "low",
            "title": f"Access {al.outcome}: {al.person_name or 'Unknown'}",
            "detail": al.detail or f"Mode {al.mode}",
            "record_id": al.id,
        })

    if location and location.latitude and location.longitude:
        ts = (_aware(location.updated_at) or now).isoformat()
        timeline.append({
            "timestamp": ts,
            "source": "gps_telemetry",
            "category": "location",
            "severity": "medium" if location.outside_zones else "low",
            "title": "Latest recorded GPS coordinate",
            "detail": f"Lat {location.latitude}, Lng {location.longitude} (±{location.accuracy_meters}m). Outside zones: {location.outside_zones or 'None'}.",
            "record_id": location.id,
        })
        observed_facts.append(
            f"GPS telemetry recorded coordinates ({location.latitude}, {location.longitude}) with ±{location.accuracy_meters}m accuracy."
        )
    else:
        evidence_gaps.append("No live GPS telemetry was recorded during this investigation window.")

    timeline.sort(key=lambda item: item["timestamp"])

    observed_facts.append(f"Collected {len(events)} security event(s), {len(incidents)} intrusion incident(s), and {len(access_logs)} access log(s) over the past {hours}h.")
    if incidents:
        with_media = sum(1 for i in incidents if i.evidence_file)
        observed_facts.append(f"{with_media} of {len(incidents)} intrusion incident(s) include captured camera/video media.")
        if with_media < len(incidents):
            evidence_gaps.append(f"{len(incidents) - with_media} intrusion incident(s) have metadata only with no attached camera media.")
    else:
        evidence_gaps.append("No intrusion camera captures were recorded in this window.")

    if not vault_items:
        evidence_gaps.append("No SHA-256 signed evidence records are currently locked in the Evidence Vault.")

    # Clear separation of AI interpretations from observed facts
    high_count = sum(1 for t in timeline if t["severity"] in {"high", "critical"})
    if high_count >= 3:
        case.severity = "critical"
        ai_interpretations.append(
            "AI Interpretation (Heuristic): Cluster of 3+ high-severity events suggests possible repeated unauthorized access attempts. Verify manually."
        )
    elif high_count >= 1:
        case.severity = "high"
        ai_interpretations.append(
            "AI Interpretation (Heuristic): At least one high-severity event occurred in this timeframe; correlate with physical device possession."
        )
    else:
        case.severity = "low" if not timeline else "medium"
        ai_interpretations.append(
            "AI Interpretation (Heuristic): No high-severity burst detected; timeline reflects routine or low-severity device activity."
        )

    if location and location.outside_zones:
        ai_interpretations.append(
            f"AI Interpretation (Heuristic): Device reported outside configured boundary ({location.outside_zones}); confirm whether owner authorized travel."
        )

    case.summary = (
        f"Correlated {len(timeline)} chronological event(s) across auth, access, intrusion, and GPS sources "
        f"with {len(evidence_gaps)} identified evidence gap(s)."
    )
    case.observed_facts_json = json.dumps(observed_facts)
    case.ai_interpretation_json = json.dumps(ai_interpretations)
    case.evidence_gaps_json = json.dumps(evidence_gaps)
    case.timeline_json = json.dumps(timeline)
    case.linked_evidence_ids_json = json.dumps([v.id for v in vault_items[:20]])
    case.updated_at = now
    db.commit()
    db.refresh(case)
    return case


# ==============================================================================
# MODULE 3: TAMPER-EVIDENT EVIDENCE VAULT
# ==============================================================================

def _resolve_disk_path(storage_path: str) -> Path | None:
    if not storage_path:
        return None
    if storage_path.startswith("/uploads/"):
        rel = storage_path[len("/uploads/"):]
        return BACKEND_DIR / "uploads" / rel
    p = Path(storage_path)
    if p.is_absolute():
        return p
    return BACKEND_DIR / storage_path


def sync_incidents_to_vault(db: Session, user: User, ip_address: str = "") -> int:
    """Import any IntrusionIncident records with media/metadata into Tamper-Evident Evidence Vault."""
    incidents = db.scalars(
        select(IntrusionIncident).where(IntrusionIncident.user_id == user.id).order_by(desc(IntrusionIncident.created_at))
    ).all()
    existing_ids = {
        row.incident_id
        for row in db.scalars(select(EvidenceVaultItem).where(EvidenceVaultItem.user_id == user.id)).all()
        if row.incident_id is not None
    }
    created = 0
    now = _utcnow()
    for inc in incidents:
        if inc.id in existing_ids:
            continue
        disk_path = _resolve_disk_path(inc.evidence_file)
        if disk_path and disk_path.exists() and disk_path.is_file():
            data = disk_path.read_bytes()
            sha = compute_sha256_bytes(data)
            size = len(data)
            fname = disk_path.name
            storage = inc.evidence_file
            mime = inc.content_type or ("video/webm" if fname.endswith(".webm") else "image/jpeg")
        else:
            manifest_bytes = json.dumps({
                "incident_id": inc.id,
                "kind": inc.kind,
                "device_label": inc.device_label,
                "attempts": inc.attempts,
                "created_at": (_aware(inc.created_at) or now).isoformat(),
            }, sort_keys=True).encode("utf-8")
            sha = compute_sha256_bytes(manifest_bytes)
            size = len(manifest_bytes)
            fname = f"incident-{inc.id}-metadata.json"
            storage = ""
            mime = "application/json"

        uid = f"EVD-{uuid4().hex[:12].upper()}"
        captured_dt = _aware(inc.created_at) or now
        sig = sign_manifest(uid, sha, captured_dt.isoformat())
        item = EvidenceVaultItem(
            evidence_uid=uid,
            user_id=user.id,
            incident_id=inc.id,
            original_filename=fname,
            storage_path=storage,
            mime_type=mime,
            file_size=size,
            sha256_hash=sha,
            manifest_signature=sig,
            integrity_status="verified",
            notes=f"Synced from intrusion incident #{inc.id} ({inc.device_label or 'device'})",
            captured_at=captured_dt,
            uploaded_at=now,
            last_verified_at=now,
        )
        db.add(item)
        db.flush()
        db.add(EvidenceAccessLog(
            vault_item_id=item.id,
            user_id=user.id,
            actor_email=user.email,
            action="created",
            ip_address=ip_address,
            detail=f"Sealed with SHA-256 {sha[:16]}... and HMAC-SHA256 manifest signature.",
            created_at=now,
        ))
        created += 1
    if created:
        db.commit()
    return created


def verify_vault_item(db: Session, user: User, item: EvidenceVaultItem, ip_address: str = "") -> EvidenceIntegrityCheck:
    """Re-hash underlying file bytes and verify HMAC-SHA256 manifest signature."""
    now = _utcnow()
    expected_sig = sign_manifest(item.evidence_uid, item.sha256_hash, (_aware(item.captured_at) or now).isoformat())
    sig_ok = hmac.compare_digest(expected_sig, item.manifest_signature or "")

    actual_sha = item.sha256_hash
    status = "verified"
    detail = "SHA-256 digest and HMAC manifest signature match sealed record."

    if item.storage_path:
        disk_path = _resolve_disk_path(item.storage_path)
        if not disk_path or not disk_path.exists():
            actual_sha = ""
            status = "missing_file"
            detail = "Underlying evidence file is missing from storage path."
        else:
            actual_sha = compute_sha256_bytes(disk_path.read_bytes())
            if actual_sha != item.sha256_hash:
                status = "tampered"
                detail = f"TAMPERING DETECTED: file SHA-256 ({actual_sha[:16]}...) does not match sealed hash ({item.sha256_hash[:16]}...)."
            elif not sig_ok:
                status = "tampered"
                detail = "TAMPERING DETECTED: manifest HMAC signature mismatch."
    else:
        if not sig_ok:
            status = "tampered"
            detail = "TAMPERING DETECTED: metadata manifest signature mismatch."

    item.integrity_status = status
    item.last_verified_at = now

    check = EvidenceIntegrityCheck(
        vault_item_id=item.id,
        user_id=user.id,
        expected_sha256=item.sha256_hash,
        actual_sha256=actual_sha,
        status=status,
        detail=detail,
        checked_at=now,
    )
    db.add(check)
    db.add(EvidenceAccessLog(
        vault_item_id=item.id,
        user_id=user.id,
        actor_email=user.email,
        action="verified",
        ip_address=ip_address,
        detail=f"Integrity check result: {status}. {detail}",
        created_at=now,
    ))
    db.commit()
    db.refresh(check)
    return check


# ==============================================================================
# MODULE 7: PRIVACY LEAK DETECTOR
# ==============================================================================

def run_privacy_scan(db: Session, user: User, client_permissions: dict | None = None) -> list[PrivacyAuditFinding]:
    """Inspect supported permissions, account hardening, active sessions, and guard settings."""
    now = _utcnow()
    guard = db.scalar(select(GuardSettings).where(GuardSettings.user_id == user.id))
    prefs = db.scalar(select(NotificationPreference).where(NotificationPreference.user_id == user.id))
    devices = db.scalars(select(Device).where(Device.user_id == user.id)).all()
    grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all()  # noqa: E712

    # Mark previous open findings resolved before fresh scan
    old_findings = db.scalars(
        select(PrivacyAuditFinding).where(PrivacyAuditFinding.user_id == user.id, PrivacyAuditFinding.status == "open")
    ).all()
    for f in old_findings:
        f.status = "superseded"

    findings_specs: list[tuple[str, str, str, str, str]] = []

    if not user.email_verified:
        findings_specs.append((
            "account",
            "Email address not verified",
            "high",
            f"Account {user.email} has email_verified=False.",
            "Verify your email address to protect recovery workflows and security alert delivery.",
        ))

    if not guard or not guard.pin_hash:
        findings_specs.append((
            "configuration",
            "Owner Device Guardian PIN missing",
            "high",
            "No owner PIN hash is configured in guard_settings.",
            "Configure a 4–8 digit Owner PIN in Device Guardian.",
        ))

    if guard and not guard.owner_face_path:
        findings_specs.append((
            "configuration",
            "Owner facial identity not enrolled",
            "medium",
            "Owner face reference is empty; duplicate-face protection against guests is weaker.",
            "Enroll your Owner Face Identity in Device Guardian.",
        ))

    if guard and not guard.lock_on_move:
        findings_specs.append((
            "configuration",
            "Movement-range lock disabled",
            "low",
            "guard_settings.lock_on_move is disabled.",
            "Enable movement-range lock if you lend your device to guests.",
        ))

    if prefs and not prefs.lockdown_on_security_error:
        findings_specs.append((
            "configuration",
            "Auto-lockdown on security error disabled",
            "medium",
            "notification_preferences.lockdown_on_security_error is False.",
            "Enable automatic lockdown on security errors in Settings.",
        ))

    if len(grants) >= 5:
        findings_specs.append((
            "sessions",
            "High number of active guest access grants",
            "medium",
            f"{len(grants)} active guest grants currently exist.",
            "Review active guest grants in Trust Management and revoke unneeded access.",
        ))

    if len(devices) >= 4:
        findings_specs.append((
            "sessions",
            "Multiple registered devices connected",
            "low",
            f"{len(devices)} registered devices are linked to this account.",
            "Audit connected devices in Guardian Network and revoke stale devices.",
        ))

    perms = client_permissions or {}
    if perms.get("geolocation") == "denied":
        findings_specs.append((
            "permissions",
            "Location permission denied on this device",
            "medium",
            "Browser/Android reported geolocation=denied.",
            "Grant location permission only if you use Movement-Range Lock or Safety Journey.",
        ))
    if perms.get("camera") == "denied":
        findings_specs.append((
            "permissions",
            "Camera permission denied on this device",
            "medium",
            "Browser/Android reported camera=denied.",
            "Grant camera permission if you want intrusion snapshots or face verification.",
        ))
    if perms.get("notifications") == "denied":
        findings_specs.append((
            "permissions",
            "Push/browser notifications blocked",
            "low",
            "Browser/Android reported notifications=denied.",
            "Enable notifications to receive real-time emergency and decoy access alerts.",
        ))

    if not findings_specs:
        findings_specs.append((
            "account",
            "No privacy or configuration leaks detected",
            "info",
            "Account verification, Guardian PIN, owner face, sessions, and supported permissions passed audit.",
            "Re-run privacy scans whenever you add new devices or change Android permissions.",
        ))

    created: list[PrivacyAuditFinding] = []
    for category, title, severity, evidence, rec in findings_specs:
        row = PrivacyAuditFinding(
            user_id=user.id,
            category=category,
            title=title,
            severity=severity,
            status="open" if severity != "info" else "resolved",
            evidence=evidence,
            recommendation=rec,
            scanned_at=now,
        )
        db.add(row)
        created.append(row)
    db.commit()
    for row in created:
        db.refresh(row)
    return created


# ==============================================================================
# MODULE 8: DYNAMIC TRUST SCORE
# ==============================================================================

def evaluate_guest_trust(db: Session, user: User) -> list[dict]:
    """Compute transparent 0-100 dynamic trust score for every authorized guest grant."""
    now = _utcnow()
    grants = db.scalars(
        select(AccessGrant).where(AccessGrant.user_id == user.id).order_by(desc(AccessGrant.created_at))
    ).all()
    logs = db.scalars(
        select(AccessLog).where(AccessLog.user_id == user.id).order_by(desc(AccessLog.created_at))
    ).all()

    results: list[dict] = []
    for g in grants:
        g_logs = [l for l in logs if l.grant_id == g.id or (l.person_name and l.person_name == g.name)]
        score = 100
        reasons: list[str] = []
        requires_reapproval = False

        if not g.active:
            score -= 50
            reasons.append("Grant is currently revoked (-50).")
            requires_reapproval = True

        exp = _aware(g.expires_at)
        if exp and exp < now:
            score -= 35
            reasons.append("Access grant has expired (-35).")
            requires_reapproval = True
        elif exp and (exp - now) < timedelta(hours=2):
            score -= 10
            reasons.append("Access grant expires within 2 hours (-10).")

        denied = [l for l in g_logs if (l.outcome or "").lower() in {"denied", "alarm", "failed", "blocked"}]
        if denied:
            deduct = min(40, len(denied) * 15)
            score -= deduct
            reasons.append(f"{len(denied)} denied/alarm access event(s) associated with this guest (-{deduct}).")
            if len(denied) >= 2:
                requires_reapproval = True

        if not g.face_path:
            score -= 10
            reasons.append("No reference face photo enrolled on this grant (-10).")

        if not reasons:
            reasons.append("Active grant with valid expiry and clean access history.")

        score = max(0, min(100, score))
        if requires_reapproval or score < 40:
            tier = "reapproval_required"
        elif score >= 80:
            tier = "high"
        elif score >= 55:
            tier = "moderate"
        else:
            tier = "low"

        assessment = GuestTrustAssessment(
            user_id=user.id,
            grant_id=g.id,
            trust_score=score,
            trust_tier=tier,
            reasons_json=json.dumps(reasons),
            requires_reapproval=requires_reapproval,
            evaluated_at=now,
        )
        db.add(assessment)
        results.append({
            "grant_id": g.id,
            "name": g.name,
            "relationship": g.relationship,
            "active": bool(g.active),
            "expires_at": exp.isoformat() if exp else None,
            "last_used_at": (_aware(g.last_used_at).isoformat() if g.last_used_at else None),
            "trust_score": score,
            "trust_tier": tier,
            "requires_reapproval": requires_reapproval,
            "reasons": reasons,
            "recent_events": len(g_logs),
            "face_path": g.face_path or "",
        })
    db.commit()
    return results
