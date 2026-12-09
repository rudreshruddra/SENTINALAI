# SentinelAI — Project Architecture & QA Analysis

## 1. Discovered Technology Stack
- **Web Frontend (`frontend/`):** React 18, TypeScript, Vite 6, Tailwind CSS 3, React Router v7, TanStack React Query v5, Axios, Recharts, Three.js (`@react-three/fiber`), Framer Motion, GSAP, Lenis, Lucide icons.
- **Android Application (`frontend/android/`):** Capacitor 8 (`@capacitor/core`, `@capacitor/android`, `@capacitor/local-notifications`), `appId: com.praneethpw.sentinelai`, `MainActivity extends BridgeActivity`, permissions: `INTERNET`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`, `POST_NOTIFICATIONS`, `VIBRATE`.
- **Backend (`backend/`):** FastAPI, Uvicorn, SQLAlchemy 2.0, Pydantic Settings, PyJWT (`HS256`), Passlib (`pbkdf2_sha256`), `httpx`, Pillow + NumPy (shift-tolerant `v3` face-signature matching), SMTP + local `.eml` outbox fallback.
- **Database:** PostgreSQL (`POSTGRES_URL` / Neon) with automatic SQLite (`sentinelai.db`) fallback and schema auto-migration (`ensure_schema()`).

## 2. Core Modules & Routes
- **Public:** `/` (`Landing`), `/login`, `/register`, `/verify-email`, `/forgot-password`
- **User Workspace (`/app`):** Overview Dashboard (`/app`), Device Guard (`/app/guard`), Live Protection (`/app/live`), Live Safety Center (`/app/safety`), Threat Detection (`/app/threats`), Safety Circle (`/app/contacts`), Security Assistant (`/app/assistant`), Settings (`/app/settings`)
- **Admin Console (`/admin`):** Platform KPIs, 14-day intrusion trend, User Management + Movement Range customization, Global Intruder Evidence, Global Event Log.
