# SentinelAI 4.0 — API Documentation

All existing v1 endpoints (`/api/v1/auth/*`, `/api/v1/guard/*`, `/api/v1/devices`, `/api/v1/dashboard`, `/api/v1/events`, `/api/v1/contacts`, `/api/v1/geofences`, `/api/v1/admin/*`, `/health`) are preserved with 100% backward compatibility.

## SentinelAI 4.0 Endpoints (`/api/v1/v4/*`)

All endpoints require `Authorization: Bearer <JWT>` and enforce strict per-user tenant ownership.

- **Overview:** `GET /api/v1/v4/overview` — Live aggregated KPIs across all 10 modules.
- **Module 1 (Threat AI):**
  - `GET /api/v1/v4/threats/predict` — Latest explainable behavioral risk assessment.
  - `POST /api/v1/v4/threats/analyze` — Compute and persist a fresh behavioral risk assessment.
  - `GET /api/v1/v4/threats/history?limit=20` — Historical risk score trend.
- **Module 2 (Crime Scene Reconstruction):**
  - `GET /api/v1/v4/investigations` — List forensic cases.
  - `POST /api/v1/v4/investigations` — Create and correlate a new forensic case (`{ title, hours }`).
  - `GET /api/v1/v4/investigations/{case_id}` — Fetch single case.
  - `POST /api/v1/v4/investigations/{case_id}/correlate?hours=72` — Re-correlate timeline.
  - `GET /api/v1/v4/investigations/{case_id}/report` — Structured forensic report separating observed facts vs AI interpretations.
- **Module 3 (Tamper-Evident Evidence Vault):**
  - `GET /api/v1/v4/vault` — List sealed evidence items (auto-syncs intrusion incidents).
  - `POST /api/v1/v4/vault/sync-incidents` — Seal unlinked intrusion incidents with SHA-256 + HMAC.
  - `POST /api/v1/v4/vault/upload` — Multipart upload of new evidence file (max 15 MB).
  - `POST /api/v1/v4/vault/{item_id}/verify` — Re-hash file bytes and verify HMAC manifest signature.
  - `GET /api/v1/v4/vault/{item_id}/custody` — Chain-of-custody access log & integrity check history.
  - `GET /api/v1/v4/vault/{item_id}/download` — Authorized download (recorded in custody ledger).
- **Module 4 (Guardian Network):**
  - `GET /api/v1/v4/network/devices` — List registered devices and trust records.
  - `POST /api/v1/v4/network/devices/{device_id}/trust` — Set `trusted` / `review` / `revoked`.
  - `POST /api/v1/v4/network/broadcast` — Broadcast cross-device WebSocket security alert.
- **Module 5 (Offline Survival Intelligence):**
  - `GET /api/v1/v4/offline/status` — Synced offline event ledger.
  - `POST /api/v1/v4/offline/sync` — Batch idempotent sync with `client_event_id` deduplication.
- **Module 6 (Adaptive Emergency Lockdown):**
  - `GET /api/v1/v4/emergency/policy` — Policy + emergency action audit trail.
  - `PUT /api/v1/v4/emergency/policy` — Configure risk tier actions and hashed owner recovery code.
  - `POST /api/v1/v4/emergency/trigger` — Activate `LOW`/`MEDIUM`/`HIGH`/`CRITICAL` response.
  - `POST /api/v1/v4/emergency/recover` — Owner manual override / recovery.
- **Module 7 (Privacy Leak Detector):**
  - `GET /api/v1/v4/privacy/findings` — Latest privacy audit findings and exposure score.
  - `POST /api/v1/v4/privacy/scan` — Run fresh audit with client-reported permission states.
- **Module 8 (Dynamic Trust Score):**
  - `GET /api/v1/v4/trust/evaluate` — Evaluate dynamic trust scores for all guest grants.
  - `POST /api/v1/v4/trust/{grant_id}/reapprove?extend_hours=24` — Owner reapproval.
- **Module 9 (AI Decoy Environment):**
  - `GET /api/v1/v4/decoy/config` — Opt-in decoy configuration and access log.
  - `PUT /api/v1/v4/decoy/config` — Configure decoy title, notes, and independent passcode.
  - `POST /api/v1/v4/decoy/enter` — Enter isolated decoy workspace and notify owner.
- **Module 10 (Safety Journey Intelligence):**
  - `GET /api/v1/v4/journeys` — List journeys (auto-marks overdue trips).
  - `POST /api/v1/v4/journeys` — Start a new journey with ETA and optional GPS sharing.
  - `POST /api/v1/v4/journeys/{journey_id}/checkin` — Record `safe`, `delayed`, or `sos` check-in.
  - `POST /api/v1/v4/journeys/{journey_id}/toggle-location?share=false` — Explicitly enable/revoke GPS sharing.
  - `POST /api/v1/v4/journeys/{journey_id}/complete` — Mark arrived and stop GPS sharing.
  - `POST /api/v1/v4/journeys/{journey_id}/escalate` — Escalate missed check-in.
