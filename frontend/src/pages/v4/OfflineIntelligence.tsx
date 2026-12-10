import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CloudOff, CloudUpload, Plus, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { enqueueOfflineEvent, flushOfflineQueue, getLastSyncedAt, readOfflineQueue, type QueuedOfflineEvent } from '../../lib/offlineQueue'

export function OfflineIntelligence() {
  const qc = useQueryClient()
  const [online, setOnline] = useState(navigator.onLine)
  const [queue, setQueue] = useState<QueuedOfflineEvent[]>(() => readOfflineQueue())
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle')
  const [syncMessage, setSyncMessage] = useState('')
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [lastSync, setLastSync] = useState<string | null>(() => getLastSyncedAt())

  const serverStatus = useQuery({
    queryKey: ['v4-offline-status'],
    queryFn: async () => (await api.get<{ total_synced: number; last_synced_at: string | null; recent_events: any[] }>('/v4/offline/status')).data,
  })

  const refreshLocal = () => {
    setQueue(readOfflineQueue())
    setLastSync(getLastSyncedAt())
  }

  const doSync = async () => {
    setSyncState('syncing')
    const res = await flushOfflineQueue()
    refreshLocal()
    if (res.error) {
      setSyncState('error')
      setSyncMessage(res.error)
    } else {
      setSyncState('idle')
      setSyncMessage(`Synchronized ${res.accepted} new event(s), ${res.duplicates} duplicate(s) safely ignored.`)
      qc.invalidateQueries({ queryKey: ['v4-offline-status'] })
    }
  }

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      void doSync()
    }
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('sentinel:offline-queue-changed', refreshLocal)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('sentinel:offline-queue-changed', refreshLocal)
    }
  }, [])

  const addLocalEvent = () => {
    if (!title.trim()) return
    enqueueOfflineEvent({
      event_type: 'local_security_note',
      severity: 'medium',
      title: title.trim(),
      detail: detail.trim() || 'Captured in offline-first queue with preserved UTC timestamp.',
    })
    setTitle('')
    setDetail('')
    refreshLocal()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 5</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <CloudOff className="h-6 w-6 text-amber-400" /> Offline Survival Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Locally queues authorized security events with preserved timestamps and SHA-256 deduplicated synchronization on reconnect.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
              syncState === 'syncing'
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : syncState === 'error'
                ? 'border-red-500/40 bg-red-500/15 text-red-300'
                : online
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-red-500/40 bg-red-500/15 text-red-300'
            }`}
          >
            {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {syncState === 'syncing' ? 'Synchronizing' : syncState === 'error' ? 'Synchronization Failed' : online ? 'Online' : 'Offline'}
          </span>
          <button
            onClick={() => void doSync()}
            disabled={syncState === 'syncing' || !queue.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-50"
          >
            <CloudUpload className="h-4 w-4" /> Sync Now ({queue.length})
          </button>
        </div>
      </div>

      {syncMessage && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{syncMessage}</div>}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Pending Local Queue</div>
          <div className="mt-1 text-3xl font-bold text-white">{queue.length}</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Verified Synced Events</div>
          <div className="mt-1 text-3xl font-bold text-emerald-300">{serverStatus.data?.total_synced ?? 0}</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Last Successful Sync</div>
          <div className="mt-1 text-sm font-semibold text-white">
            {lastSync || serverStatus.data?.last_synced_at
              ? new Date(lastSync || serverStatus.data!.last_synced_at!).toLocaleString()
              : 'Not yet synced'}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
        <h2 className="text-sm font-semibold text-white">Queue Local Security Event (Works Offline)</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Event title (e.g. Offline physical tamper check)"
            className="min-w-[200px] flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <input
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            placeholder="Optional details..."
            className="min-w-[200px] flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <button
            onClick={addLocalEvent}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25"
          >
            <Plus className="h-4 w-4" /> Queue Locally
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <h2 className="text-sm font-semibold text-white">Pending Local Queue ({queue.length})</h2>
          <div className="mt-3 space-y-2">
            {queue.map((e) => (
              <div key={e.client_event_id} className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-white">{e.title}</span>
                  <span className="font-mono text-amber-300">{e.client_event_id}</span>
                </div>
                <p className="mt-1 text-slate-400">{e.detail}</p>
                <div className="mt-1 text-[11px] text-slate-500">Captured: {new Date(e.captured_at).toLocaleString()}</div>
              </div>
            ))}
            {!queue.length && <p className="text-xs text-slate-400">No pending offline events.</p>}
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <h2 className="flex items-center justify-between text-sm font-semibold text-white">
            <span>Synced Server Ledger</span>
            <RefreshCw className="h-3.5 w-3.5 text-slate-400" />
          </h2>
          <div className="mt-3 space-y-2">
            {(serverStatus.data?.recent_events || []).map((e) => (
              <div key={e.id} className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-white">{e.payload?.title || e.event_type}</span>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">{e.sync_status}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-400">SHA-256: {String(e.payload_sha256 || '').slice(0, 24)}...</div>
                <div className="mt-0.5 text-[11px] text-slate-500">Synced: {new Date(e.synced_at).toLocaleString()}</div>
              </div>
            ))}
            {!serverStatus.data?.recent_events?.length && <p className="text-xs text-slate-400">No synced offline events yet.</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
