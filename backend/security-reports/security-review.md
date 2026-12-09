# SentinelAI Backend FastAPI Security Review

- **Score:** 72 / 100 (Low Risk)
- **Critical:** 0 | **High:** 0 | **Medium:** 0 | **Low:** 14
- **Discovered Endpoints:** 71

| ID | Severity | Title | Location | Recommendation |
|---|---|---|---|---|
| API-01 | Low | Default JWT_SECRET fallback in config.py | `backend/app/core/config.py` | Set a 32+ byte random JWT_SECRET in production .env. |
| API-02 | Low | SQLite fallback when POSTGRES_URL is omitted | `backend/app/database.py` | Use PostgreSQL with TLS in production deployments. |
| API-03 | Low | In-memory WebSocket hub is single-process | `backend/app/services/realtime.py` | Use Redis pub/sub when scaling horizontally across workers. |
| API-04 | Low | Per-endpoint rate limiting not enforced globally | `backend/app/main.py` | Add reverse-proxy or slowapi rate limits on /auth and /guard/unlock. |
| API-05 | Low | Evidence files stored on local filesystem | `backend/app/api/guard.py` | Mount persistent volume or object storage for production containers. |
| API-06 | Low | Outbox fallback writes .eml files when SMTP is unset | `backend/app/services/email.py` | Configure SMTP_HOST and SMTP_FROM in production. |
| API-07 | Low | Dev verification/reset code returned when SMTP is unset | `backend/app/api/auth.py` | Ensure SMTP_HOST is always set in production so dev_code is omitted. |
| API-08 | Low | CORS allows localhost & capacitor origins by default | `backend/app/core/config.py` | Restrict CORS_ORIGINS to deployed origins in production. |
| API-09 | Low | Avatar & evidence uploads served/validated by MIME header | `backend/app/api/routes.py` | Verify image magic bytes in addition to Content-Type. |
| API-10 | Low | OpenRouter timeout falls back to deterministic local rules | `backend/app/services/ai.py` | Monitor 4xx/5xx responses from upstream AI provider. |
| API-11 | Low | Schema auto-migration runs ALTER TABLE on startup | `backend/app/database.py` | Use Alembic migrations for strict production change control. |
| API-12 | Low | Password reset codes valid for 15 minutes | `backend/app/api/auth.py` | Appropriate baseline; consider 10 minutes for high-security tenants. |
| API-13 | Low | Public status endpoint exposes active WebSocket count | `backend/app/main.py` | Omit session counts on unauthenticated endpoints if undesired. |
| API-14 | Low | Python dependency inventory baseline | `backend/requirements.txt` | Audited 12 pinned packages; run pip-audit regularly. |
