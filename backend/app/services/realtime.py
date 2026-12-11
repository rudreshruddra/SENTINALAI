from fastapi import WebSocket


class RealtimeHub:
    def __init__(self):
        self.connections: dict[WebSocket, tuple[int, bool]] = {}
        self.mirror_state: dict[int, dict[str, dict]] = {}
        self.usb_clients: dict[WebSocket, bool] = {}
        self.web_clients: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket, user_id: int, is_admin: bool = False, is_web: bool = True):
        await websocket.accept()
        self.connections[websocket] = (user_id, is_admin)
        if is_web:
            self.web_clients.add(websocket)
        else:
            self.usb_clients[websocket] = False

    def disconnect(self, websocket: WebSocket):
        info = self.connections.pop(websocket, None)
        self.usb_clients.pop(websocket, None)
        self.web_clients.discard(websocket)
        return info

    def has_active_usb(self, user_id: int) -> bool:
        return any(
            owner == user_id and self.usb_clients.get(ws, False)
            for ws, (owner, _) in list(self.connections.items())
        )

    async def set_usb_presence(self, websocket: WebSocket, user_id: int, active: bool):
        self.web_clients.discard(websocket)
        self.usb_clients[websocket] = bool(active)
        await self.broadcast_usb_status(user_id)
        if active:
            await self.send_mirror_snapshot(websocket, user_id)

    async def broadcast_usb_status(self, user_id: int):
        connected = self.has_active_usb(user_id)
        await self.publish(user_id, {"type": "usb_pair_status", "connected": connected})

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
        if not self.has_active_usb(user_id):
            return
        scope = payload.get("scope")
        if isinstance(scope, str) and scope:
            user_cache = self.mirror_state.setdefault(user_id, {})
            user_cache[scope] = payload
        targets = [
            ws for ws, (owner, _) in list(self.connections.items())
            if owner == user_id
            and ws is not sender
            and (ws in self.web_clients or self.usb_clients.get(ws, False))
        ]
        await self._send(targets, payload)

    async def send_mirror_snapshot(self, websocket: WebSocket, user_id: int):
        if not self.has_active_usb(user_id):
            return
        if websocket not in self.web_clients and not self.usb_clients.get(websocket, False):
            return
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
