"""SentinelAI 4.0 Ultimate Edition REST API Router (Modules 1-10)."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.config import BACKEND_DIR
from app.core.security import current_user, hash_password, verify_password
from app.database import get_db
from app.models import (
    AccessGrant,
    DecoyAccessEvent,
    DecoyProfile,
    Device,
    DeviceTrustRecord,
    EmergencyActionLog,
    EmergencyPolicy,
    EvidenceAccessLog,
    EvidenceIntegrityCheck,
    EvidenceVaultItem,
    ForensicCase,
    GuardSettings,
    IntrusionIncident,
    JourneyCheckin,
    OfflineSyncEvent,
    PrivacyAuditFinding,
    SafetyJourney,
    SecurityEvent,
    ThreatAssessment,
    TrustedContact,
    User,
)
from app.services.notify import record_event
from app.services.realtime import hub
from app.services.sentinel_v4 import (
    compute_sha256_bytes,
    correlate_forensic_case,
    evaluate_behavioral_threat,
    evaluate_guest_trust,
    run_privacy_scan,
    sign_manifest,
    sync_incidents_to_vault,
    verify_vault_item,
)

router = APIRouter(prefix="/v4", tags=["SentinelAI 4.0"])
VAULT_DIR = BACKEND_DIR / "uploads" / "vault"
VAULT_DIR.mkdir(parents=True, exist_ok=True)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _jload(raw: str | None, fallback: Any):
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except Exception:
        return fallback


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else ""


# ==============================================================================
# OVERVIEW AGGREGATION (COMMAND CENTER)
# ==============================================================================

@router.get("/overview")
def v4_overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    latest_threat = db.scalar(
        select(ThreatAssessment)
        .where(ThreatAssessment.user_id == user.id)
        .order_by(desc(ThreatAssessment.created_at))
    )
    if not latest_threat:
        latest_threat = evaluate_behavioral_threat(db, user)

    devices = db.scalars(select(Device).where(Device.user_id == user.id)).all()
    incidents = db.scalars(select(IntrusionIncident).where(IntrusionIncident.user_id == user.id)).all()
    vault_items = db.scalars(select(EvidenceVaultItem).where(EvidenceVaultItem.user_id == user.id)).all()
    cases = db.scalars(select(ForensicCase).where(ForensicCase.user_id == user.id)).all()
    synced_events = db.scalars(select(OfflineSyncEvent).where(OfflineSyncEvent.user_id == user.id)).all()
    policy = db.scalar(select(EmergencyPolicy).where(EmergencyPolicy.user_id == user.id))
    privacy_open = db.scalars(
        select(PrivacyAuditFinding).where(PrivacyAuditFinding.user_id == user.id, PrivacyAuditFinding.status == "open")
    ).all()
    active_journeys = db.scalars(
        select(SafetyJourney).where(SafetyJourney.user_id == user.id, SafetyJourney.status.in_(["active", "overdue", "escalated"]))
    ).all()
    decoy = db.scalar(select(DecoyProfile).where(DecoyProfile.user_id == user.id))
    recent_events = db.scalars(
        select(SecurityEvent)
        .where(SecurityEvent.user_id == user.id)
        .order_by(desc(SecurityEvent.occurred_at))
        .limit(8)
    ).all()

    verified_vault = sum(1 for v in vault_items if v.integrity_status == "verified")
    tampered_vault = sum(1 for v in vault_items if v.integrity_status != "verified")

    return {
        "edition": "SentinelAI 4.0 Ultimate",
        "protection_status": "lockdown" if (policy and policy.lockdown_active) else ("elevated" if latest_threat.risk_score >= 50 else "protected"),
        "threat_risk_score": latest_threat.risk_score,
        "threat_risk_level": latest_threat.risk_level,
        "registered_devices": len(devices),
        "recent_incidents": len(incidents),
        "forensic_cases": len(cases),
        "evidence_vault": {
            "total": len(vault_items),
            "verified": verified_vault,
            "tampered_or_missing": tampered_vault,
        },
        "offline_synced_events": len(synced_events),
        "emergency_lockdown_active": bool(policy and policy.lockdown_active),
        "emergency_level": policy.active_level if policy else "normal",
        "privacy_open_findings": len(privacy_open),
        "active_journeys": len(active_journeys),
        "decoy_enabled": bool(decoy and decoy.enabled),
        "recent_timeline": [
            {
                "id": e.id,
                "type": "security_event",
                "severity": e.severity,
                "title": e.title,
                "detail": e.description,
                "created_at": e.occurred_at,
            }
            for e in recent_events
        ],
    }


# ==============================================================================
# MODULE 1: AI BEHAVIORAL THREAT PREDICTION
# ==============================================================================

def _serialize_threat(row: ThreatAssessment) -> dict:
    return {
        "id": row.id,
        "risk_score": row.risk_score,
        "risk_level": row.risk_level,
        "factors": _jload(row.factors_json, []),
        "recommendations": _jload(row.recommendations_json, []),
        "metrics": _jload(row.metrics_json, {}),
        "model_version": row.model_version,
        "created_at": row.created_at,
    }


@router.get("/threats/predict")
def get_threat_prediction(user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.scalar(
        select(ThreatAssessment)
        .where(ThreatAssessment.user_id == user.id)
        .order_by(desc(ThreatAssessment.created_at))
    )
    if not row:
        row = evaluate_behavioral_threat(db, user)
    return _serialize_threat(row)


@router.post("/threats/analyze")
def run_threat_analysis(user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = evaluate_behavioral_threat(db, user)
    return _serialize_threat(row)


@router.get("/threats/history")
def threat_history(limit: int = 20, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ThreatAssessment)
        .where(ThreatAssessment.user_id == user.id)
        .order_by(desc(ThreatAssessment.created_at))
        .limit(max(1, min(limit, 100)))
    ).all()
    return [_serialize_threat(r) for r in rows]


# ==============================================================================
# MODULE 2: AI DIGITAL CRIME SCENE RECONSTRUCTION
# ==============================================================================

class ForensicCaseCreateIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    hours: int = Field(default=72, ge=1, le=720)


def _serialize_case(c: ForensicCase) -> dict:
    return {
        "id": c.id,
        "case_code": c.case_code,
        "title": c.title,
        "severity": c.severity,
        "status": c.status,
        "summary": c.summary,
        "observed_facts": _jload(c.observed_facts_json, []),
        "ai_interpretations": _jload(c.ai_interpretation_json, []),
        "evidence_gaps": _jload(c.evidence_gaps_json, []),
        "timeline": _jload(c.timeline_json, []),
        "linked_evidence_ids": _jload(c.linked_evidence_ids_json, []),
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }


@router.get("/investigations")
def list_investigations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ForensicCase).where(ForensicCase.user_id == user.id).order_by(desc(ForensicCase.created_at))
    ).all()
    return [_serialize_case(c) for c in rows]


@router.post("/investigations")
def create_investigation(body: ForensicCaseCreateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    case = ForensicCase(
        user_id=user.id,
        case_code=f"CASE-{uuid4().hex[:8].upper()}",
        title=body.title.strip(),
        severity="medium",
        status="open",
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    correlate_forensic_case(db, user, case, hours=body.hours)
    return _serialize_case(case)


@router.get("/investigations/{case_id}")
def get_investigation(case_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    case = db.get(ForensicCase, case_id)
    if not case or case.user_id != user.id:
        raise HTTPException(404, "Forensic case not found")
    return _serialize_case(case)


@router.post("/investigations/{case_id}/correlate")
def recorrelate_investigation(case_id: int, hours: int = 72, user: User = Depends(current_user), db: Session = Depends(get_db)):
    case = db.get(ForensicCase, case_id)
    if not case or case.user_id != user.id:
        raise HTTPException(404, "Forensic case not found")
    correlate_forensic_case(db, user, case, hours=hours)
    return _serialize_case(case)


@router.get("/investigations/{case_id}/report")
def investigation_report(case_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    case = db.get(ForensicCase, case_id)
    if not case or case.user_id != user.id:
        raise HTTPException(404, "Forensic case not found")
    data = _serialize_case(case)
    data["generated_at"] = _utcnow().isoformat()
    data["owner_email"] = user.email
    data["forensic_notice"] = (
        "Observed facts reflect persisted database records with original timestamps. "
        "AI interpretations are clearly separated heuristic summaries."
    )
    return data


# ==============================================================================
# MODULE 3: TAMPER-EVIDENT EVIDENCE VAULT
# ==============================================================================

def _serialize_vault_item(v: EvidenceVaultItem) -> dict:
    return {
        "id": v.id,
        "evidence_uid": v.evidence_uid,
        "incident_id": v.incident_id,
        "case_id": v.case_id,
        "original_filename": v.original_filename,
        "storage_path": v.storage_path,
        "mime_type": v.mime_type,
        "file_size": v.file_size,
        "sha256_hash": v.sha256_hash,
        "manifest_signature": v.manifest_signature,
        "integrity_status": v.integrity_status,
        "notes": v.notes,
        "captured_at": v.captured_at,
        "uploaded_at": v.uploaded_at,
        "last_verified_at": v.last_verified_at,
    }


@router.get("/vault")
def list_vault(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sync_incidents_to_vault(db, user, _client_ip(request))
    rows = db.scalars(
        select(EvidenceVaultItem).where(EvidenceVaultItem.user_id == user.id).order_by(desc(EvidenceVaultItem.uploaded_at))
    ).all()
    return [_serialize_vault_item(r) for r in rows]


@router.post("/vault/sync-incidents")
def vault_sync_incidents(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    added = sync_incidents_to_vault(db, user, _client_ip(request))
    return {"synced_count": added}


@router.post("/vault/upload")
async def vault_upload(
    request: Request,
    file: UploadFile = File(...),
    notes: str = Form(""),
    case_id: int | None = Form(None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    content = await file.read()
    if not content:
        raise HTTPException(400, "Empty file cannot be sealed into the Evidence Vault")
    if len(content) > 15_000_000:
        raise HTTPException(413, "Evidence file must be smaller than 15 MB")

    safe_name = Path(file.filename or "evidence.bin").name.replace("..", "")
    uid = f"EVD-{uuid4().hex[:12].upper()}"
    disk_name = f"{user.id}-{uid}-{safe_name}"
    target = VAULT_DIR / disk_name
    target.write_bytes(content)

    now = _utcnow()
    sha = compute_sha256_bytes(content)
    sig = sign_manifest(uid, sha, now.isoformat())
    item = EvidenceVaultItem(
        evidence_uid=uid,
        user_id=user.id,
        case_id=case_id,
        original_filename=safe_name,
        storage_path=f"/uploads/vault/{disk_name}",
        mime_type=file.content_type or "application/octet-stream",
        file_size=len(content),
        sha256_hash=sha,
        manifest_signature=sig,
        integrity_status="verified",
        notes=notes[:500],
        captured_at=now,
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
        ip_address=_client_ip(request),
        detail=f"Uploaded and sealed {safe_name} ({len(content)} bytes, SHA-256 {sha[:16]}...).",
        created_at=now,
    ))
    db.commit()
    db.refresh(item)
    return _serialize_vault_item(item)


@router.post("/vault/{item_id}/verify")
def vault_verify(item_id: int, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(EvidenceVaultItem, item_id)
    if not item or item.user_id != user.id:
        raise HTTPException(404, "Evidence record not found")
    check = verify_vault_item(db, user, item, _client_ip(request))
    return {
        "vault_item_id": item.id,
        "evidence_uid": item.evidence_uid,
        "status": check.status,
        "expected_sha256": check.expected_sha256,
        "actual_sha256": check.actual_sha256,
        "detail": check.detail,
        "checked_at": check.checked_at,
    }


@router.get("/vault/{item_id}/custody")
def vault_custody(item_id: int, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(EvidenceVaultItem, item_id)
    if not item or item.user_id != user.id:
        raise HTTPException(404, "Evidence record not found")
    db.add(EvidenceAccessLog(
        vault_item_id=item.id,
        user_id=user.id,
        actor_email=user.email,
        action="viewed",
        ip_address=_client_ip(request),
        detail="Viewed chain-of-custody ledger.",
        created_at=_utcnow(),
    ))
    db.commit()
    logs = db.scalars(
        select(EvidenceAccessLog)
        .where(EvidenceAccessLog.vault_item_id == item.id)
        .order_by(desc(EvidenceAccessLog.created_at))
    ).all()
    checks = db.scalars(
        select(EvidenceIntegrityCheck)
        .where(EvidenceIntegrityCheck.vault_item_id == item.id)
        .order_by(desc(EvidenceIntegrityCheck.checked_at))
    ).all()
    return {
        "item": _serialize_vault_item(item),
        "access_logs": [
            {
                "id": l.id,
                "actor_email": l.actor_email,
                "action": l.action,
                "ip_address": l.ip_address,
                "detail": l.detail,
                "created_at": l.created_at,
            }
            for l in logs
        ],
        "integrity_checks": [
            {
                "id": c.id,
                "status": c.status,
                "expected_sha256": c.expected_sha256,
                "actual_sha256": c.actual_sha256,
                "detail": c.detail,
                "checked_at": c.checked_at,
            }
            for c in checks
        ],
    }


@router.get("/vault/{item_id}/download")
def vault_download(item_id: int, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(EvidenceVaultItem, item_id)
    if not item or item.user_id != user.id:
        raise HTTPException(404, "Evidence record not found")
    if not item.storage_path or not item.storage_path.startswith("/uploads/"):
        raise HTTPException(404, "No downloadable binary file attached to this metadata record")
    rel = item.storage_path[len("/uploads/"):]
    disk_path = (BACKEND_DIR / "uploads" / rel).resolve()
    if not disk_path.exists() or (BACKEND_DIR / "uploads").resolve() not in disk_path.parents:
        raise HTTPException(404, "Evidence file not found on disk")
    db.add(EvidenceAccessLog(
        vault_item_id=item.id,
        user_id=user.id,
        actor_email=user.email,
        action="downloaded",
        ip_address=_client_ip(request),
        detail=f"Authorized download of {item.original_filename}",
        created_at=_utcnow(),
    ))
    db.commit()
    return FileResponse(disk_path, filename=item.original_filename, media_type=item.mime_type)


# ==============================================================================
# MODULE 4: SENTINELAI GUARDIAN NETWORK
# ==============================================================================

class NetworkTrustIn(BaseModel):
    trust_status: str = Field(pattern="^(trusted|review|revoked)$")
    notes: str = Field(default="", max_length=300)


class NetworkBroadcastIn(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    message: str = Field(min_length=2, max_length=500)
    severity: str = Field(default="high", pattern="^(low|medium|high|critical)$")


@router.get("/network/devices")
def list_guardian_devices(user: User = Depends(current_user), db: Session = Depends(get_db)):
    devices = db.scalars(select(Device).where(Device.user_id == user.id).order_by(desc(Device.id))).all()
    trust_map = {
        r.device_id: r
        for r in db.scalars(select(DeviceTrustRecord).where(DeviceTrustRecord.user_id == user.id)).all()
    }
    now = _utcnow()
    out = []
    changed = False
    for d in devices:
        tr = trust_map.get(d.id)
        if not tr:
            tr = DeviceTrustRecord(
                device_id=d.id,
                user_id=user.id,
                trust_status="trusted",
                platform=d.platform or "web",
                device_fingerprint=f"DEV-{d.id}-{hashlib.sha256(f'{d.id}:{d.name}'.encode()).hexdigest()[:10]}",
                last_sync_at=now,
                updated_at=now,
            )
            db.add(tr)
            changed = True
            trust_map[d.id] = tr
        out.append({
            "device_id": d.id,
            "name": d.name,
            "platform": d.platform,
            "status": d.status,
            "battery": d.risk_score,
            "trust_status": tr.trust_status,
            "device_fingerprint": tr.device_fingerprint,
            "last_sync_at": tr.last_sync_at,
            "revoked_at": tr.revoked_at,
            "notes": tr.notes,
        })
    if changed:
        db.commit()
    return {
        "active_live_sessions": hub.active_count,
        "devices": out,
    }


@router.post("/network/devices/{device_id}/trust")
async def update_device_trust(
    device_id: int,
    body: NetworkTrustIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    device = db.get(Device, device_id)
    if not device or device.user_id != user.id:
        raise HTTPException(404, "Device not found")
    tr = db.scalar(select(DeviceTrustRecord).where(DeviceTrustRecord.device_id == device.id))
    now = _utcnow()
    if not tr:
        tr = DeviceTrustRecord(device_id=device.id, user_id=user.id, platform=device.platform or "web")
        db.add(tr)
    tr.trust_status = body.trust_status
    tr.notes = body.notes
    tr.updated_at = now
    tr.revoked_at = now if body.trust_status == "revoked" else None
    if body.trust_status == "revoked":
        device.status = "revoked"
        db.commit()
        await record_event(db, user, f"Device revoked: {device.name}", "high", body.notes or "Device trust revoked from Guardian Network.")
    else:
        device.status = "protected" if body.trust_status == "trusted" else "review"
        db.commit()
    await hub.publish(user.id, {"type": "guardian_device_updated", "device_id": device.id, "trust_status": tr.trust_status})
    return {"ok": True, "device_id": device.id, "trust_status": tr.trust_status}


@router.post("/network/broadcast")
async def broadcast_guardian_alert(
    body: NetworkBroadcastIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    ev = await record_event(db, user, body.title, body.severity, body.message)
    await hub.publish(
        user.id,
        {
            "type": "guardian_alert",
            "event_id": ev.id,
            "severity": body.severity,
            "title": body.title,
            "message": body.message,
            "sent_at": _utcnow().isoformat(),
        },
    )
    return {"ok": True, "event_id": ev.id, "active_live_sessions": hub.active_count}


# ==============================================================================
# MODULE 5: OFFLINE SURVIVAL INTELLIGENCE
# ==============================================================================

class OfflineEventItemIn(BaseModel):
    client_event_id: str = Field(min_length=4, max_length=96)
    event_type: str = Field(min_length=2, max_length=60)
    severity: str = Field(default="medium", pattern="^(low|medium|high|critical)$")
    title: str = Field(default="Offline security event", max_length=160)
    detail: str = Field(default="", max_length=1000)
    captured_at: str | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class OfflineSyncBatchIn(BaseModel):
    events: list[OfflineEventItemIn] = Field(default_factory=list, max_length=100)


@router.get("/offline/status")
def offline_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(OfflineSyncEvent)
        .where(OfflineSyncEvent.user_id == user.id)
        .order_by(desc(OfflineSyncEvent.synced_at))
        .limit(50)
    ).all()
    return {
        "server_online": True,
        "total_synced": len(rows),
        "last_synced_at": rows[0].synced_at if rows else None,
        "recent_events": [
            {
                "id": r.id,
                "client_event_id": r.client_event_id,
                "event_type": r.event_type,
                "severity": r.severity,
                "payload": _jload(r.payload_json, {}),
                "payload_sha256": r.payload_sha256,
                "captured_at": r.captured_at,
                "synced_at": r.synced_at,
                "sync_status": r.sync_status,
            }
            for r in rows
        ],
    }


@router.post("/offline/sync")
def offline_sync(body: OfflineSyncBatchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    now = _utcnow()
    existing_ids = {
        r.client_event_id
        for r in db.scalars(select(OfflineSyncEvent).where(OfflineSyncEvent.user_id == user.id)).all()
    }
    accepted: list[str] = []
    duplicates: list[str] = []

    for item in body.events:
        if item.client_event_id in existing_ids:
            duplicates.append(item.client_event_id)
            continue
        try:
            captured_dt = datetime.fromisoformat(item.captured_at.replace("Z", "+00:00")) if item.captured_at else now
        except Exception:
            captured_dt = now
        payload_str = json.dumps({"title": item.title, "detail": item.detail, **item.payload}, sort_keys=True)
        payload_sha = compute_sha256_bytes(payload_str.encode("utf-8"))
        row = OfflineSyncEvent(
            user_id=user.id,
            client_event_id=item.client_event_id,
            event_type=item.event_type,
            severity=item.severity,
            payload_json=payload_str,
            payload_sha256=payload_sha,
            captured_at=captured_dt,
            synced_at=now,
            sync_status="synced",
        )
        db.add(row)
        db.add(SecurityEvent(
            user_id=user.id,
            title=f"[Offline Sync] {item.title}",
            severity=item.severity,
            description=f"{item.detail} (Type: {item.event_type}, Captured: {captured_dt.isoformat()}, SHA-256: {payload_sha[:12]})",
            occurred_at=captured_dt,
        ))
        existing_ids.add(item.client_event_id)
        accepted.append(item.client_event_id)

    db.commit()
    return {
        "ok": True,
        "accepted_count": len(accepted),
        "duplicate_count": len(duplicates),
        "accepted_ids": accepted,
        "duplicate_ids": duplicates,
        "synced_at": now.isoformat(),
    }


# ==============================================================================
# MODULE 6: ADAPTIVE EMERGENCY LOCKDOWN
# ==============================================================================

class EmergencyPolicyIn(BaseModel):
    auto_escalate: bool = True
    low_action: str = Field(default="informational_alert", max_length=80)
    medium_action: str = Field(default="require_additional_auth", max_length=80)
    high_action: str = Field(default="revoke_sessions_protect_vault", max_length=80)
    critical_action: str = Field(default="emergency_workflow_notify_contacts", max_length=80)
    recovery_code: str | None = Field(default=None, min_length=4, max_length=32)


class EmergencyTriggerIn(BaseModel):
    risk_level: str = Field(pattern="^(LOW|MEDIUM|HIGH|CRITICAL)$")
    reason: str = Field(default="Manual owner emergency activation", max_length=400)


class EmergencyRecoverIn(BaseModel):
    recovery_code: str | None = None
    reason: str = Field(default="Owner verified recovery override", max_length=300)


def _get_or_create_policy(db: Session, user: User) -> EmergencyPolicy:
    policy = db.scalar(select(EmergencyPolicy).where(EmergencyPolicy.user_id == user.id))
    if not policy:
        policy = EmergencyPolicy(user_id=user.id)
        db.add(policy)
        db.commit()
        db.refresh(policy)
    return policy


@router.get("/emergency/policy")
def get_emergency_policy(user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get_or_create_policy(db, user)
    actions = db.scalars(
        select(EmergencyActionLog)
        .where(EmergencyActionLog.user_id == user.id)
        .order_by(desc(EmergencyActionLog.created_at))
        .limit(25)
    ).all()
    return {
        "policy": {
            "auto_escalate": p.auto_escalate,
            "low_action": p.low_action,
            "medium_action": p.medium_action,
            "high_action": p.high_action,
            "critical_action": p.critical_action,
            "lockdown_active": p.lockdown_active,
            "active_level": p.active_level,
            "has_recovery_code": bool(p.recovery_code_hash),
            "updated_at": p.updated_at,
        },
        "actions": [
            {
                "id": a.id,
                "risk_level": a.risk_level,
                "action_taken": a.action_taken,
                "reason": a.reason,
                "triggered_by": a.triggered_by,
                "created_at": a.created_at,
            }
            for a in actions
        ],
    }


@router.put("/emergency/policy")
def update_emergency_policy(body: EmergencyPolicyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get_or_create_policy(db, user)
    p.auto_escalate = body.auto_escalate
    p.low_action = body.low_action
    p.medium_action = body.medium_action
    p.high_action = body.high_action
    p.critical_action = body.critical_action
    if body.recovery_code:
        p.recovery_code_hash = hash_password(body.recovery_code)
    p.updated_at = _utcnow()
    db.commit()
    return {"ok": True, "has_recovery_code": bool(p.recovery_code_hash)}


@router.post("/emergency/trigger")
async def trigger_emergency(body: EmergencyTriggerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get_or_create_policy(db, user)
    action_map = {
        "LOW": p.low_action,
        "MEDIUM": p.medium_action,
        "HIGH": p.high_action,
        "CRITICAL": p.critical_action,
    }
    action_taken = action_map[body.risk_level]
    if body.risk_level in {"HIGH", "CRITICAL"}:
        p.lockdown_active = True
        p.active_level = body.risk_level.lower()
        # Revoke all active guest grants safely without locking the owner out of their own account
        grants = db.scalars(select(AccessGrant).where(AccessGrant.user_id == user.id, AccessGrant.active == True)).all()  # noqa: E712
        for g in grants:
            g.active = False
    else:
        p.active_level = body.risk_level.lower()
    p.updated_at = _utcnow()

    log = EmergencyActionLog(
        user_id=user.id,
        risk_level=body.risk_level,
        action_taken=action_taken,
        reason=body.reason,
        triggered_by="owner",
        created_at=_utcnow(),
    )
    db.add(log)
    db.commit()
    await record_event(
        db,
        user,
        f"Adaptive Emergency [{body.risk_level}]: {action_taken}",
        body.risk_level.lower(),
        body.reason,
    )
    await hub.publish(user.id, {"type": "emergency_lockdown", "level": body.risk_level, "lockdown_active": p.lockdown_active})
    return {"ok": True, "risk_level": body.risk_level, "action_taken": action_taken, "lockdown_active": p.lockdown_active}


@router.post("/emergency/recover")
async def recover_emergency(body: EmergencyRecoverIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get_or_create_policy(db, user)
    if p.recovery_code_hash and body.recovery_code:
        if not verify_password(body.recovery_code, p.recovery_code_hash):
            raise HTTPException(403, "Invalid owner recovery code")
    p.lockdown_active = False
    p.active_level = "normal"
    p.updated_at = _utcnow()
    db.add(EmergencyActionLog(
        user_id=user.id,
        risk_level="RECOVERY",
        action_taken="owner_override_lockdown_cleared",
        reason=body.reason,
        triggered_by="owner",
        created_at=_utcnow(),
    ))
    db.commit()
    await record_event(db, user, "Emergency lockdown cleared by owner", "low", body.reason)
    await hub.publish(user.id, {"type": "emergency_recovered", "lockdown_active": False})
    return {"ok": True, "lockdown_active": False, "active_level": "normal"}


# ==============================================================================
# MODULE 7: PRIVACY LEAK DETECTOR
# ==============================================================================

class PrivacyScanIn(BaseModel):
    permissions: dict[str, str] = Field(default_factory=dict)


@router.post("/privacy/scan")
def privacy_scan(body: PrivacyScanIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    findings = run_privacy_scan(db, user, body.permissions)
    open_count = sum(1 for f in findings if f.status == "open")
    high_count = sum(1 for f in findings if f.severity == "high" and f.status == "open")
    exposure_score = min(100, high_count * 28 + max(0, open_count - high_count) * 12)
    return {
        "exposure_score": exposure_score,
        "open_findings": open_count,
        "findings": [
            {
                "id": f.id,
                "category": f.category,
                "title": f.title,
                "severity": f.severity,
                "status": f.status,
                "evidence": f.evidence,
                "recommendation": f.recommendation,
                "scanned_at": f.scanned_at,
            }
            for f in findings
        ],
    }


@router.get("/privacy/findings")
def privacy_findings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(PrivacyAuditFinding)
        .where(PrivacyAuditFinding.user_id == user.id, PrivacyAuditFinding.status != "superseded")
        .order_by(desc(PrivacyAuditFinding.scanned_at))
        .limit(30)
    ).all()
    if not rows:
        rows = run_privacy_scan(db, user, {})
    open_count = sum(1 for f in rows if f.status == "open")
    high_count = sum(1 for f in rows if f.severity == "high" and f.status == "open")
    exposure_score = min(100, high_count * 28 + max(0, open_count - high_count) * 12)
    return {
        "exposure_score": exposure_score,
        "open_findings": open_count,
        "findings": [
            {
                "id": f.id,
                "category": f.category,
                "title": f.title,
                "severity": f.severity,
                "status": f.status,
                "evidence": f.evidence,
                "recommendation": f.recommendation,
                "scanned_at": f.scanned_at,
            }
            for f in rows
        ],
    }


# ==============================================================================
# MODULE 8: DYNAMIC TRUST SCORE
# ==============================================================================

@router.get("/trust/evaluate")
def trust_evaluate(user: User = Depends(current_user), db: Session = Depends(get_db)):
    items = evaluate_guest_trust(db, user)
    avg = round(sum(i["trust_score"] for i in items) / len(items), 1) if items else 100.0
    return {
        "average_trust_score": avg,
        "total_grants": len(items),
        "reapproval_needed": sum(1 for i in items if i["requires_reapproval"]),
        "grants": items,
    }


@router.post("/trust/{grant_id}/reapprove")
async def trust_reapprove(grant_id: int, extend_hours: int = 24, user: User = Depends(current_user), db: Session = Depends(get_db)):
    grant = db.get(AccessGrant, grant_id)
    if not grant or grant.user_id != user.id:
        raise HTTPException(404, "Access grant not found")
    grant.active = True
    grant.expires_at = _utcnow() + timedelta(hours=max(1, min(extend_hours, 720)))
    db.commit()
    await record_event(
        db,
        user,
        f"Owner reapproved guest grant: {grant.name}",
        "low",
        f"Extended access validity by {extend_hours} hour(s) after trust review.",
    )
    return {"ok": True, "grant_id": grant.id, "active": True, "expires_at": grant.expires_at}


# ==============================================================================
# MODULE 9: AI DECOY ENVIRONMENT
# ==============================================================================

class DecoyConfigIn(BaseModel):
    enabled: bool = False
    decoy_pin: str | None = Field(default=None, min_length=4, max_length=16)
    workspace_title: str = Field(default="Personal Notes & Tasks", max_length=120)
    decoy_notes: list[str] = Field(default_factory=lambda: [
        "Grocery list: milk, coffee, oats, apples",
        "Weekend reading: System Design Primer",
        "Gym routine: Mon/Wed/Fri 7:00 AM",
    ])
    notify_owner_on_access: bool = True


class DecoyEnterIn(BaseModel):
    pin: str = Field(min_length=4, max_length=16)
    device_label: str = Field(default="Web Browser", max_length=120)
    latitude: str = Field(default="", max_length=32)
    longitude: str = Field(default="", max_length=32)


def _get_or_create_decoy(db: Session, user: User) -> DecoyProfile:
    prof = db.scalar(select(DecoyProfile).where(DecoyProfile.user_id == user.id))
    if not prof:
        prof = DecoyProfile(
            user_id=user.id,
            enabled=False,
            workspace_title="Personal Notes & Tasks",
            decoy_notes_json=json.dumps([
                "Grocery list: milk, coffee, oats, apples",
                "Weekend reading: System Design Primer",
                "Gym routine: Mon/Wed/Fri 7:00 AM",
            ]),
        )
        db.add(prof)
        db.commit()
        db.refresh(prof)
    return prof


@router.get("/decoy/config")
def get_decoy_config(user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = _get_or_create_decoy(db, user)
    events = db.scalars(
        select(DecoyAccessEvent)
        .where(DecoyAccessEvent.user_id == user.id)
        .order_by(desc(DecoyAccessEvent.created_at))
        .limit(20)
    ).all()
    return {
        "enabled": prof.enabled,
        "has_decoy_pin": bool(prof.decoy_pin_hash),
        "workspace_title": prof.workspace_title,
        "decoy_notes": _jload(prof.decoy_notes_json, []),
        "notify_owner_on_access": prof.notify_owner_on_access,
        "events": [
            {
                "id": e.id,
                "device_label": e.device_label,
                "ip_address": e.ip_address,
                "latitude": e.latitude,
                "longitude": e.longitude,
                "owner_notified": e.owner_notified,
                "created_at": e.created_at,
            }
            for e in events
        ],
    }


@router.put("/decoy/config")
def update_decoy_config(body: DecoyConfigIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = _get_or_create_decoy(db, user)
    prof.enabled = body.enabled
    prof.workspace_title = body.workspace_title.strip() or "Personal Notes & Tasks"
    prof.decoy_notes_json = json.dumps([n[:240] for n in body.decoy_notes[:12]])
    prof.notify_owner_on_access = body.notify_owner_on_access
    if body.decoy_pin:
        prof.decoy_pin_hash = hash_password(body.decoy_pin)
    prof.updated_at = _utcnow()
    db.commit()
    return {"ok": True, "enabled": prof.enabled, "has_decoy_pin": bool(prof.decoy_pin_hash)}


@router.post("/decoy/enter")
async def enter_decoy(body: DecoyEnterIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    prof = _get_or_create_decoy(db, user)
    if not prof.enabled:
        raise HTTPException(400, "Decoy Environment is not enabled for this account")
    if not prof.decoy_pin_hash or not verify_password(body.pin, prof.decoy_pin_hash):
        raise HTTPException(403, "Invalid decoy passcode")

    ev = DecoyAccessEvent(
        user_id=user.id,
        device_label=body.device_label,
        ip_address=_client_ip(request),
        latitude=body.latitude,
        longitude=body.longitude,
        owner_notified=prof.notify_owner_on_access,
        created_at=_utcnow(),
    )
    db.add(ev)
    db.commit()
    if prof.notify_owner_on_access:
        await record_event(
            db,
            user,
            "Decoy Environment accessed",
            "high",
            f"Decoy workspace opened on {body.device_label} (IP: {_client_ip(request) or 'local'}). Real evidence and private data remain completely isolated.",
        )
        await hub.publish(user.id, {"type": "decoy_access_alert", "device_label": body.device_label, "created_at": _utcnow().isoformat()})
    return {
        "decoy_mode": True,
        "workspace_title": prof.workspace_title,
        "notes": _jload(prof.decoy_notes_json, []),
        "isolation_notice": "Decoy workspace contains only non-sensitive decoy notes. Real evidence and user records are not exposed or modified.",
    }


# ==============================================================================
# MODULE 10: SAFETY JOURNEY INTELLIGENCE
# ==============================================================================

class JourneyCreateIn(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    destination: str = Field(min_length=2, max_length=240)
    eta_minutes: int = Field(default=30, ge=5, le=1440)
    share_location: bool = False
    latitude: str = Field(default="", max_length=32)
    longitude: str = Field(default="", max_length=32)
    contact_ids: list[int] = Field(default_factory=list)
    escalation_minutes: int = Field(default=15, ge=5, le=180)


class JourneyCheckinIn(BaseModel):
    status: str = Field(default="safe", pattern="^(safe|delayed|sos)$")
    note: str = Field(default="", max_length=300)
    latitude: str = Field(default="", max_length=32)
    longitude: str = Field(default="", max_length=32)


def _serialize_journey(j: SafetyJourney, checkins: list[JourneyCheckin]) -> dict:
    return {
        "id": j.id,
        "title": j.title,
        "destination": j.destination,
        "expected_arrival_at": j.expected_arrival_at,
        "status": j.status,
        "share_location": j.share_location,
        "last_latitude": j.last_latitude,
        "last_longitude": j.last_longitude,
        "contact_ids": _jload(j.contact_ids_json, []),
        "escalation_minutes": j.escalation_minutes,
        "started_at": j.started_at,
        "completed_at": j.completed_at,
        "checkins": [
            {
                "id": c.id,
                "status": c.status,
                "note": c.note,
                "latitude": c.latitude,
                "longitude": c.longitude,
                "created_at": c.created_at,
            }
            for c in checkins
        ],
    }


@router.get("/journeys")
def list_journeys(user: User = Depends(current_user), db: Session = Depends(get_db)):
    now = _utcnow()
    journeys = db.scalars(
        select(SafetyJourney).where(SafetyJourney.user_id == user.id).order_by(desc(SafetyJourney.started_at))
    ).all()
    changed = False
    for j in journeys:
        exp = j.expected_arrival_at
        if exp and exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if j.status == "active" and exp and exp < now:
            j.status = "overdue"
            changed = True
    if changed:
        db.commit()
    all_checkins = db.scalars(
        select(JourneyCheckin).where(JourneyCheckin.user_id == user.id).order_by(desc(JourneyCheckin.created_at))
    ).all()
    by_journey: dict[int, list[JourneyCheckin]] = {}
    for c in all_checkins:
        by_journey.setdefault(c.journey_id, []).append(c)
    return [_serialize_journey(j, by_journey.get(j.id, [])) for j in journeys]


@router.post("/journeys")
def create_journey(body: JourneyCreateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    now = _utcnow()
    # Validate contacts belong to user
    valid_contacts = {
        c.id for c in db.scalars(select(TrustedContact).where(TrustedContact.user_id == user.id)).all()
    }
    filtered_contacts = [cid for cid in body.contact_ids if cid in valid_contacts]
    j = SafetyJourney(
        user_id=user.id,
        title=body.title.strip(),
        destination=body.destination.strip(),
        expected_arrival_at=now + timedelta(minutes=body.eta_minutes),
        status="active",
        share_location=body.share_location,
        last_latitude=body.latitude if body.share_location else "",
        last_longitude=body.longitude if body.share_location else "",
        contact_ids_json=json.dumps(filtered_contacts),
        escalation_minutes=body.escalation_minutes,
        started_at=now,
    )
    db.add(j)
    db.commit()
    db.refresh(j)
    return _serialize_journey(j, [])


@router.post("/journeys/{journey_id}/checkin")
async def journey_checkin(journey_id: int, body: JourneyCheckinIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(SafetyJourney, journey_id)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Safety journey not found")
    now = _utcnow()
    c = JourneyCheckin(
        journey_id=j.id,
        user_id=user.id,
        status=body.status,
        note=body.note,
        latitude=body.latitude if j.share_location else "",
        longitude=body.longitude if j.share_location else "",
        created_at=now,
    )
    db.add(c)
    if j.share_location and body.latitude and body.longitude:
        j.last_latitude = body.latitude
        j.last_longitude = body.longitude
    if body.status == "sos":
        j.status = "escalated"
        db.commit()
        await record_event(
            db,
            user,
            f"Safety Journey SOS: {j.title}",
            "critical",
            f"Destination: {j.destination}. Note: {body.note or 'Emergency SOS check-in triggered.'}",
        )
        await hub.publish(user.id, {"type": "journey_sos", "journey_id": j.id, "title": j.title})
    elif body.status == "safe" and j.status == "overdue":
        j.status = "active"
        db.commit()
    else:
        db.commit()
    checkins = db.scalars(
        select(JourneyCheckin).where(JourneyCheckin.journey_id == j.id).order_by(desc(JourneyCheckin.created_at))
    ).all()
    return _serialize_journey(j, checkins)


@router.post("/journeys/{journey_id}/complete")
def journey_complete(journey_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(SafetyJourney, journey_id)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Safety journey not found")
    j.status = "completed"
    j.share_location = False
    j.completed_at = _utcnow()
    db.commit()
    return {"ok": True, "id": j.id, "status": j.status}


@router.post("/journeys/{journey_id}/toggle-location")
def journey_toggle_location(journey_id: int, share: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(SafetyJourney, journey_id)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Safety journey not found")
    j.share_location = share
    if not share:
        j.last_latitude = ""
        j.last_longitude = ""
    db.commit()
    return {"ok": True, "id": j.id, "share_location": j.share_location}


@router.post("/journeys/{journey_id}/escalate")
async def journey_escalate(journey_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = db.get(SafetyJourney, journey_id)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Safety journey not found")
    j.status = "escalated"
    db.commit()
    await record_event(
        db,
        user,
        f"Safety Journey escalated: {j.title}",
        "high",
        f"Missed check-in or manual escalation for destination '{j.destination}'. Emergency contacts notified.",
    )
    await hub.publish(user.id, {"type": "journey_escalated", "journey_id": j.id, "title": j.title})
    return {"ok": True, "id": j.id, "status": j.status}
