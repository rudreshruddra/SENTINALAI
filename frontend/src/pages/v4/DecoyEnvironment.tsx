import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EyeOff, KeyRound, Lock, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'

type DecoyConfig = {
  enabled: boolean
  has_decoy_pin: boolean
  workspace_title: string
  decoy_notes: string[]
  notify_owner_on_access: boolean
  events: { id: number; device_label: string; ip_address: string; owner_notified: boolean; created_at: string }[]
}

export function DecoyEnvironment() {
  const qc = useQueryClient()
  const [enabled, setEnabled] = useState(false)
  const [title, setTitle] = useState('Personal Notes & Tasks')
  const [notesText, setNotesText] = useState('')
  const [decoyPin, setDecoyPin] = useState('')
  const [testPin, setTestPin] = useState('')
  const [decoyWorkspace, setDecoyWorkspace] = useState<{ workspace_title: string; notes: string[]; isolation_notice: string } | null>(null)
  const [notice, setNotice] = useState('')

  const cfg = useQuery({
    queryKey: ['v4-decoy'],
    queryFn: async () => (await api.get<DecoyConfig>('/v4/decoy/config')).data,
  })

  useEffect(() => {
    if (cfg.data) {
      setEnabled(cfg.data.enabled)
      setTitle(cfg.data.workspace_title)
      setNotesText((cfg.data.decoy_notes || []).join('\n'))
    }
  }, [cfg.data])

  const saveMut = useMutation({
    mutationFn: async () =>
      (await api.put('/v4/decoy/config', {
        enabled,
        workspace_title: title,
        decoy_notes: notesText.split('\n').map((s) => s.trim()).filter(Boolean),
        decoy_pin: decoyPin.trim() || undefined,
        notify_owner_on_access: true,
      })).data,
    onSuccess: () => {
      setDecoyPin('')
      setNotice('Opt-in AI Decoy Environment saved. Real evidence and user records remain completely isolated.')
      qc.invalidateQueries({ queryKey: ['v4-decoy'] })
    },
  })

  const enterMut = useMutation({
    mutationFn: async () => (await api.post('/v4/decoy/enter', { pin: testPin, device_label: navigator.platform || 'Web Browser' })).data,
    onSuccess: (res) => {
      setTestPin('')
      setDecoyWorkspace(res)
      qc.invalidateQueries({ queryKey: ['v4-decoy'] })
    },
    onError: (e: any) => setNotice(e?.response?.data?.detail || 'Could not enter decoy workspace'),
  })

  if (decoyWorkspace) {
    return (
      <div className="space-y-5 rounded-xl border border-white/15 bg-[#111] p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-white">{decoyWorkspace.workspace_title}</h1>
          <button
            onClick={() => setDecoyWorkspace(null)}
            className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black"
          >
            Exit Decoy Preview (Owner Recovery)
          </button>
        </div>
        <div className="space-y-2">
          {decoyWorkspace.notes.map((n, i) => (
            <div key={i} className="rounded-lg border border-white/10 bg-black/50 p-3 text-sm text-slate-200">{n}</div>
          ))}
        </div>
        <p className="text-xs text-slate-400">{decoyWorkspace.isolation_notice}</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 9</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
          <EyeOff className="h-6 w-6 text-amber-400" /> AI Decoy Environment (Opt-In)
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Optional non-sensitive decoy workspace with independent passcode, instant owner notification, and strict isolation from real evidence.
        </p>
      </div>

      {notice && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{notice}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 space-y-4">
          <label className="flex items-center gap-2.5 text-sm font-medium text-white">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 accent-amber-500" />
            Enable Opt-In Decoy Workspace
          </label>
          <div>
            <label className="text-xs text-slate-400">Decoy Workspace Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          </div>
          <div>
            <label className="text-xs text-slate-400">Non-Sensitive Decoy Notes (one per line)</label>
            <textarea rows={4} value={notesText} onChange={(e) => setNotesText(e.target.value)} className="mt-1 w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          </div>
          <div>
            <label className="text-xs text-slate-400">Independent Decoy Passcode (4–16 chars)</label>
            <input
              type="password"
              value={decoyPin}
              onChange={(e) => setDecoyPin(e.target.value)}
              placeholder={cfg.data?.has_decoy_pin ? 'Passcode configured — enter new value to rotate' : 'Set independent decoy passcode'}
              className="mt-1 w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <button onClick={() => saveMut.mutate()} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400">
            Save Decoy Configuration
          </button>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <KeyRound className="h-4 w-4 text-amber-400" /> Launch Decoy Workspace
            </h2>
            <p className="text-xs text-slate-400">Entering the decoy passcode opens the isolated decoy notes view and logs an alert for the owner without touching real data.</p>
            <div className="flex gap-2">
              <input
                type="password"
                value={testPin}
                onChange={(e) => setTestPin(e.target.value)}
                placeholder="Enter decoy passcode"
                className="flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
              <button
                onClick={() => enterMut.mutate()}
                disabled={!testPin.trim() || enterMut.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
              >
                <Lock className="h-4 w-4" /> Enter
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldAlert className="h-4 w-4 text-amber-400" /> Decoy Access Event Log ({cfg.data?.events?.length || 0})
            </h2>
            <div className="mt-3 space-y-2">
              {(cfg.data?.events || []).map((e) => (
                <div key={e.id} className="rounded-lg border border-white/10 bg-black/40 p-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold text-white">{e.device_label || 'Device'}</span>
                    <span className="text-slate-500">{new Date(e.created_at).toLocaleString()}</span>
                  </div>
                  <div className="text-slate-400">IP: {e.ip_address || 'local'} · Owner Notified: {e.owner_notified ? 'Yes' : 'No'}</div>
                </div>
              ))}
              {!cfg.data?.events?.length && <p className="text-xs text-slate-400">No decoy access events recorded.</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
