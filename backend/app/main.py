import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from app import models  # noqa: F401
from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.guard import router as guard_router
from app.api.routes import router as core_router
from app.core.config import BACKEND_DIR, get_settings
from app.core.security import websocket_user_id
from app.database import ensure_schema
from app.services.realtime import hub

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
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

uploads_dir = BACKEND_DIR / "uploads"
uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(uploads_dir)), name="uploads")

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
            uid = websocket_user_id(token)
            if uid:
                await hub.publish(
                    uid,
                    {
                        "type": "state_sync",
                        "path": request.url.path,
                        "method": request.method,
                        "ts": datetime.now(timezone.utc).isoformat(),
                    },
                )
    return response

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
            uid = websocket_user_id(token)
            if uid:
                await hub.publish(
                    uid,
                    {
                        "type": "state_sync",
                        "path": request.url.path,
                        "method": request.method,
                        "ts": datetime.now(timezone.utc).isoformat(),
                    },
                )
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

@app.get("/api/v1/public/apk-info")
def apk_info():
    if not apk_file.exists():
        return {"available": False, "version_ts": 0, "size_bytes": 0, "download_url": "/download/sentinelai.apk"}
    stat = apk_file.stat()
    return {
        "available": True,
        "version_ts": int(stat.st_mtime),
        "size_bytes": stat.st_size,
        "download_url": "/download/sentinelai.apk",
    }

@app.get("/download/sentinelai.apk")
def download_apk():
    if not apk_file.exists():
        raise HTTPException(404, "Android APK has not been built yet.")
    return FileResponse(
        apk_file,
        media_type="application/vnd.android.package-archive",
        filename="SentinelAI.apk",
        headers={"Cache-Control": "no-store"},
    )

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
