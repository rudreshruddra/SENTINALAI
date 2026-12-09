import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import jwt
from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import router, websocket_feed
from app.core.config import get_settings
from app.core.security import create_token, websocket_user_id
from app.database import Base
from app.models import User
from app.services.realtime import RealtimeHub, hub


class WebSocketAuthenticationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            'sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool
        )
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine)
        with self.sessions() as db:
            user = User(email='socket@example.com', full_name='Socket test', password_hash='unused')
            db.add(user)
            db.commit()
            self.user_id = user.id
        self.session_patch = patch('app.core.security.SessionLocal', self.sessions)
        self.session_patch.start()
        self.addCleanup(self.session_patch.stop)
        self.addCleanup(self.engine.dispose)
        self.app = FastAPI()
        self.app.include_router(router, prefix='/api/v1')

    def test_current_user_can_connect_and_disconnect(self):
        token = create_token(self.user_id)
        with TestClient(self.app) as client:
            with client.websocket_connect(f'/api/v1/ws?token={token}'):
                self.assertEqual(hub.active_count, 1)
        self.assertEqual(hub.active_count, 0)

    def test_deleted_user_token_is_rejected(self):
        token = create_token(self.user_id)
        with self.sessions() as db:
            db.delete(db.get(User, self.user_id))
            db.commit()
        self.assertIsNone(websocket_user_id(token))
        with TestClient(self.app) as client:
            with self.assertRaises(WebSocketDisconnect) as error:
                with client.websocket_connect(f'/api/v1/ws?token={token}'):
                    self.fail('Deleted user was accepted')
        self.assertEqual(error.exception.code, 1008)
        self.assertEqual(hub.active_count, 0)

    def test_invalid_and_expired_tokens_are_rejected(self):
        expired = jwt.encode(
            {'sub': str(self.user_id), 'exp': datetime.now(timezone.utc) - timedelta(seconds=1)},
            get_settings().jwt_secret, algorithm='HS256',
        )
        with TestClient(self.app) as client:
            for token in ('invalid', expired):
                with self.subTest(token_type='expired' if token == expired else 'malformed'):
                    with self.assertRaises(WebSocketDisconnect):
                        with client.websocket_connect(f'/api/v1/ws?token={token}'):
                            self.fail('Invalid token was accepted')
        self.assertEqual(hub.active_count, 0)


class FakeSocket:
    def __init__(self):
        self.messages = asyncio.Queue()
        self.sent = asyncio.Queue()
        self.accepted = asyncio.Event()

    async def accept(self):
        self.accepted.set()

    async def receive(self):
        return await self.messages.get()

    async def send_json(self, value):
        await self.sent.put(value)


class WebSocketLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_disconnect_is_processed_without_waiting_for_heartbeat(self):
        socket = FakeSocket()
        with patch('app.api.routes.websocket_user_id', return_value=1):
            task = asyncio.create_task(websocket_feed(socket, 'synthetic-token'))
            await asyncio.wait_for(socket.accepted.wait(), timeout=1)
            self.assertEqual(hub.active_count, 1)
            await socket.messages.put({'type': 'websocket.disconnect', 'code': 1000})
            await asyncio.wait_for(task, timeout=1)
        self.assertEqual(hub.active_count, 0)

    async def test_heartbeat_and_cancellation_cleanup(self):
        socket = FakeSocket()
        with patch('app.api.routes.websocket_user_id', return_value=1), patch('app.api.routes.HEARTBEAT_SECONDS', .02):
            task = asyncio.create_task(websocket_feed(socket, 'synthetic-token'))
            try:
                heartbeat = await asyncio.wait_for(socket.sent.get(), timeout=1)
                self.assertEqual(heartbeat['type'], 'heartbeat')
                self.assertIn('at', heartbeat)
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
        self.assertEqual(hub.active_count, 0)

    async def test_publish_tolerates_disconnect_during_delivery(self):
        local_hub = RealtimeHub()
        first, second = FakeSocket(), FakeSocket()
        await local_hub.connect(first, 1)
        await local_hub.connect(second, 1)

        async def disconnect_other(value):
            local_hub.disconnect(second)
            await first.sent.put(value)

        first.send_json = disconnect_other
        await local_hub.publish(1, {'type': 'security_alert'})
        self.assertEqual((await first.sent.get())['type'], 'security_alert')
        self.assertEqual(local_hub.active_count, 1)


if __name__ == '__main__':
    unittest.main()
