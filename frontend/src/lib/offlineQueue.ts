import { api } from './api'

export type QueuedOfflineEvent = {
  client_event_id: string
  event_type: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  detail: string
  captured_at: string
  payload: Record<string, unknown>
}

export type OfflineSyncState = {
  online: boolean
  status: 'online' | 'offline' | 'synchronizing' | 'sync_failed'
  pendingCount: number
  lastSyncedAt: string | null
  lastError: string
}

const STORAGE_KEY = 'sentinel_v4_offline_queue'
const LAST_SYNC_KEY = 'sentinel_v4_last_sync_at'

export function readOfflineQueue(): QueuedOfflineEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function writeOfflineQueue(items: QueuedOfflineEvent[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  window.dispatchEvent(new CustomEvent('sentinel:offline-queue-changed'))
}

export function enqueueOfflineEvent(
  input: Omit<QueuedOfflineEvent, 'client_event_id' | 'captured_at' | 'payload'> & {
    payload?: Record<string, unknown>
  },
): QueuedOfflineEvent {
  const item: QueuedOfflineEvent = {
    client_event_id: `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    event_type: input.event_type,
    severity: input.severity,
    title: input.title,
    detail: input.detail,
    captured_at: new Date().toISOString(),
    payload: input.payload || {},
  }
  const queue = readOfflineQueue()
  queue.push(item)
  writeOfflineQueue(queue)
  return item
}

export function getLastSyncedAt(): string | null {
  return localStorage.getItem(LAST_SYNC_KEY)
}

export async function flushOfflineQueue(): Promise<{
  accepted: number
  duplicates: number
  remaining: number
  error?: string
}> {
  const queue = readOfflineQueue()
  if (!queue.length) {
    return { accepted: 0, duplicates: 0, remaining: 0 }
  }
  if (!navigator.onLine) {
    return { accepted: 0, duplicates: 0, remaining: queue.length, error: 'Device is offline' }
  }
  try {
    const { data } = await api.post<{
      ok: boolean
      accepted_count: number
      duplicate_count: number
      accepted_ids: string[]
      duplicate_ids: string[]
      synced_at: string
    }>('/v4/offline/sync', { events: queue })
    const done = new Set([...(data.accepted_ids || []), ...(data.duplicate_ids || [])])
    const remaining = queue.filter((e) => !done.has(e.client_event_id))
    writeOfflineQueue(remaining)
    localStorage.setItem(LAST_SYNC_KEY, data.synced_at || new Date().toISOString())
    return {
      accepted: data.accepted_count || 0,
      duplicates: data.duplicate_count || 0,
      remaining: remaining.length,
    }
  } catch (err: any) {
    return {
      accepted: 0,
      duplicates: 0,
      remaining: queue.length,
      error: err?.response?.data?.detail || err?.message || 'Sync failed',
    }
  }
}
