export type LiveMirrorFrame<T = unknown> = {
  type: 'ui_mirror'
  scope: string
  client_id: string
  ts: number
  payload: T
}

type Listener = (payload: unknown, frame: LiveMirrorFrame) => void
type StatusListener = (enabled: boolean) => void

const CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Math.random().toString(36).slice(2)}-${Date.now()}`

const listeners = new Map<string, Set<Listener>>()
const statusListeners = new Set<StatusListener>()
const latestByScope = new Map<string, unknown>()
let activeSocket: WebSocket | null = null
let usbMirrorActive = false

export function setLiveMirrorSocket(ws: WebSocket | null) {
  activeSocket = ws
}

export function isUsbMirrorActive(): boolean {
  return usbMirrorActive
}

export function setUsbMirrorActive(active: boolean) {
  if (usbMirrorActive === active) return
  usbMirrorActive = active
  if (!active) {
    latestByScope.clear()
  }
  for (const fn of statusListeners) {
    try {
      fn(active)
    } catch {
      // ignore
    }
  }
}

export function subscribeUsbMirrorStatus(fn: StatusListener): () => void {
  statusListeners.add(fn)
  fn(usbMirrorActive)
  return () => {
    statusListeners.delete(fn)
  }
}

export function handleIncomingLiveMirror(raw: unknown) {
  if (!usbMirrorActive) return
  if (!raw || typeof raw !== 'object') return
  const frame = raw as Partial<LiveMirrorFrame>
  if (frame.type !== 'ui_mirror' || typeof frame.scope !== 'string') return
  if (frame.client_id === CLIENT_ID) return
  latestByScope.set(frame.scope, frame.payload)
  const set = listeners.get(frame.scope)
  if (!set) return
  for (const fn of set) {
    try {
      fn(frame.payload, frame as LiveMirrorFrame)
    } catch {
      // ignore listener error
    }
  }
}

export function sendLiveMirror<T>(scope: string, payload: T) {
  if (!usbMirrorActive) return
  latestByScope.set(scope, payload)
  if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) return
  try {
    const frame: LiveMirrorFrame<T> = {
      type: 'ui_mirror',
      scope,
      client_id: CLIENT_ID,
      ts: Date.now(),
      payload,
    }
    activeSocket.send(JSON.stringify(frame))
  } catch {
    // ignore transient send error
  }
}

export function getLatestLiveMirror<T>(scope: string): T | undefined {
  if (!usbMirrorActive) return undefined
  return latestByScope.get(scope) as T | undefined
}

export function subscribeLiveMirror<T>(scope: string, listener: (payload: T) => void): () => void {
  let set = listeners.get(scope)
  if (!set) {
    set = new Set()
    listeners.set(scope, set)
  }
  const wrapped: Listener = (payload) => listener(payload as T)
  set.add(wrapped)
  return () => {
    set?.delete(wrapped)
    if (set && set.size === 0) listeners.delete(scope)
  }
}
