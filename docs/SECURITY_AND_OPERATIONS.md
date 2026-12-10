# SentinelAI 4.0 — Security Model, Testing, Deployment, Android & Known Limitations

## Security Model (`SECURITY_MODEL.md`)
- **Authentication:** `pbkdf2_sha256` password/PIN/recovery-code hashing; HS256 JWT tokens with `token_version` invalidation.
- **Authorization:** Every `/api/v1/v4/*` endpoint validates `record.user_id == current_user.id` to prevent IDOR.
- **Evidence Integrity:** SHA-256 cryptographic digest + HMAC-SHA256 signed manifest per evidence record; re-verification detects byte modification or missing files.
- **Decoy Isolation:** Decoy mode uses an independent hashed passcode, returns only owner-defined non-sensitive notes, never displays real evidence, and never deletes real data.
- **No Hidden Surveillance:** Location sharing in Safety Journey is explicit, visible, and revocable with one tap.

## Android Setup (`ANDROID_SETUP.md`)
- Built with **Capacitor 8** (`frontend/android`, application ID `com.sentinelai.app`).
- Native Java components: `MainActivity.java` (WebView mixed-content support for local LAN testing + permission bridge) and `PowerGuardReceiver.java` (`ACTION_SHUTDOWN` / `BOOT_COMPLETED` forensic logging).
- Build commands:
  ```bash
  cd frontend
  npm run build
  npx cap sync android
  cd android
  ./gradlew assembleDebug --no-daemon
  ```

## Deployment Guide (`DEPLOYMENT_GUIDE.md`)
- **Frontend:** Deployed on Vercel (`https://sentinalai-eight.vercel.app`) with `VITE_API_URL` pointing to the live HTTPS backend.
- **Backend:** Deployable on Render (`render.yaml`) or Docker (`docker-compose.yml`) with `POSTGRES_URL`, `JWT_SECRET`, and `CORS_ORIGINS` configured via environment variables.
- **Rollback:** Revert to previous commit tag or run `alembic downgrade base` to cleanly remove v4 tables without affecting v1 data.

## Known Platform Limitations (`KNOWN_LIMITATIONS.md`)
1. **Android Hardware Power-Off Interception:** Standard non-root Android apps cannot block the hardware power button or forced battery shutdown. `PowerGuardReceiver` logs `ACTION_SHUTDOWN` / `BOOT_COMPLETED` events on best-effort basis and queues them for sync.
2. **Continuous Background Camera Access:** Android 11+ restricts silent background camera capture when the app is not in foreground; SentinelAI captures photos/video only during active foreground sessions with explicit camera permission.
3. **Cross-Device OS Control:** Guardian Network synchronizes alerts and revokes SentinelAI sessions/trust status; one Android device cannot silently control another device's OS without platform MDM enrollment.
4. **Third-Party App Inspection:** Privacy Leak Detector inspects supported browser/Android permissions and SentinelAI account configuration only — it does not read other apps' private storage or traffic.
5. **Heuristic AI Scores:** Behavioral threat scores and crime scene interpretations are explainable heuristic indicators and never guarantee an active attack.
