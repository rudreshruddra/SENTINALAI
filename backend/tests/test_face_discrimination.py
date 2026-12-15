"""Tests for v4 face discrimination, legacy v3-to-v4 migration, and device-monitor snapshot/video endpoints."""

import io
import json
from unittest import TestCase
from unittest.mock import AsyncMock, patch

import numpy as np
from fastapi import BackgroundTasks, FastAPI
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageOps
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.guard import router as guard_router
from app.core.security import current_user, hash_password
from app.database import Base, get_db
from app.models import GuardSettings, IntrusionIncident, LiveLocationState, SecurityEvent, User
from app.services.email import alert_email
from app.services.face import compute_face_signature, face_similarity, is_same_face
from app.services.notify import record_event


def _draw_face_jpeg(
    *,
    skin: tuple[int, int, int],
    bg: tuple[int, int, int],
    hair: tuple[int, int, int],
    eye_y: int = 130,
    eye_sep: int = 35,
    nose_len: int = 45,
    mouth_w: int = 35,
    glasses: bool = False,
    beard: bool = False,
    bright: float = 1.0,
    dx: int = 0,
    dy: int = 0,
    mirror: bool = False,
) -> bytes:
    img = Image.new("RGB", (320, 320), bg)
    d = ImageDraw.Draw(img)
    d.ellipse((70 + dx, 50 + dy, 250 + dx, 270 + dy), fill=skin)
    d.pieslice((65 + dx, 35 + dy, 255 + dx, 160 + dy), 180, 360, fill=hair)
    d.ellipse((160 - eye_sep - 15 + dx, eye_y + dy, 160 - eye_sep + 15 + dx, eye_y + 18 + dy), fill=(30, 30, 30))
    d.ellipse((160 + eye_sep - 15 + dx, eye_y + dy, 160 + eye_sep + 15 + dx, eye_y + 18 + dy), fill=(30, 30, 30))
    d.polygon(
        [
            (160 + dx, eye_y + 15 + dy),
            (148 + dx, eye_y + 15 + nose_len + dy),
            (172 + dx, eye_y + 15 + nose_len + dy),
        ],
        fill=(max(0, skin[0] - 25), max(0, skin[1] - 25), max(0, skin[2] - 25)),
    )
    d.arc(
        (160 - mouth_w + dx, eye_y + 25 + nose_len + dy, 160 + mouth_w + dx, eye_y + 55 + nose_len + dy),
        0,
        180,
        fill=(140, 60, 60),
        width=5,
    )
    if glasses:
        d.rectangle((160 - eye_sep - 22 + dx, eye_y - 6 + dy, 160 - eye_sep + 22 + dx, eye_y + 24 + dy), outline=(10, 10, 10), width=5)
        d.rectangle((160 + eye_sep - 22 + dx, eye_y - 6 + dy, 160 + eye_sep + 22 + dx, eye_y + 24 + dy), outline=(10, 10, 10), width=5)
    if beard:
        d.pieslice((75 + dx, 185 + dy, 245 + dx, 272 + dy), 0, 180, fill=(35, 30, 28))
    if bright != 1.0:
        arr = np.clip(np.asarray(img, dtype=np.float32) * bright, 0, 255).astype(np.uint8)
        img = Image.fromarray(arr)
    if mirror:
        img = ImageOps.mirror(img)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


class FaceDiscriminationTests(TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        with self.sessions() as db:
            self.user = User(email="owner@example.com", full_name="Owner User", password_hash=hash_password("Pass123!"))
            db.add(self.user)
            db.commit()
            db.refresh(self.user)
            db.add(GuardSettings(user_id=self.user.id, enabled=True, pin_hash=hash_password("2468")))
            db.commit()

        def test_db():
            with self.sessions() as db:
                yield db

        app = FastAPI()
        app.include_router(guard_router, prefix="/api/v1")
        app.dependency_overrides[get_db] = test_db
        app.dependency_overrides[current_user] = lambda: self.user
        self.client = self.enterContext(TestClient(app))
        self.enterContext(patch("app.api.guard.record_event", new_callable=AsyncMock))

    def test_v4_separates_different_faces_while_accepting_same_face_variations(self):
        bbox = (70 / 320, 50 / 320, 250 / 320, 270 / 320)
        owner_ref = _draw_face_jpeg(skin=(210, 165, 130), bg=(235, 235, 240), hair=(30, 25, 20), beard=True)
        owner_dark = _draw_face_jpeg(
            skin=(210, 165, 130), bg=(30, 35, 40), hair=(30, 25, 20), beard=True, bright=0.55, dx=8, dy=-6, mirror=True,
        )
        owner_bright = _draw_face_jpeg(
            skin=(210, 165, 130), bg=(255, 250, 240), hair=(30, 25, 20), beard=True, bright=1.25, dx=-5, dy=5,
        )
        intruder_a = _draw_face_jpeg(
            skin=(240, 205, 180), bg=(40, 45, 55), hair=(180, 120, 60), eye_y=120, eye_sep=42, nose_len=36, mouth_w=44, glasses=True,
        )
        intruder_b = _draw_face_jpeg(
            skin=(120, 85, 65), bg=(200, 190, 170), hair=(15, 15, 15), eye_y=142, eye_sep=28, nose_len=55, mouth_w=26,
        )

        sig_ref = compute_face_signature(owner_ref, face_bbox=bbox)
        dark_bbox = (1.0 - (250 + 8) / 320, (50 - 6) / 320, 1.0 - (70 + 8) / 320, (270 - 6) / 320)
        sig_dark = compute_face_signature(owner_dark, face_bbox=dark_bbox)
        bright_bbox = ((70 - 5) / 320, (50 + 5) / 320, (250 - 5) / 320, (270 + 5) / 320)
        sig_bright = compute_face_signature(owner_bright, face_bbox=bright_bbox)
        sig_int_a = compute_face_signature(intruder_a, face_bbox=bbox)
        sig_int_b = compute_face_signature(intruder_b, face_bbox=bbox)

        self.assertEqual(json.loads(sig_ref)["v"], 4)
        self.assertGreaterEqual(face_similarity(sig_ref, sig_dark), 0.65)
        self.assertGreaterEqual(face_similarity(sig_ref, sig_bright), 0.65)
        self.assertTrue(is_same_face(sig_ref, sig_dark))
        self.assertLess(face_similarity(sig_ref, sig_int_a), 0.56)
        self.assertLess(face_similarity(sig_ref, sig_int_b), 0.56)
        self.assertFalse(is_same_face(sig_ref, sig_int_a))
        self.assertFalse(is_same_face(sig_ref, sig_int_b))

        # Dual-scale check: Owner enrolled WITHOUT face_bbox (legacy / It's Me) still matches live ML Kit WITH face_bbox!
        sig_legacy_no_bbox = compute_face_signature(owner_ref)
        self.assertGreaterEqual(face_similarity(sig_legacy_no_bbox, sig_dark), 0.60)
        self.assertLess(face_similarity(sig_legacy_no_bbox, sig_int_a), 0.54)
        self.assertLess(face_similarity(sig_legacy_no_bbox, sig_int_b), 0.54)

    def test_device_monitor_snapshot_and_video_detects_intruder(self):
        bbox_str = f"{70/320:.4f},{50/320:.4f},{250/320:.4f},{270/320:.4f}"
        owner_bytes = _draw_face_jpeg(skin=(210, 165, 130), bg=(235, 235, 240), hair=(30, 25, 20), beard=True)
        owner_night = _draw_face_jpeg(skin=(210, 165, 130), bg=(28, 30, 38), hair=(30, 25, 20), beard=True, bright=0.65)
        stranger_bytes = _draw_face_jpeg(
            skin=(240, 205, 180), bg=(40, 45, 55), hair=(180, 120, 60), eye_y=120, eye_sep=42, nose_len=36, mouth_w=44, glasses=True,
        )

        # Enroll Owner
        res_enroll = self.client.post(
            "/api/v1/guard/owner-face",
            headers={"x-master-pin": "2468"},
            files={"file": ("owner.jpg", owner_bytes, "image/jpeg")},
            data={"face_bbox": bbox_str},
        )
        self.assertEqual(res_enroll.status_code, 200, res_enroll.text)

        # Owner in dark room -> verified as Owner, not flagged
        res_owner = self.client.post(
            "/api/v1/guard/device-monitor/snapshot",
            files={"file": ("snap.jpg", owner_night, "image/jpeg")},
            data={"app_name": "WhatsApp", "package_name": "com.whatsapp", "face_bbox": bbox_str},
        )
        self.assertEqual(res_owner.status_code, 200, res_owner.text)
        body_owner = res_owner.json()
        self.assertTrue(body_owner["is_owner"])
        self.assertFalse(body_owner["is_non_owner"])
        self.assertGreaterEqual(body_owner["owner_score"], 0.60)

        # Different person -> flagged as Non-Owner, threat saved
        res_stranger = self.client.post(
            "/api/v1/guard/device-monitor/snapshot",
            files={"file": ("stranger.jpg", stranger_bytes, "image/jpeg")},
            data={
                "app_name": "Instagram",
                "package_name": "com.instagram.android",
                "face_bbox": bbox_str,
                "recent_apps": "WhatsApp, Gallery",
            },
        )
        self.assertEqual(res_stranger.status_code, 200, res_stranger.text)
        body_stranger = res_stranger.json()
        self.assertFalse(body_stranger["is_owner"])
        self.assertTrue(body_stranger["is_non_owner"])
        self.assertTrue(body_stranger["saved_threat"])
        self.assertLess(body_stranger["owner_score"], 0.56)
        self.assertGreater(body_stranger["incident_id"], 0)

        # Upload screen recording video for intruder
        fake_mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + (b"\x00" * 2048)
        res_video = self.client.post(
            "/api/v1/guard/device-monitor/video",
            files={"file": ("clip.mp4", fake_mp4, "video/mp4")},
            data={
                "unknown_person_id": str(body_stranger["unknown_person_id"]),
                "face_incident_id": str(body_stranger["incident_id"]),
                "app_name": "Chrome",
                "package_name": "com.android.chrome",
                "recent_apps": "WhatsApp, Gallery",
            },
        )
        self.assertEqual(res_video.status_code, 200, res_video.text)
        vid_id = res_video.json()["incident_id"]
        with self.sessions() as db:
            vid_inc = db.scalar(select(IntrusionIncident).where(IntrusionIncident.id == vid_id))
            self.assertIsNotNone(vid_inc)
            self.assertEqual(vid_inc.kind, "video")
            self.assertIn("Chrome", vid_inc.app_name)
            self.assertIn("WhatsApp, Gallery", vid_inc.app_name)

        # Upload lock-screen front-camera fallback video with GPS coords
        res_cam_video = self.client.post(
            "/api/v1/guard/device-monitor/video",
            files={"file": ("cam.mp4", fake_mp4, "video/mp4")},
            data={
                "unknown_person_id": str(body_stranger["unknown_person_id"]),
                "face_incident_id": str(body_stranger["incident_id"]),
                "app_name": "Lock Screen (Phone Locked)",
                "package_name": "android.lockscreen",
                "video_source": "camera",
                "latitude": "12.9716",
                "longitude": "77.5946",
            },
        )
        self.assertEqual(res_cam_video.status_code, 200, res_cam_video.text)
        cam_vid_id = res_cam_video.json()["incident_id"]
        with self.sessions() as db:
            cam_inc = db.scalar(select(IntrusionIncident).where(IntrusionIncident.id == cam_vid_id))
            self.assertIsNotNone(cam_inc)
            self.assertEqual(cam_inc.kind, "video")
            self.assertIn("Front-Camera Video", cam_inc.device_label)
            self.assertEqual(cam_inc.latitude, "12.9716")
            self.assertEqual(cam_inc.longitude, "77.5946")

    def test_record_event_and_alert_email_always_include_map_link(self):
        import asyncio

        html_out, text_out = alert_email(
            "Intruder Alert",
            ["Unrecognized face detected."],
            "Open ZolGuard",
            map_url="https://maps.google.com/?q=17.3850,78.4867",
            coords_label="17.3850, 78.4867",
        )
        self.assertIn("https://maps.google.com/?q=17.3850,78.4867", html_out)
        self.assertIn("Open Detection Location on Google Maps", html_out)
        self.assertIn("Location Map: https://maps.google.com/?q=17.3850,78.4867", text_out)

        with self.sessions() as db:
            db.add(LiveLocationState(user_id=self.user.id, latitude="17.3850", longitude="78.4867"))
            db.commit()
            bg = BackgroundTasks()
            with patch("app.services.notify.hub.publish", new_callable=AsyncMock), patch(
                "app.services.notify.send_email"
            ) as mock_send:
                ev = asyncio.run(
                    record_event(
                        db,
                        self.user,
                        "Lock Screen Intruder",
                        "high",
                        "Unknown face detected on lock screen.",
                        background=bg,
                        email=True,
                    )
                )
                self.assertIn("https://maps.google.com/?q=17.3850,78.4867", ev.description)
                self.assertEqual(len(bg.tasks), 1)
                task = bg.tasks[0]
                self.assertIn("Open Detection Location on Google Maps", task.args[2])
                self.assertIn("https://maps.google.com/?q=17.3850,78.4867", task.args[3])
                self.assertFalse(mock_send.called)  # queued cleanly on BackgroundTasks

    def test_ai_service_uses_ollama_when_configured(self):
        import asyncio
        from types import SimpleNamespace
        from app.services.ai import AIService

        fake_settings = SimpleNamespace(
            ollama_base_url="http://localhost:11434",
            ollama_model="llama3.2:3b",
            openrouter_api_key=None,
            openrouter_model="openai/gpt-4.1-mini",
            frontend_url="http://localhost:5173",
        )

        class FakeResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"choices": [{"message": {"content": "Ollama local guidance active."}}]}

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, json=None, headers=None):
                self.last_url = url
                self.last_model = (json or {}).get("model")
                return FakeResp()

        with patch("app.services.ai.get_settings", return_value=fake_settings), patch(
            "app.services.ai.httpx.AsyncClient", FakeClient
        ):
            ans = asyncio.run(AIService().ask("How do I secure my Android phone?", 85))
            self.assertEqual(ans, "Ollama local guidance active.")

    def test_sface_neural_scoring_and_model_availability(self):
        from app.services.face import _sface_cosine_to_score, is_sface_available

        self.assertTrue(is_sface_available())
        # Same person SFace cosine (~0.42–0.75) maps >= 0.56 (Owner threshold)
        self.assertGreaterEqual(_sface_cosine_to_score(0.35), 0.56)
        self.assertGreaterEqual(_sface_cosine_to_score(0.55), 0.80)
        # Different person SFace cosine (<= 0.25) maps well below 0.56
        self.assertLess(_sface_cosine_to_score(0.25), 0.45)
        self.assertLess(_sface_cosine_to_score(0.10), 0.15)

        rng = np.random.default_rng(42)
        v_owner = rng.standard_normal(128).astype(np.float32)
        v_owner /= np.linalg.norm(v_owner)
        v_same = v_owner + rng.normal(0, 0.08, size=128).astype(np.float32)
        v_same /= np.linalg.norm(v_same)
        v_other = rng.standard_normal(128).astype(np.float32)
        v_other /= np.linalg.norm(v_other)

        sig_owner = json.dumps({"v": 4, "sha": "a1", "sface": v_owner.tolist(), "hog": []})
        sig_same = json.dumps({"v": 4, "sha": "a2", "sface": v_same.tolist(), "hog": []})
        sig_other = json.dumps({"v": 4, "sha": "a3", "sface": v_other.tolist(), "hog": []})

        self.assertGreaterEqual(face_similarity(sig_owner, sig_same), 0.56)
        self.assertLess(face_similarity(sig_owner, sig_other), 0.45)

    def test_location_update_and_persistent_live_location_preference(self):
        from app.api.routes import router as main_router

        app = FastAPI()
        app.include_router(main_router, prefix="/api/v1")

        def test_db():
            with self.sessions() as db:
                yield db

        app.dependency_overrides[get_db] = test_db
        app.dependency_overrides[current_user] = lambda: self.user
        client = TestClient(app)

        # /location/update must exist (used by Android SentinelGuardService & GuardLockOverlay)
        r_upd = client.post("/api/v1/location/update", json={"latitude": 17.4412, "longitude": 78.3911, "accuracy_meters": 12})
        self.assertEqual(r_upd.status_code, 200)

        # Owner can enable persistent always-on live location
        r_on = client.put("/api/v1/location/preference", json={"enabled": True})
        self.assertEqual(r_on.status_code, 200)
        self.assertTrue(r_on.json()["enabled"])

        # Reading preference returns enabled=True + saved live coords
        r_get = client.get("/api/v1/location/preference")
        self.assertEqual(r_get.status_code, 200)
        self.assertTrue(r_get.json()["enabled"])
        self.assertEqual(r_get.json()["latitude"], "17.4412")

        # Guest session cannot disable live location
        r_guest = client.put("/api/v1/location/preference", json={"enabled": False}, headers={"X-ZolGuard-Role": "guest"})
        self.assertEqual(r_guest.status_code, 403)

        # Owner can explicitly disable it
        r_off = client.put("/api/v1/location/preference", json={"enabled": False})
        self.assertEqual(r_off.status_code, 200)
        self.assertFalse(r_off.json()["enabled"])
