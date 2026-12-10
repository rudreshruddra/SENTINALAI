"""SentinelAI 4.0 Ultimate Edition additive tables (Modules 1-10).

Revision ID: 0001_sentinelai_4_0
Revises:
Create Date: 2026-12-10
"""

from alembic import op
import sqlalchemy as sa


revision = "0001_sentinelai_4_0"
down_revision = None
branch_labels = None
depends_on = None


def _has_table(name: str) -> bool:
    bind = op.get_bind()
    return sa.inspect(bind).has_table(name)


def upgrade() -> None:
    if not _has_table("threat_assessments"):
        op.create_table(
            "threat_assessments",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("risk_score", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("risk_level", sa.String(20), nullable=False, server_default="low"),
            sa.Column("factors_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("recommendations_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("metrics_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("model_version", sa.String(40), nullable=False, server_default="sentinel-rule-v4.0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
        )

    if not _has_table("forensic_cases"):
        op.create_table(
            "forensic_cases",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("case_code", sa.String(40), nullable=False, index=True),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("severity", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("status", sa.String(30), nullable=False, server_default="open"),
            sa.Column("summary", sa.Text(), nullable=False, server_default=""),
            sa.Column("observed_facts_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("ai_interpretation_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("evidence_gaps_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("timeline_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("linked_evidence_ids_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("evidence_vault_items"):
        op.create_table(
            "evidence_vault_items",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("evidence_uid", sa.String(48), nullable=False, unique=True, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("incident_id", sa.Integer(), sa.ForeignKey("intrusion_incidents.id"), nullable=True, index=True),
            sa.Column("case_id", sa.Integer(), sa.ForeignKey("forensic_cases.id"), nullable=True, index=True),
            sa.Column("original_filename", sa.String(255), nullable=False),
            sa.Column("storage_path", sa.String(500), nullable=False),
            sa.Column("mime_type", sa.String(80), nullable=False, server_default="application/octet-stream"),
            sa.Column("file_size", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("sha256_hash", sa.String(64), nullable=False, index=True),
            sa.Column("manifest_signature", sa.String(128), nullable=False),
            sa.Column("integrity_status", sa.String(30), nullable=False, server_default="verified"),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
        )

    if not _has_table("evidence_integrity_checks"):
        op.create_table(
            "evidence_integrity_checks",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("vault_item_id", sa.Integer(), sa.ForeignKey("evidence_vault_items.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("expected_sha256", sa.String(64), nullable=False),
            sa.Column("actual_sha256", sa.String(64), nullable=False, server_default=""),
            sa.Column("status", sa.String(30), nullable=False),
            sa.Column("detail", sa.Text(), nullable=False, server_default=""),
            sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("evidence_access_logs"):
        op.create_table(
            "evidence_access_logs",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("vault_item_id", sa.Integer(), sa.ForeignKey("evidence_vault_items.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("actor_email", sa.String(255), nullable=False, server_default=""),
            sa.Column("action", sa.String(40), nullable=False),
            sa.Column("ip_address", sa.String(64), nullable=False, server_default=""),
            sa.Column("detail", sa.Text(), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("device_trust_records"):
        op.create_table(
            "device_trust_records",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("device_id", sa.Integer(), sa.ForeignKey("devices.id"), nullable=False, unique=True, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("trust_status", sa.String(24), nullable=False, server_default="trusted"),
            sa.Column("device_fingerprint", sa.String(128), nullable=False, server_default=""),
            sa.Column("platform", sa.String(60), nullable=False, server_default="web"),
            sa.Column("last_sync_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("offline_sync_events"):
        op.create_table(
            "offline_sync_events",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("client_event_id", sa.String(96), nullable=False, index=True),
            sa.Column("event_type", sa.String(60), nullable=False),
            sa.Column("severity", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("payload_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("payload_sha256", sa.String(64), nullable=False, server_default=""),
            sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("synced_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_status", sa.String(24), nullable=False, server_default="synced"),
        )

    if not _has_table("emergency_policies"):
        op.create_table(
            "emergency_policies",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, unique=True, index=True),
            sa.Column("auto_escalate", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("low_action", sa.String(80), nullable=False, server_default="informational_alert"),
            sa.Column("medium_action", sa.String(80), nullable=False, server_default="require_additional_auth"),
            sa.Column("high_action", sa.String(80), nullable=False, server_default="revoke_sessions_protect_vault"),
            sa.Column("critical_action", sa.String(80), nullable=False, server_default="emergency_workflow_notify_contacts"),
            sa.Column("lockdown_active", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("active_level", sa.String(20), nullable=False, server_default="normal"),
            sa.Column("recovery_code_hash", sa.String(255), nullable=False, server_default=""),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("emergency_action_logs"):
        op.create_table(
            "emergency_action_logs",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("risk_level", sa.String(20), nullable=False),
            sa.Column("action_taken", sa.String(120), nullable=False),
            sa.Column("reason", sa.Text(), nullable=False, server_default=""),
            sa.Column("triggered_by", sa.String(60), nullable=False, server_default="owner"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
        )

    if not _has_table("privacy_audit_findings"):
        op.create_table(
            "privacy_audit_findings",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("category", sa.String(48), nullable=False),
            sa.Column("title", sa.String(180), nullable=False),
            sa.Column("severity", sa.String(20), nullable=False, server_default="medium"),
            sa.Column("status", sa.String(24), nullable=False, server_default="open"),
            sa.Column("evidence", sa.Text(), nullable=False, server_default=""),
            sa.Column("recommendation", sa.Text(), nullable=False, server_default=""),
            sa.Column("scanned_at", sa.DateTime(timezone=True), nullable=False, index=True),
        )

    if not _has_table("guest_trust_assessments"):
        op.create_table(
            "guest_trust_assessments",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("grant_id", sa.Integer(), sa.ForeignKey("access_grants.id"), nullable=False, index=True),
            sa.Column("trust_score", sa.Integer(), nullable=False, server_default="100"),
            sa.Column("trust_tier", sa.String(24), nullable=False, server_default="high"),
            sa.Column("reasons_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("requires_reapproval", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("evaluated_at", sa.DateTime(timezone=True), nullable=False, index=True),
        )

    if not _has_table("decoy_profiles"):
        op.create_table(
            "decoy_profiles",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, unique=True, index=True),
            sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("decoy_pin_hash", sa.String(255), nullable=False, server_default=""),
            sa.Column("workspace_title", sa.String(120), nullable=False, server_default="Personal Notes & Tasks"),
            sa.Column("decoy_notes_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("notify_owner_on_access", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )

    if not _has_table("decoy_access_events"):
        op.create_table(
            "decoy_access_events",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("device_label", sa.String(120), nullable=False, server_default=""),
            sa.Column("ip_address", sa.String(64), nullable=False, server_default=""),
            sa.Column("latitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("longitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("owner_notified", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
        )

    if not _has_table("safety_journeys"):
        op.create_table(
            "safety_journeys",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("title", sa.String(160), nullable=False),
            sa.Column("destination", sa.String(240), nullable=False),
            sa.Column("expected_arrival_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("status", sa.String(24), nullable=False, server_default="active"),
            sa.Column("share_location", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("last_latitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("last_longitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("contact_ids_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("escalation_minutes", sa.Integer(), nullable=False, server_default="15"),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        )

    if not _has_table("journey_checkins"):
        op.create_table(
            "journey_checkins",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("journey_id", sa.Integer(), sa.ForeignKey("safety_journeys.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("status", sa.String(24), nullable=False, server_default="safe"),
            sa.Column("note", sa.Text(), nullable=False, server_default=""),
            sa.Column("latitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("longitude", sa.String(32), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    for table in [
        "journey_checkins",
        "safety_journeys",
        "decoy_access_events",
        "decoy_profiles",
        "guest_trust_assessments",
        "privacy_audit_findings",
        "emergency_action_logs",
        "emergency_policies",
        "offline_sync_events",
        "device_trust_records",
        "evidence_access_logs",
        "evidence_integrity_checks",
        "evidence_vault_items",
        "forensic_cases",
        "threat_assessments",
    ]:
        if _has_table(table):
            op.drop_table(table)
