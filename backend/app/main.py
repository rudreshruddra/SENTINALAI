import asyncio
import json
import logging
import time
import urllib.request
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
import jwt
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from app import models  # noqa: F401
from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.guard import router as guard_router
from app.api.routes import router as core_router
from app.core.config import BACKEND_DIR, get_settings
from app.database import SessionLocal, ensure_schema
from app.services.realtime import hub
from app.services.vault import read_vault_blob

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    Path(settings.evidence_dir).mkdir(parents=True, exist_ok=True)
    Path(settings.outbox_dir).mkdir(parents=True, exist_ok=True)
    ensure_schema()
    yield

app = FastAPI(title="SentinelAI API", version="1.0.0", lifespan=lifespan)
settings = get_settings()
allowed_origins = sorted({
    *[origin.strip().rstrip("/") for origin in settings.cors_origins.split(",") if origin.strip()],
    "http://localhost:8001",
    "http://127.0.0.1:8001",
})
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

uploads_dir = BACKEND_DIR / "uploads"
uploads_dir.mkdir(parents=True, exist_ok=True)


@app.get("/uploads/{file_path:path}")
def serve_upload_or_vault(file_path: str):
    """Serve face/avatar upload from local disk if present, otherwise stream from PostgreSQL MediaVaultBlob."""
    clean = file_path.lstrip("/")
    target = (uploads_dir / clean).resolve()
    base = uploads_dir.resolve()
    if str(target).startswith(str(base)) and target.is_file():
        return FileResponse(target, headers={"Cache-Control": "private, max-age=300"})
    with SessionLocal() as db:
        found = read_vault_blob(db, f"/uploads/{clean}")
    if found:
        data, content_type = found
        return Response(content=data, media_type=content_type, headers={"Cache-Control": "private, max-age=300"})
    raise HTTPException(404, "Uploaded media not found")

@app.middleware("http")
async def live_cross_device_sync(request: Request, call_next):
    response = await call_next(request)
    if (
        request.method in {"POST", "PUT", "PATCH", "DELETE"}
        and response.status_code < 400
        and request.url.path.startswith("/api/v1/")
        and not request.url.path.startswith("/api/v1/auth/")
        and request.url.path not in {"/api/v1/browser/sync", "/api/v1/guard/logs"}
    ):
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
            try:
                payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
                uid = int(payload["sub"])
                asyncio.create_task(
                    hub.publish(
                        uid,
                        {
                            "type": "state_sync",
                            "path": request.url.path,
                            "method": request.method,
                            "ts": datetime.now(timezone.utc).isoformat(),
                        },
                    )
                )
            except Exception:
                pass
    return response

@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    logging.exception("Unhandled API error", exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": "An unexpected error occurred"})

app.include_router(auth_router, prefix="/api/v1")
app.include_router(guard_router, prefix="/api/v1")
app.include_router(admin_router, prefix="/api/v1")
app.include_router(core_router, prefix="/api/v1", tags=["SentinelAI"])

@app.get("/health")
def health():
    return {"status": "ok", "version": "1.0.0"}

@app.get("/api/v1/public/status")
def public_status():
    return {
        "status": "operational",
        "server_time": datetime.now(timezone.utc).isoformat(),
        "active_live_sessions": hub.active_count,
    }

apk_file = BACKEND_DIR.parent / "frontend" / "android" / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"
GITHUB_RELEASE_API = "https://api.github.com/repos/rudreshruddra/SENTINALAI/releases/tags/latest-apk"
GITHUB_COMMITS_API = "https://api.github.com/repos/rudreshruddra/SENTINALAI/commits?sha=main&per_page=6"
GITHUB_APK_DIRECT_URL = "https://github.com/rudreshruddra/SENTINALAI/releases/download/latest-apk/SentinelAI.apk"
_apk_cache: dict = {"ts": 0.0, "data": None}


def _fetch_recent_changelog() -> list[dict]:
    try:
        req = urllib.request.Request(
            GITHUB_COMMITS_API,
            headers={"Accept": "application/vnd.github+json", "User-Agent": "SentinelAI-Backend"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            commits = json.loads(resp.read().decode("utf-8"))
        out = []
        for c in commits[:6]:
            msg = str((c.get("commit") or {}).get("message") or "").splitlines()[0].strip()
            date_str = str(((c.get("commit") or {}).get("author") or {}).get("date") or "")
            sha = str(c.get("sha") or "")[:7]
            if msg:
                out.append({"sha": sha, "message": msg, "date": date_str})
        return out
    except Exception:
        return []


def _fetch_github_release_apk() -> dict | None:
    now_mono = time.monotonic()
    if _apk_cache["data"] is not None and (now_mono - _apk_cache["ts"]) < 120:
        return _apk_cache["data"]
    try:
        req = urllib.request.Request(
            GITHUB_RELEASE_API,
            headers={"Accept": "application/vnd.github+json", "User-Agent": "ZolGuard-Backend"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
        assets = rel.get("assets") or []
        apk_asset = next((a for a in assets if str(a.get("name", "")).endswith(".apk")), None)
        if not apk_asset:
            return None
        updated_str = apk_asset.get("updated_at") or rel.get("published_at") or ""
        try:
            version_ts = int(datetime.fromisoformat(updated_str.replace("Z", "+00:00")).timestamp())
        except Exception:
            version_ts = int(time.time())
        rel_name = rel.get("name") or "ZolGuard Android Latest"
        rel_body = rel.get("body") or "Latest 24/7 Cloud ZolGuard Android APK."
        import re as _re
        vc_match = _re.search(r"versionCode\s+(\d+)", rel_body) or _re.search(r"Build\s*#(\d+)", rel_name)
        version_code = int(vc_match.group(1)) if vc_match else 0
        changelog = _fetch_recent_changelog()
        info = {
            "available": True,
            "version_ts": version_ts,
            "version_code": version_code,
            "version_name": rel_name,
            "release_notes": rel_body,
            "changelog": changelog,
            "size_bytes": int(apk_asset.get("size") or 0),
            "download_url": "/download/sentinelai.apk",
            "direct_url": apk_asset.get("browser_download_url") or GITHUB_APK_DIRECT_URL,
            "share_url": "https://sentinelai-backend-wlsj.onrender.com/download/sentinelai.apk",
            "source": "github_release",
        }
        _apk_cache["ts"] = now_mono
        _apk_cache["data"] = info
        return info
    except Exception:
        return _apk_cache["data"]


@app.get("/api/v1/public/apk-info")
def apk_info():
    if apk_file.exists():
        stat = apk_file.stat()
        return {
            "available": True,
            "version_ts": int(stat.st_mtime),
            "version_code": 0,
            "version_name": "ZolGuard Android (Local Build)",
            "release_notes": "Latest local APK build ready for wireless install.",
            "size_bytes": stat.st_size,
            "download_url": "/download/sentinelai.apk",
            "share_url": "https://sentinelai-backend-wlsj.onrender.com/download/sentinelai.apk",
            "source": "local",
        }
    gh_info = _fetch_github_release_apk()
    if gh_info:
        return gh_info
    return {
        "available": False,
        "version_ts": 0,
        "version_name": "Pending first cloud build",
        "release_notes": "",
        "size_bytes": 0,
        "download_url": "/download/sentinelai.apk",
        "direct_url": GITHUB_APK_DIRECT_URL,
        "share_url": "https://sentinelai-backend-wlsj.onrender.com/download/sentinelai.apk",
        "source": "none",
    }

@app.get("/download/sentinelai.apk")
def download_apk():
    if apk_file.exists():
        return FileResponse(
            apk_file,
            media_type="application/vnd.android.package-archive",
            filename="SentinelAI.apk",
            headers={"Cache-Control": "no-store"},
        )
    gh_info = _fetch_github_release_apk()
    target = (gh_info.get("direct_url") if gh_info else None) or GITHUB_APK_DIRECT_URL
    return RedirectResponse(url=target, status_code=302)

# Serve the built React SPA so the backend works as a single deployed web application.
dist_dir = Path(settings.frontend_dist)
if (dist_dir / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(dist_dir / "assets")), name="spa-assets")

@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith(("api/", "uploads/", "docs", "redoc", "openapi.json", ".")) or "/." in full_path or ".." in full_path:
        raise HTTPException(404, "Not found")
    index_file = dist_dir / "index.html"
    if not index_file.exists():
        raise HTTPException(404, "Frontend build not found")
    candidate = (dist_dir / full_path).resolve()
    if full_path and candidate.is_file() and dist_dir.resolve() in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(index_file)
