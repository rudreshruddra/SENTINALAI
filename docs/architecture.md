# SentinelAI 4.0 Ultimate Edition — System Architecture

## 1. High-Level Architecture

SentinelAI 4.0 is a full-stack intelligent device security platform consisting of:

- **Frontend (Web + Mobile UI):** React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router v6, Recharts, Lucide Icons.
- **Mobile Runtime (Android):** Capacitor 8 WebView wrapper (`com.sentinelai.app`) with native Android Java integrations (`MainActivity.java`, `PowerGuardReceiver.java`, `@capacitor/local-notifications`).
- **Backend API & Realtime Engine:** Python 3.13, FastAPI, SQLAlchemy 2.0, Alembic migrations, JWT (`HS256`) with `token_version` revocation, `pbkdf2_sha256` password/PIN hashing, WebSocket realtime hub (`app/services/realtime.py`).
- **Database:** PostgreSQL (Neon/Render production) and SQLite (local/CI isolated testing) with additive backward-compatible migrations.
- **QA & CI/CD:** GitHub Actions (8 green workflows including 1,000-test enterprise quality gate, 1,800-test master suite, k6 100-VU load test, OWASP ZAP DAST, Android APK/AAB release).

## 2. SentinelAI 4.0 Intelligence Modules (`/api/v1/v4/*` & `/app/v4/*`)

| Module | Backend Service / Router | Frontend Route | Core Mechanism |
| :--- | :--- | :--- | :--- |
| 1. AI Behavioral Threat Prediction | `sentinel_v4.py` / `v4.py` | `/app/v4/threats` | Explainable 0–100 behavioral risk score across auth failures, intrusions, off-hours alerts, denied access, and untrusted devices. |
| 2. Digital Crime Scene Reconstruction | `sentinel_v4.py` / `v4.py` | `/app/v4/investigations` | Chronological correlation of security events, intrusions, access logs, and GPS telemetry; separates observed facts from AI heuristic interpretations; printable PDF report. |
| 3. Tamper-Evident Evidence Vault | `sentinel_v4.py` / `v4.py` | `/app/v4/vault` | SHA-256 byte hashing, HMAC-SHA256 signed manifests, on-demand tampering verification, and immutable chain-of-custody ledger. |
| 4. SentinelAI Guardian Network | `v4.py` + `realtime.py` | `/app/v4/network` | Multi-device trust registry (`trusted` / `review` / `revoked`), device fingerprints, and cross-device WebSocket alert broadcasting. |
| 5. Offline Survival Intelligence | `v4.py` + `offlineQueue.ts` | `/app/v4/offline` | Local-first event queue with preserved UTC timestamps, automatic reconnect sync, and `client_event_id` deduplication. |
| 6. Adaptive Emergency Lockdown | `v4.py` | `/app/v4/emergency` | Configurable `LOW`/`MEDIUM`/`HIGH`/`CRITICAL` response policies, guest grant revocation, owner recovery code override, full action audit log. |
| 7. Privacy Leak Detector | `sentinel_v4.py` / `v4.py` | `/app/v4/privacy` | Audits supported browser/Android permissions, email verification, Guard PIN, owner face enrollment, and connected sessions. |
| 8. Dynamic Trust Score | `sentinel_v4.py` / `v4.py` | `/app/v4/trust` | Transparent 0–100 guest grant trust scoring with score explanations and owner-controlled reapproval workflow. |
| 9. AI Decoy Environment | `v4.py` | `/app/v4/decoy` | Opt-in decoy workspace with independent hashed passcode, isolated non-sensitive notes, and instant owner notification. |
| 10. Safety Journey Intelligence | `v4.py` | `/app/v4/journey` | Personal safety journeys with destination, ETA, safe/delayed/SOS check-ins, explicit revocable GPS sharing, and escalation. |
