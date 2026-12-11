import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  Camera,
  Eye,
  KeyRound,
  Mail,
  Search,
  Shield,
  ShieldAlert,
  Smartphone,
  UserCheck,
  UserX,
  Users,
  Video,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, apiError, fetchEvidenceBlobUrl } from '../lib/api'
import { formatLocalDateTime } from '../lib/time'

type Overview = {
  users: number
  active_users: number
  admins: number
  unverified: number
  devices: number
  events_24h: number
  critical_7d: number
  incidents: number
  unreviewed_incidents: number
  live_sessions: number
  email_delivery: 'smtp' | 'outbox'
  verification_required: boolean
  incident_trend: { day: string; incidents: number }[]
  recent_events: { id: number; title: string; severity: string; description: string; occurred_at: string; user_email: string }[]
}

type AdminUser = {
  id: number
  email: string
  full_name: string
  is_admin: boolean
  is_active: boolean
  email_verified: boolean
  created_at: string
  last_login_at: string | null
  devices: number
  incidents: number
  move_range_meters: number
  lock_on_move: boolean
}

type AdminIncident = {
  id: number
  kind: string
  attempts: number
  has_evidence: boolean
  content_type: string
  device_label: string
  latitude: string
  longitude: string
  alarm_triggered: boolean
  reviewed: boolean
  created_at: string
  user_email: string
  user_name: string
}

export function Admin() {
  const client = useQueryClient()
  const [tab, setTab] = useState<'overview' | 'users' | 'incidents' | 'events'>('overview')
  const [search, setSearch] = useState('')
  const [severity, setSeverity] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<{ item: AdminIncident; url: string } | null>(null)

  const overview = useQuery({
    queryKey: ['admin-overview'],
    queryFn: async () => (await api.get<Overview>('/admin/overview')).data,
    refetchInterval: 15000,
  })
  const users = useQuery({
    queryKey: ['admin-users', search],
    queryFn: async () => (await api.get<AdminUser[]>('/admin/users', { params: { q: search } })).data,
    enabled: tab === 'users',
  })
  const incidents = useQuery({
    queryKey: ['admin-incidents'],
    queryFn: async () => (await api.get<AdminIncident[]>('/admin/incidents')).data,
    enabled: tab === 'incidents',
  })
  const events = useQuery({
    queryKey: ['admin-events', severity],
    queryFn: async () => (await api.get<Overview['recent_events']>('/admin/events', { params: { severity } })).data,
    enabled: tab === 'events',
  })

  const updateUser = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: { is_active?: boolean; is_admin?: boolean } }) =>
      api.patch(`/admin/users/${id}`, payload),
    onSuccess: () => {
      setNotice('User account updated.')
      void client.invalidateQueries({ queryKey: ['admin-users'] })
      void client.invalidateQueries({ queryKey: ['admin-overview'] })
    },
    onError: (err) => setNotice(apiError(err, 'Could not update user.')),
  })

  const sendReset = useMutation({
    mutationFn: (id: number) => api.post(`/admin/users/${id}/send-reset`),
    onSuccess: () => setNotice('Password reset code emailed to the user.'),
    onError: (err) => setNotice(apiError(err, 'Could not send reset code.')),
  })

  const [rangeEdits, setRangeEdits] = useState<Record<number, number>>({})
  const updateRange = useMutation({
    mutationFn: ({ id, meters, lock }: { id: number; meters: number; lock: boolean }) =>
      api.patch(`/admin/users/${id}/guard-range`, { move_range_meters: meters, lock_on_move: lock }),
    onSuccess: (_, vars) => {
      setNotice(`Movement lock range updated to ${vars.meters}m.`)
      void client.invalidateQueries({ queryKey: ['admin-users'] })
    },
    onError: (err) => setNotice(apiError(err, 'Could not update movement range.')),
  })

  const openEvidence = async (item: AdminIncident) => {
    try {
      const url = await fetchEvidenceBlobUrl(item.id)
      if (preview?.url) URL.revokeObjectURL(preview.url)
      setPreview({ item, url })
    } catch (err) {
      setNotice(apiError(err, 'Could not load evidence.'))
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-lime">ADMINISTRATOR CONSOLE</p>
          <h1 className="mt-1 text-3xl font-semibold">Platform Security &amp; Users</h1>
          <p className="mt-2 text-sm text-slate-400">
            Separate administrator control plane. High-severity intruder captures and alarms are automatically emailed to all active administrators.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['overview', 'users', 'incidents', 'events'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3.5 py-2 text-xs font-semibold capitalize ${
                tab === t ? 'bg-lime text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </header>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-cyan/40 bg-cyan/10 px-4 py-2.5 text-sm text-cyan">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}><X size={16} /></button>
        </div>
      )}

      {tab === 'overview' && overview.data && (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={<Users size={18} />} label="Users" value={`${overview.data.active_users}/${overview.data.users}`} sub={`${overview.data.admins} admin(s)`} />
            <Stat icon={<Smartphone size={18} />} label="Registered Devices" value={String(overview.data.devices)} sub={`${overview.data.live_sessions} live stream(s)`} />
            <Stat icon={<ShieldAlert size={18} />} label="Intruder Incidents" value={String(overview.data.incidents)} sub={`${overview.data.unreviewed_incidents} unreviewed`} />
            <Stat icon={<Mail size={18} />} label="Alert Email Channel" value={overview.data.email_delivery.toUpperCase()} sub={`${overview.data.events_24h} events (24h)`} />
          </section>

          <section className="glass rounded-xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-400">14-DAY INTRUSION TREND</p>
                <h2 className="mt-1 font-semibold">Captured unauthorised access incidents</h2>
              </div>
              <Activity className="text-lime" size={18} />
            </div>
            <div className="mt-4 h-52">
              <ResponsiveContainer>
                <AreaChart data={overview.data.incident_trend}>
                  <defs>
                    <linearGradient id="adminInc" x1="0" y1="0" x2="0" y2="1">
                      <stop stopColor="#ffc400" stopOpacity=".55" />
                      <stop offset="1" stopColor="#ffc400" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="day" tick={{ fill: '#a79a92', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#a79a92', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: '#180903', border: '1px solid #ffc400', borderRadius: 8 }} />
                  <Area type="monotone" dataKey="incidents" stroke="#ffc400" fill="url(#adminInc)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="glass rounded-xl p-5">
            <h2 className="font-semibold">Latest Security Events Across All Accounts</h2>
            <div className="mt-4 space-y-2.5">
              {overview.data.recent_events.length ? (
                overview.data.recent_events.map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-white/[.04] p-3.5 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-white">{ev.title}</span>
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase text-lime">{ev.severity}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">{ev.description}</p>
                    </div>
                    <div className="text-right text-xs text-slate-500">
                      <p className="text-cyan">{ev.user_email}</p>
                      <time>{formatLocalDateTime(ev.occurred_at)}</time>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">No security events recorded yet.</p>
              )}
            </div>
          </section>
        </>
      )}

      {tab === 'users' && (
        <section className="glass rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Registered Accounts</h2>
            <div className="relative w-full max-w-xs">
              <input placeholder="Search email or name..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {users.data?.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white/[.04] p-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{u.full_name}</p>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${u.is_admin ? 'bg-lime/20 text-lime' : 'bg-cyan/15 text-cyan'}`}>
                      {u.is_admin ? 'ADMIN' : 'USER'}
                    </span>
                    {!u.is_active && <span className="rounded-full bg-coral/20 px-2 py-0.5 text-[10px] font-semibold text-coral">SUSPENDED</span>}
                    {u.email_verified && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-slate-300">VERIFIED</span>}
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {u.email} · {u.devices} device(s) · {u.incidents} intruder incident(s) · Range limit: <strong className="text-lime">{u.move_range_meters}m</strong>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-400">Allowed range (m):</span>
                    <input
                      type="number"
                      min={25}
                      max={50000}
                      className="w-24 py-1 text-xs"
                      value={rangeEdits[u.id] ?? u.move_range_meters}
                      onChange={(e) => setRangeEdits((prev) => ({ ...prev, [u.id]: Number(e.target.value) }))}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateRange.mutate({
                          id: u.id,
                          meters: rangeEdits[u.id] ?? u.move_range_meters,
                          lock: true,
                        })
                      }
                      className="rounded border border-lime/40 px-2.5 py-1 text-[11px] font-semibold text-lime hover:bg-lime/10"
                    >
                      Save range
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => sendReset.mutate(u.id)}
                    className="flex items-center gap-1 rounded-md border border-cyan/40 px-2.5 py-1.5 text-xs text-cyan hover:bg-cyan/10"
                  >
                    <KeyRound size={13} /> Reset password
                  </button>
                  <button
                    type="button"
                    onClick={() => updateUser.mutate({ id: u.id, payload: { is_admin: !u.is_admin } })}
                    className="flex items-center gap-1 rounded-md border border-lime/40 px-2.5 py-1.5 text-xs text-lime hover:bg-lime/10"
                  >
                    <Shield size={13} /> {u.is_admin ? 'Remove admin' : 'Make admin'}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateUser.mutate({ id: u.id, payload: { is_active: !u.is_active } })}
                    className={`flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs ${
                      u.is_active ? 'border-coral/40 text-coral hover:bg-coral/10' : 'border-lime/40 text-lime hover:bg-lime/10'
                    }`}
                  >
                    {u.is_active ? <><UserX size={13} /> Suspend</> : <><UserCheck size={13} /> Reactivate</>}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'incidents' && (
        <section className="glass rounded-xl p-5">
          <h2 className="font-semibold">All Captured Intruder Incidents</h2>
          <div className="mt-4 space-y-3">
            {incidents.data?.length ? (
              incidents.data.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white/[.04] p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 place-items-center rounded-lg bg-coral/15 text-coral">
                      {item.kind === 'video' ? <Video size={18} /> : <Camera size={18} />}
                    </span>
                    <div>
                      <p className="font-semibold">
                        {item.kind === 'video' ? 'Intruder Video' : 'Intruder Photo'} · {item.attempts} failed attempts
                      </p>
                      <p className="text-xs text-slate-400">
                        Owner: <span className="text-cyan">{item.user_name} ({item.user_email})</span> · {item.device_label} · {formatLocalDateTime(item.created_at)}
                      </p>
                    </div>
                  </div>
                  {item.has_evidence && (
                    <button
                      type="button"
                      onClick={() => void openEvidence(item)}
                      className="flex items-center gap-1.5 rounded-md bg-lime px-3 py-1.5 text-xs font-semibold text-ink"
                    >
                      <Eye size={14} /> Inspect {item.kind}
                    </button>
                  )}
                </div>
              ))
            ) : (
              <p className="text-sm text-slate-500">No intruder incidents captured yet.</p>
            )}
          </div>
        </section>
      )}

      {tab === 'events' && (
        <section className="glass rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Global Security Event Log</h2>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="rounded-md border border-white/15 bg-ink px-3 py-1.5 text-xs"
            >
              <option value="">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="mt-4 space-y-2.5">
            {events.data?.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-white/[.04] p-3.5 text-sm">
                <div>
                  <span className="font-medium text-white">{ev.title}</span>{' '}
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase text-lime">{ev.severity}</span>
                  <p className="mt-1 text-xs text-slate-400">{ev.description}</p>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <p className="text-cyan">{ev.user_email}</p>
                  <time>{formatLocalDateTime(ev.occurred_at)}</time>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-5">
          <div className="glass w-full max-w-xl rounded-xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">
                Evidence — {preview.item.user_email} ({preview.item.attempts} attempts)
              </h3>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(preview.url)
                  setPreview(null)
                }}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="mt-4 overflow-hidden rounded-lg bg-black">
              {preview.item.kind === 'video' ? (
                <video src={preview.url} controls autoPlay className="max-h-[420px] w-full" />
              ) : (
                <img src={preview.url} alt="Intruder evidence" className="max-h-[420px] w-full object-contain" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub: string }) {
  return (
    <article className="glass rounded-xl p-5">
      <span className="text-lime">{icon}</span>
      <p className="mt-3 text-xs font-semibold text-slate-400">{label.toUpperCase()}</p>
      <p className="mt-1 text-2xl font-semibold text-white">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{sub}</p>
    </article>
  )
}
