# Changelog

## [4.0.0] — SentinelAI 4.0 Ultimate Edition (2026-12-10)

### Added
- **15 Additive SQLAlchemy Models + Reversible Alembic Migration** (`0001_sentinelai_4_0_modules.py`) preserving all existing data.
- **Module 1: AI Behavioral Threat Prediction** (`/api/v1/v4/threats/*`, `/app/v4/threats`) — explainable 0–100 risk score, factors, recommendations, and trend history.
- **Module 2: AI Digital Crime Scene Reconstruction** (`/api/v1/v4/investigations/*`, `/app/v4/investigations`) — chronological correlation, observed facts vs AI interpretations split, evidence gap analysis, printable PDF forensic report.
- **Module 3: Tamper-Evident Evidence Vault** (`/api/v1/v4/vault/*`, `/app/v4/vault`) — SHA-256 hashing, HMAC-SHA256 signed manifests, tamper detection verification, chain-of-custody ledger.
- **Module 4: SentinelAI Guardian Network** (`/api/v1/v4/network/*`, `/app/v4/network`) — multi-device trust registry and cross-device WebSocket alert broadcasting.
- **Module 5: Offline Survival Intelligence** (`/api/v1/v4/offline/*`, `/app/v4/offline`, `offlineQueue.ts`) — local-first event queue with preserved timestamps and deduplicated sync on reconnect.
- **Module 6: Adaptive Emergency Lockdown** (`/api/v1/v4/emergency/*`, `/app/v4/emergency`) — configurable `LOW`/`MEDIUM`/`HIGH`/`CRITICAL` response policies with owner recovery override.
- **Module 7: Privacy Leak Detector** (`/api/v1/v4/privacy/*`, `/app/v4/privacy`) — permission and account hardening scanner.
- **Module 8: Dynamic Trust Score** (`/api/v1/v4/trust/*`, `/app/v4/trust`) — transparent guest trust scoring and owner reapproval.
- **Module 9: AI Decoy Environment** (`/api/v1/v4/decoy/*`, `/app/v4/decoy`) — opt-in isolated decoy workspace with independent passcode and owner alerts.
- **Module 10: Safety Journey Intelligence** (`/api/v1/v4/journeys/*`, `/app/v4/journey`) — ETA journeys, safe/delayed/SOS check-ins, explicit revocable GPS sharing.
- **Automated Test Suite:** `AutomationTesting/Suites/sentinelai_v4.test.js` (17/17 passing end-to-end tests across all 10 modules).
- **Android APK:** Rebuilt and synced Capacitor 8 Android APK containing all SentinelAI 4.0 modules.
