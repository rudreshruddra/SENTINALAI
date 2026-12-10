import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Compass, MapPin, Navigation, Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type Journey = {
  id: number
  title: string
  destination: string
  expected_arrival_at: string
  status: string
  share_location: boolean
  last_latitude: string
  last_longitude: string
  escalation_minutes: number
  started_at: string
  checkins: { id: number; status: string; note: string; created_at: string }[]
}

export function SafetyJourney() {
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [destination, setDestination] = useState('')
  const [etaMinutes, setEtaMinutes] = useState(30)
  const [shareLocation, setShareLocation] = useState(false)
  const [notice, setNotice] = useState('')

  const journeys = useQuery({
    queryKey: ['v4-journeys'],
    queryFn: async () => (await api.get<Journey[]>('/v4/journeys')).data,
  })

  const createMut = useMutation({
    mutationFn: async () => {
      let latitude = ''
      let longitude = ''
      if (shareLocation && navigator.geolocation) {
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              latitude = pos.coords.latitude.toFixed(6)
              longitude = pos.coords.longitude.toFixed(6)
              resolve()
            },
            () => resolve(),
            { timeout: 3000 },
          )
        })
      }
      return (
        await api.post('/v4/journeys', {
          title: title.trim() || 'Safe Commute',
          destination: destination.trim() || 'Home',
          eta_minutes: etaMinutes,
          share_location: shareLocation,
          latitude,
          longitude,
        })
      ).data
    },
    onSuccess: () => {
      setTitle('')
      setDestination('')
      setNotice('Safety Journey started. Explicit location sharing can be revoked at any moment.')
      qc.invalidateQueries({ queryKey: ['v4-journeys'] })
      qc.invalidateQueries({ queryKey: ['v4-overview'] })
    },
  })

  const checkinMut = useMutation({
    mutationFn: async (vars: { id: number; status: 'safe' | 'delayed' | 'sos'; note: string }) =>
      (await api.post(`/v4/journeys/${vars.id}/checkin`, { status: vars.status, note: vars.note })).data,
    onSuccess: () => {
      setNotice('Journey check-in recorded.')
      qc.invalidateQueries({ queryKey: ['v4-journeys'] })
    },
  })

  const completeMut = useMutation({
    mutationFn: async (id: number) => (await api.post(`/v4/journeys/${id}/complete`)).data,
    onSuccess: () => {
      setNotice('Journey marked safely completed; location sharing automatically stopped.')
      qc.invalidateQueries({ queryKey: ['v4-journeys'] })
    },
  })

  const toggleLocMut = useMutation({
    mutationFn: async (vars: { id: number; share: boolean }) =>
      (await api.post(`/v4/journeys/${vars.id}/toggle-location?share=${vars.share}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['v4-journeys'] }),
  })

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 10</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
          <Compass className="h-6 w-6 text-amber-400" /> Safety Journey Intelligence
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Personal safety journeys with ETA check-ins, explicit revocable location sharing, and emergency contact escalation.
        </p>
      </div>

      {notice && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{notice}</div>}

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Start New Safety Journey</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Journey title (e.g. Late Evening Walk)" className="rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" />
          <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Destination address / landmark" className="rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white md:col-span-2" />
          <input type="number" min={5} max={1440} value={etaMinutes} onChange={(e) => setEtaMinutes(Number(e.target.value) || 30)} className="rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white" title="ETA in minutes" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} className="h-4 w-4 accent-amber-500" />
            Explicitly share GPS location during this journey (revocable anytime)
          </label>
          <button
            onClick={() => createMut.mutate()}
            disabled={createMut.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" /> Start Journey
          </button>
        </div>
      </div>

      <div className="space-y-3">
        {(journeys.data || []).map((j) => (
          <div key={j.id} className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Navigation className="h-4 w-4 text-amber-400" />
                  <h3 className="font-semibold text-white">{j.title}</h3>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${j.status === 'completed' ? 'bg-emerald-500/20 text-emerald-300' : j.status === 'escalated' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'}`}>
                    {j.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Destination: <strong className="text-slate-200">{j.destination}</strong> · ETA: {new Date(j.expected_arrival_at).toLocaleString()}
                </p>
                {j.share_location && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-emerald-300">
                    <MapPin className="h-3.5 w-3.5" /> Location sharing ON {j.last_latitude ? `(${j.last_latitude}, ${j.last_longitude})` : ''}
                  </p>
                )}
              </div>
              {j.status !== 'completed' && (
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => checkinMut.mutate({ id: j.id, status: 'safe', note: 'Checked in safe' })} className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> I'm Safe
                  </button>
                  <button onClick={() => toggleLocMut.mutate({ id: j.id, share: !j.share_location })} className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200">
                    {j.share_location ? 'Revoke GPS' : 'Share GPS'}
                  </button>
                  <button onClick={() => checkinMut.mutate({ id: j.id, status: 'sos', note: 'SOS escalation triggered' })} className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-300">
                    <AlertTriangle className="h-3.5 w-3.5" /> SOS
                  </button>
                  <button onClick={() => completeMut.mutate(j.id)} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black">
                    Arrived
                  </button>
                </div>
              )}
            </div>
            {j.checkins.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
                {j.checkins.slice(0, 4).map((c) => (
                  <span key={c.id} className="rounded bg-black/40 px-2 py-1">
                    [{c.status.toUpperCase()}] {c.note} · {new Date(c.created_at).toLocaleTimeString()}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {!journeys.data?.length && (
          <div className="rounded-xl border border-white/10 bg-[#140e0a] p-6 text-sm text-slate-400">
            No safety journeys recorded yet. Start one above before traveling.
          </div>
        )}
      </div>
    </div>
  )
}
