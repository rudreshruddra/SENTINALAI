# SentinelAI 4.0 — Database Schema & Backward-Compatible Migrations

## Migration Strategy

- All 15 existing SentinelAI tables (`users`, `email_codes`, `guard_settings`, `access_grants`, `access_logs`, `intrusion_incidents`, `devices`, `security_events`, `trusted_contacts`, `user_profiles`, `notification_preferences`, `geofences`, `event_acknowledgements`, `browser_device_states`, `browser_state_metrics`, `live_location_states`) remain **completely untouched**.
- SentinelAI 4.0 adds **15 new additive tables** defined in `backend/app/models.py` and mirrored in the reversible Alembic migration `backend/alembic/versions/0001_sentinelai_4_0_modules.py`:
  1. `threat_assessments`
  2. `forensic_cases`
  3. `evidence_vault_items`
  4. `evidence_integrity_checks`
  5. `evidence_access_logs`
  6. `device_trust_records`
  7. `offline_sync_events`
  8. `emergency_policies`
  9. `emergency_action_logs`
  10. `privacy_audit_findings`
  11. `guest_trust_assessments`
  12. `decoy_profiles`
  13. `decoy_access_events`
  14. `safety_journeys`
  15. `journey_checkins`

## Running Migrations Safely

1. Back up PostgreSQL before running migrations (`pg_dump $DATABASE_URL > backup.sql`).
2. `ensure_schema()` automatically creates missing tables on startup without modifying existing rows.
3. For explicit Alembic management:
   - Upgrade: `alembic upgrade head`
   - Rollback (drops only SentinelAI 4.0 tables): `alembic downgrade base`
