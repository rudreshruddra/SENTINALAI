from fastapi import WebSocket


class RealtimeHub:
    def __init__(self):
        self.connections: dict[WebSocket, tuple[int, bool]] = {}
        self.mirror_state: dict[int, dict[str, dict]] = {}

    async def connect(self, websocket: WebSocket, user_id: int, is_admin: bool = False):
        await websocket.accept()
        self.connections[websocket] = (user_id, is_admin)

    def disconnect(self, websocket: WebSocket):
        self.connections.pop(websocket, None)

    @property
    def active_count(self) -> int:
        return len(self.connections)

    async def _send(self, targets: list[WebSocket], payload: dict):
        stale: list[WebSocket] = []
        for connection in targets:
            try: await connection.send_json(payload)
            except Exception: stale.append(connection)
        for connection in stale: self.disconnect(connection)

    async def publish(self, user_id: int, payload: dict):
        await self._send([ws for ws, (owner, _) in list(self.connections.items()) if owner == user_id], payload)

    async def publish_except(self, user_id: int, sender: WebSocket, payload: dict):
        scope = payload.get("scope")
        if isinstance(scope, str) and scope:
            user_cache = self.mirror_state.setdefault(user_id, {})
            user_cache[scope] = payload
        await self._send(
            [ws for ws, (owner, _) in list(self.connections.items()) if owner == user_id and ws is not sender],
            payload,
        )

    async def send_mirror_snapshot(self, websocket: WebSocket, user_id: int):
        cached = self.mirror_state.get(user_id)
        if not cached:
            return
        for payload in list(cached.values()):
            try:
                await websocket.send_json(payload)
            except Exception:
                break

    async def publish_admins(self, payload: dict):
        await self._send([ws for ws, (_, admin) in list(self.connections.items()) if admin], payload)


hub = RealtimeHub()
