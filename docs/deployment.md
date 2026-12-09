# Update the existing Vercel and Railway deployment

Deploy the branch containing the latest fixes. Changes in the Codex workspace are not on GitHub until they are committed and pushed; redeploying the old GitHub revision will not include them. Publishing a Codex cloud environment does not publish this website.

## Railway API

Use the existing backend service and database. Do not create replacements if they already hold account data.

- Repository root: `backend`.
- Builder: the existing `backend/Dockerfile` (Python 3.12).
- Keep the Dockerfile's start command; it runs Uvicorn on `0.0.0.0` using Railway's `PORT`.
- Health check: `/health`.
- Use one replica and one worker while realtime connections are stored in memory.

In the backend service's variables, configure:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Reference to the existing PostgreSQL service's connection string |
| `JWT_SECRET` | Keep an existing strong secret; replace the development default using a securely generated random value |
| `CORS_ORIGINS` | The exact public Vercel origin, such as `https://your-project.vercel.app` |

An existing valid `POSTGRES_URL` can be used instead of `DATABASE_URL`. It takes precedence, so do not leave the example placeholder set while expecting `DATABASE_URL` to work. Enter credentials only in Railway's variables, never in Git or chat. `OPENROUTER_API_KEY` is optional; local security guidance works without it.

Use the service's public HTTPS domain. Opening `https://YOUR_API_HOST/health` should return `{"status":"ok"}` after deployment.

The application creates missing tables on startup. There are currently no Alembic revision files, so `alembic upgrade head` is not a schema setup command for this checkout. Attach a persistent volume at `/app/uploads` if uploaded avatars must survive redeployments; PostgreSQL holds account and device records.

## Vercel frontend

Update the existing project's settings:

| Setting | Value |
| --- | --- |
| Root directory | `frontend` |
| Framework | Vite |
| Node version | 24.x (validated locally; dependencies require at least Node 22) |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `dist` |

Set these variables for the production deployment, replacing `YOUR_API_HOST` with the Railway public hostname only:

```text
VITE_API_URL=https://YOUR_API_HOST/api/v1
VITE_WS_URL=wss://YOUR_API_HOST/api/v1/ws
```

Vite embeds these values during the build. Trigger a new frontend deployment after changing them. Do not put database credentials, `JWT_SECRET`, or the OpenRouter key in Vercel's frontend variables.

`frontend/vercel.json` provides the SPA fallback so opening or refreshing `/login`, `/app`, and `/app/live` works. Railway's `CORS_ORIGINS` must include the Vercel production origin and any custom origin that serves the app, separated by commas.

## Verify the published app

1. Confirm the backend `/health` response.
2. Open the public Vercel URL and register a temporary test account.
3. Sign out and sign back in.
4. Connect the browser in Live protection and confirm the live stream connects.
5. Run a security check, mark the alert reviewed, and verify the dashboard score updates.
6. Refresh `/app/live` directly to verify Vercel routing.

Both services must deploy the intended GitHub revision. Check the deployed commit in each service before diagnosing stale behavior. If the frontend cannot reach the backend, check the built API URL and Railway's allowed origins first; if the live stream fails, check the `wss://` URL.
