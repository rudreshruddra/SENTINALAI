import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Laptop, Radio, Send, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type NetworkDevice = {
  device_id: number
  name: string
  platform: string
  status: string
  battery: number
  trust_status: 'trusted' | 'review' | 'revoked'
  device_fingerprint: string
  last_sync_at: string
  notes: string
}

export function GuardianNetwork() {
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [severity, setSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('high')
  const [notice, setNotice] = useState('')

  const net = useQuery({
    queryKey: ['v4-network'],
    queryFn: async () => (await api.get<{ active_live_sessions: number; devices: NetworkDevice[] }>('/v4/network/devices')).data,
  })

  const trustMut = useMutation({
    mutationFn: async (vars: { id: number; trust_status: 'trusted' | 'review' | 'revoked' }) =>
      (await api.post(`/v4/network/devices/${vars.id}/trust`, { trust_status: vars.trust_status, notes: `Updated to ${vars.trust_status}` })).data,
    onSuccess: () => {
      setNotice('Device trust status updated and synchronized across active sessions.')
      qc.invalidateQueries({ queryKey: ['v4-network'] })
    },
  })

  const broadcastMut = useMutation({
    mutationFn: async () => (await api.post('/v4/network/broadcast', { title, message, severity })).data,
    onSuccess: () => {
      setTitle('')
      setMessage('')
      setNotice('Cross-device security alert broadcast to all connected Guardian sessions.')
    },
  })

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 4</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
          <Radio className="h-6 w-6 text-amber-400" /> SentinelAI Guardian Network
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Multi-device trust coordination, fingerprint verification, device revocation, and real-time cross-device WebSocket alerts.
        </p>
      </div>

      {notice && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{notice}</div>}

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
        <h2 className="text-sm font-semibold text-white">Broadcast Cross-Device Security Alert</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-4">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Alert title (e.g. Suspicious device movement)"
            className="rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <input
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Details for all trusted devices..."
            className="rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white md:col-span-2"
          />
          <div className="flex gap-2">
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as any)}
              className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-2 text-sm text-white"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
            <button
              onClick={() => broadcastMut.mutate()}
              disabled={!title.trim() || !message.trim() || broadcastMut.isPending}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-black hover:bg-amber-400 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Send
            </button>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          Active live WebSocket sessions: <strong className="text-amber-300">{net.data?.active_live_sessions ?? 0}</strong>. One device never silently controls another OS without owner authentication.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {(net.data?.devices || []).map((d) => (
          <div key={d.device_id} className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-amber-500/15 p-2.5 text-amber-300">
                  {(d.platform || '').toLowerCase().includes('android') ? <Smartphone className="h-5 w-5" /> : <Laptop className="h-5 w-5" />}
                </div>
                <div>
                  <h3 className="font-semibold text-white">{d.name}</h3>
                  <p className="text-xs text-slate-400">{d.platform} · Fingerprint <code className="text-slate-300">{d.device_fingerprint}</code></p>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                  d.trust_status === 'trusted'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : d.trust_status === 'revoked'
                    ? 'bg-red-500/20 text-red-300'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {d.trust_status}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => trustMut.mutate({ id: d.device_id, trust_status: 'trusted' })}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Trust
              </button>
              <button
                onClick={() => trustMut.mutate({ id: d.device_id, trust_status: 'review' })}
                className="rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                Flag Review
              </button>
              <button
                onClick={() => trustMut.mutate({ id: d.device_id, trust_status: 'revoked' })}
                className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/25"
              >
                <ShieldOff className="h-3.5 w-3.5" /> Revoke
              </button>
            </div>
          </div>
        ))}
        {!net.data?.devices?.length && (
          <div className="rounded-xl border border-white/10 bg-[#140e0a] p-6 text-sm text-slate-400 md:col-span-2">
            No registered devices yet. Connect a device from Overview or Live Protection to manage it in Guardian Network.
          </div>
        )}
      </div>
    </div>
  )
}
