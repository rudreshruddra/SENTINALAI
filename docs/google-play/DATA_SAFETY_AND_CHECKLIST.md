# SentinelAI — Google Play Data Safety, Content Rating & Release Checklist

## 1. Google Play Data Safety Form Answers
- **Does your app collect or share any of the required user data types?** `Yes` (collects for app functionality & security; does **not** share with third parties or advertisers).
- **Is all of the user data collected by your app encrypted in transit?** `Yes` (HTTPS / WSS enforced via `network_security_config.xml` for production builds).
- **Do you provide a way for users to request that their data is deleted?** `Yes` (in-app deletion of evidence, devices, contacts, geofences + support email for full account deletion).

| Data Type | Collected | Shared | Purpose | Optional / Permission-Based |
|---|---|---|---|---|
| Email address & Name | Yes | No | Account management & security alerts | Required for account |
| Photos & Videos (front camera) | Yes | No | Fraud/intruder prevention & face verification | Optional (Camera permission) |
| Precise Location (GPS) | Yes | No | Safe Anchor & Walk-Away geofence lock | Optional (Location permission) |
| App activity (screen logs) | Yes | No | Authorised guest audit trail | Only during guest sessions |

## 2. Content Rating (IARC)
- Target audience: General / 13+ (not directed at children).
- Violence, Sexual Content, Gambling, Controlled Substances: **None**.
- Expected rating: **PEGI 3 / Everyone (E)**.

## 3. Production Backend HTTPS Setup (Required Before Play Store Upload)
Before generating the final Play Store `.aab`, deploy `backend/` to an HTTPS cloud host (e.g., Render, Railway, or Fly.io) with PostgreSQL (`POSTGRES_URL`), a strong `JWT_SECRET`, and `CORS_ORIGINS` including `https://localhost,capacitor://localhost`:
1. Set GitHub Repository Variables (`Settings → Secrets and variables → Actions → Variables`):
   - `PROD_API_URL`: `https://<your-backend-domain>/api/v1`
   - `PROD_WS_URL`: `wss://<your-backend-domain>/api/v1/ws`
2. Set GitHub Repository Secrets (`Settings → Secrets and variables → Actions → Secrets`):
   - `ANDROID_KEYSTORE_BASE64`: base64 of your upload `.jks` keystore
   - `ANDROID_KEYSTORE_PASSWORD`: keystore password
   - `ANDROID_KEY_ALIAS`: key alias (e.g. `sentinelai`)
   - `ANDROID_KEY_PASSWORD`: key password
3. Trigger the **Android Release Build (APK & AAB)** workflow (`.github/workflows/android-release.yml`) and download the signed `app-release.aab` artifact.

## 4. Google Play Console Testing & Release Progression
> **Note for Personal Play Developer Accounts (created after Nov 2023):** Google Play requires a **Closed Testing** track with at least **12 opted-in testers continuously for 14 days** before unlocking the **Production** track.

1. **Internal Testing:** Upload signed `app-release.aab`, test install, registration, login, web-to-Android sync, camera capture, GPS Safe Anchor, and Quick Hand-Off on physical Android devices.
2. **Closed Testing:** Invite at least 12 testers via email list/Google Group and run for 14 continuous days, fixing any Play Console Pre-Launch Report issues.
3. **Open Testing (Optional):** Expand to public beta testers if desired.
4. **Production Release (Manual Approval Required):** Complete Store Listing, Graphics (512x512 icon, 1024x500 feature graphic, 2+ phone screenshots), Privacy Policy URL, Data Safety, and Content Rating, then submit for Google Play review.
