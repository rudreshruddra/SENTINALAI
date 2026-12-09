# SentinelAI Web Frontend Security Review

- **Score:** 72 / 100 (Low Risk)
- **Critical:** 0 | **High:** 0 | **Medium:** 0 | **Low:** 14

| ID | Severity | Title | Location | Recommendation |
|---|---|---|---|---|
| WEB-01 | Low | JWT stored in localStorage | `frontend/src/lib/api.ts` | Use HttpOnly cookies when deploying with a same-site reverse proxy. |
| WEB-02 | Low | Missing Content-Security-Policy meta tag | `frontend/index.html` | Add strict CSP header/meta restricting script-src and connect-src. |
| WEB-03 | Low | Missing X-Frame-Options header in static bundle | `frontend/Dockerfile` | Configure X-Frame-Options: DENY at the edge/Nginx layer. |
| WEB-04 | Low | Large client bundle chunk (>500 kB) | `frontend/vite.config.ts` | Split Three.js and Recharts into lazy-loaded chunks. |
| WEB-05 | Low | Capacitor cleartext enabled for local dev | `frontend/capacitor.config.ts` | Set cleartext: false in production Play Store builds with HTTPS API. |
| WEB-06 | Low | No idle session auto-lock timer on web tab | `frontend/src/components/AppShell.tsx` | Add configurable inactivity lock timeout in addition to lock-on-open. |
| WEB-07 | Low | WebSocket reconnect backoff is fixed (4s) | `frontend/src/hooks/useRealtime.ts` | Use exponential backoff with jitter to avoid reconnect spikes. |
| WEB-08 | Low | Device Guard live camera falls back silently if blocked | `frontend/src/components/GuardLockOverlay.tsx` | Surface camera permission status clearly in Device Guard setup. |
| WEB-09 | Low | Clipboard copy leaves message in OS clipboard | `frontend/src/pages/SafetyCenter.tsx` | Advise user or auto-clear sensitive clipboard text after delay. |
| WEB-10 | Low | Browser Notification permission depends on user prompt | `frontend/src/pages/Threats.tsx` | Prompt during onboarding and fall back to in-app toast banners. |
| WEB-11 | Low | Geolocation watch relies on browser/WebView accuracy | `frontend/src/pages/LiveProtection.tsx` | Filter low-accuracy fixes (>500m) before evaluating movement locks. |
| WEB-12 | Low | Service status endpoint polled every 15s on landing | `frontend/src/pages/Landing.tsx` | Increase interval or pause polling when tab is hidden. |
| WEB-13 | Low | Dev outbox code displayed in UI when SMTP is unset | `frontend/src/pages/Auth.tsx` | Only returned by backend when SMTP_HOST is empty in local dev. |
| WEB-14 | Low | Dependency audit baseline | `frontend/package.json` | Tracked 35 npm packages; run npm audit --production regularly. |
