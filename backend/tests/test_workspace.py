"""Regression tests for account scores, browser cleanup, and geofences.

Run from backend with: python -m unittest discover -s tests -v
"""

from datetime import datetime, timedelta, timezone
from unittest import TestCase
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import router
from app.core.security import current_user
from app.database import Base, get_db
from app.models import (
    BrowserDeviceState,
    BrowserStateMetric,
    Device,
    EventAcknowledgement,
    Geofence,
    SecurityEvent,
    User,
)
from app.schemas import GeofenceIn


class WorkspaceTests(TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
        )

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _record):
            connection.execute("PRAGMA foreign_keys=ON")

        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        with self.sessions() as db:
            self.user = User(email="workspace@example.com", full_name="Workspace Test", password_hash="unused")
            self.other_user = User(email="other@example.com", full_name="Other Account", password_hash="unused")
            db.add_all([self.user, self.other_user])
            db.commit()
            self.assertEqual(db.connection().exec_driver_sql("PRAGMA foreign_keys").scalar(), 1)

        def test_db():
            with self.sessions() as db:
                yield db

        # A separate application avoids the production lifespan and database.
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        app.dependency_overrides[get_db] = test_db
        app.dependency_overrides[current_user] = lambda: self.user
        self.client = self.enterContext(TestClient(app))
        self.ai = self.enterContext(patch("app.api.routes.AIService.ask", new_callable=AsyncMock))
        self.ai.return_value = "Test briefing"

    def get(self, path):
        response = self.client.get(f"/api/v1{path}")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def add_device(self, user_id=None, risk_score=0):
        with self.sessions() as db:
            device = Device(user_id=user_id or self.user.id, name="Test browser", platform="Web", risk_score=risk_score)
            db.add(device)
            db.commit()
            return device.id

    def add_events(self, count, user_id=None):
        with self.sessions() as db:
            events = [SecurityEvent(
                user_id=user_id or self.user.id, title=f"Event {index}", severity="low",
                description="Regression fixture", occurred_at=datetime.now(timezone.utc) + timedelta(seconds=index),
            ) for index in range(count)]
            db.add_all(events)
            db.commit()
            return [item.id for item in events]

    def add_browser_state(self, device_id, *, user_id=None, online=True):
        with self.sessions() as db:
            db.add(BrowserDeviceState(device_id=device_id, user_id=user_id or self.user.id, online=online))
            db.add_all([BrowserStateMetric(
                device_id=device_id, user_id=user_id or self.user.id, online=online, battery_percent=80,
            ) for _ in range(2)])
            db.commit()

    def test_acknowledgement_restores_score_and_preserves_activity(self):
        self.add_device(risk_score=7)
        event_ids = self.add_events(2)
        self.assertEqual(self.get("/dashboard")["score"], 69)
        for event_id in event_ids:
            for _ in range(2):
                response = self.client.post(f"/api/v1/alerts/{event_id}/acknowledge")
                self.assertEqual(response.status_code, 200, response.text)
        dashboard = self.get("/dashboard")
        self.assertEqual(dashboard["score"], 93)
        self.assertEqual(dashboard["score_label"], "No unresolved activity")
        self.assertEqual(dashboard["recommendations"], ["No action is currently required"])
        self.assertEqual(len(dashboard["events"]), 2)
        self.assertEqual(len(self.get("/activity")), 2)
        self.assertTrue(all(alert["acknowledged"] for alert in self.get("/alerts")))
        with self.sessions() as db:
            self.assertEqual(db.scalar(select(func.count(EventAcknowledgement.id))), 2)

    def test_dashboard_counts_unreviewed_events_outside_preview_and_own_account(self):
        self.add_device()
        event_ids = self.add_events(12)
        self.add_events(4, self.other_user.id)
        with self.sessions() as db:
            # Acknowledgements are account-scoped even if old data is inconsistent.
            db.add(EventAcknowledgement(event_id=event_ids[0], user_id=self.other_user.id))
            db.add_all([EventAcknowledgement(event_id=event_id, user_id=self.user.id) for event_id in event_ids[-3:]])
            db.commit()
        dashboard = self.get("/dashboard")
        self.assertEqual(len(dashboard["events"]), 8)
        self.assertEqual(dashboard["score_label"], "9 items need review")
        self.assertEqual(dashboard["score"], 0)
        # All remaining unresolved events can be older than the displayed history.
        with self.sessions() as db:
            db.add_all([EventAcknowledgement(event_id=event_id, user_id=self.user.id) for event_id in event_ids[2:-3]])
            db.commit()
        dashboard = self.get("/dashboard")
        self.assertEqual(dashboard["score_label"], "2 items need review")
        self.assertEqual(dashboard["score"], 76)

    def test_ai_scores_match_dashboard_before_and_after_review(self):
        for with_device in (False, True):
            with self.subTest(with_device=with_device):
                if with_device:
                    self.add_device(risk_score=8)
                    self.add_device(risk_score=3)
                    event_ids = self.add_events(7)
                    with self.sessions() as db:
                        db.add_all([EventAcknowledgement(event_id=event_id, user_id=self.user.id) for event_id in event_ids[:2]])
                        db.commit()
                expected_score = 29 if with_device else 0
                self.assertEqual(self.get("/dashboard")["score"], expected_score)
                for path, body in (("/ai/ask", {"message": "How safe am I?"}), ("/ai/live-briefing", None)):
                    response = self.client.post(f"/api/v1{path}", json=body)
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(response.json()["score"], expected_score)
                    self.assertEqual(self.ai.await_args.args[1], expected_score)

    def test_deleting_device_removes_children_and_live_presence(self):
        device_id = self.add_device()
        self.add_browser_state(device_id)
        other_id = self.add_device(self.other_user.id)
        self.add_browser_state(other_id, user_id=self.other_user.id)
        self.assertTrue(self.get("/security/live-context")["browser_online"])
        self.assertEqual(len(self.get("/dashboard/metrics")), 2)

        response = self.client.delete(f"/api/v1/devices/{device_id}")
        self.assertEqual(response.status_code, 200, response.text)
        with self.sessions() as db:
            self.assertIsNone(db.get(Device, device_id))
            for model in (BrowserDeviceState, BrowserStateMetric):
                self.assertEqual(db.scalar(select(func.count()).select_from(model).where(model.device_id == device_id)), 0)
                self.assertGreater(db.scalar(select(func.count()).select_from(model).where(model.device_id == other_id)), 0)
        self.assertFalse(self.get("/security/live-context")["browser_online"])
        self.assertEqual(self.get("/dashboard/metrics"), [])
        response = self.client.post("/api/v1/ai/live-briefing")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("No connected browser session.", self.ai.await_args.args[0])
        self.assertEqual(self.client.get(f"/api/v1/devices/{device_id}/live").status_code, 404)

    def test_deleting_another_accounts_device_preserves_children(self):
        device_id = self.add_device(self.other_user.id)
        self.add_browser_state(device_id, user_id=self.other_user.id)
        self.assertEqual(self.client.delete(f"/api/v1/devices/{device_id}").status_code, 404)
        with self.sessions() as db:
            self.assertIsNotNone(db.get(Device, device_id))
            self.assertEqual(db.scalar(select(func.count(BrowserDeviceState.id))), 1)
            self.assertEqual(db.scalar(select(func.count(BrowserStateMetric.id))), 2)

    def test_legacy_orphan_browser_records_do_not_appear_in_live_reads(self):
        # Simulate rows left by older SQLite deployments that disabled FK checks.
        with self.engine.connect() as connection:
            connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
            connection.commit()
            self.add_browser_state(99999)
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            self.assertEqual(connection.exec_driver_sql("PRAGMA foreign_keys").scalar(), 1)
        self.assertFalse(self.get("/security/live-context")["browser_online"])
        self.assertEqual(self.get("/dashboard/metrics"), [])
        response = self.client.post("/api/v1/ai/live-briefing")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("No connected browser session.", self.ai.await_args.args[0])

    def test_geofence_rejects_out_of_bounds_and_nonfinite_coordinates(self):
        body = {"name": "Home", "latitude": 0, "longitude": 0, "radius_meters": 100}
        for field, invalid_values in (
            ("latitude", (-90.01, 90.01, "NaN", "Infinity", "-Infinity")),
            ("longitude", (-180.01, 180.01, "NaN", "Infinity", "-Infinity")),
        ):
            for value in invalid_values:
                with self.subTest(field=field, value=value):
                    response = self.client.post("/api/v1/geofences", json={**body, field: value})
                    self.assertEqual(response.status_code, 422, response.text)
            for value in (float("nan"), float("inf"), float("-inf")):
                with self.subTest(field=field, nonfinite=value), self.assertRaises(ValidationError):
                    GeofenceIn(**{**body, field: value})
        with self.sessions() as db:
            self.assertEqual(db.scalar(select(func.count(Geofence.id))), 0)

    def test_geofence_accepts_coordinate_boundaries(self):
        for latitude, longitude in ((-90, -180), (90, 180), (0, 0)):
            with self.subTest(latitude=latitude, longitude=longitude):
                response = self.client.post("/api/v1/geofences", json={
                    "name": "Boundary", "latitude": latitude, "longitude": longitude, "radius_meters": 100,
                })
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(float(response.json()["latitude"]), latitude)
                self.assertEqual(float(response.json()["longitude"]), longitude)
