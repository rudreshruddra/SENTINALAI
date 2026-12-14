import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BellRing,
  CheckCheck,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  HeartPulse,
  MapPin,
  Radio,
  ShieldAlert,
  UserCheck,
  Wifi,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EMPTY_ISSUE_FILTER, IssueSearchBar, matchesIssueFilter, type IssueFilterState } from '../components/IssueSearchBar'
import { useRealtime } from '../hooks/useRealtime'
import { api } from '../lib/api'
import { getLatestLiveMirror, sendLiveMirror, subscribeLiveMirror } from '../lib/liveMirror'
import { formatLocalDateTime } from '../lib/time'

type Alert = { id: number; title: string; description: string; severity: string; occurred_at: string; acknowledged: boolean }

type PhaseKey = 'access_face' | 'intruder' | 'location' | 'safety' | 'device'

const PHASES: {
  key: PhaseKey
  label: string
  subtitle: string
  route: string
  routeLabel: string
  icon: typeof ShieldAlert
}[] = [
  {
    key: 'intruder',
    label: 'Intruder & PIN Alerts',
    subtitle: 'Wrong PIN attempts, intruder photo/video captures, siren alarms, and duress traps.',
    route: '/app/evidence',
    routeLabel: 'Open Evidence & Map',
    icon: ShieldAlert,
  },
  {
    key: 'access_face',
    label: 'Access Grant & Face Security',
    subtitle: 'Duplicate/Admin face rejections, face mismatches, access grants, revocations, and Guard state.',
    route: '/app/guard',
    routeLabel: 'Open Device Guard',
    icon: UserCheck,
  },
  {
    key: 'location',
    label: 'Location & Boundary Alerts',
    subtitle: 'Movement outside allowed range, safe anchor locks, and geofence boundary exits.',
    route: '/app/evidence',
    routeLabel: 'View Live Map',
    icon: MapPin,
  },
  {
    key: 'safety',
    label: 'Safety & Security Checks',
    subtitle: 'Manual safety check-ins and live workspace security verification checks.',
    route: '/app/safety',
    routeLabel: 'Open Safety Center',
    icon: HeartPulse,
  },
  {
    key: 'device',
    label: 'Live Device & App Activity',
    subtitle: 'Apps opened across your phone, screen unlocks, connected browser presence, and account events.',
    route: '/app/live',
    routeLabel: 'Open Live Protection',
    icon: Wifi,
  },
]

function classifyPhase(alert: Alert): PhaseKey {
  const text = `${alert.title} ${alert.description}`.toLowerCase()
  if (
    text.includes('non-owner face') ||
    text.includes('screen recording') ||
    text.includes('unknown user') ||
    text.includes('intruder') ||
    text.includes('unauthorised unlock') ||
    text.includes('wrong pin') ||
    text.includes('duress') ||
    text.includes('alarm')
  ) {
    return 'intruder'
  }
  if (
    text.includes('face') ||
    text.includes('access grant') ||
    text.includes('device access') ||
    text.includes('map access') ||
    text.includes('authorised person') ||
    text.includes('device guard')
  ) {
    return 'access_face'
  }
  if (
    text.includes('boundary') ||
    text.includes('location') ||
    text.includes('moved outside') ||
    text.includes('geofence') ||
    text.includes('anchor')
  ) {
    return 'location'
  }
  if (text.includes('safety check') || text.includes('security check')) {
    return 'safety'
  }
  return 'device'
}

function extractMapCoords(text: string): { lat: number; lon: number; url: string } | null {
  const mapMatch = text.match(/https?:\/\/maps\.google\.com\/\?q=([-\d.]+),([-\d.]+)/i)
  if (mapMatch) {
    const lat = Number(mapMatch[1])
    const lon = Number(mapMatch[2])
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon, url: `https://maps.google.com/?q=${lat},${lon}` }
    }
  }
  const gpsMatch = text.match(/GPS:\s*([-\d.]+),\s*([-\d.]+)/i)
  if (gpsMatch) {
    const lat = Number(gpsMatch[1])
    const lon = Number(gpsMatch[2])
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon, url: `https://maps.google.com/?q=${lat},${lon}` }
    }
  }
  return null
}

type ThreatsMirror = {
  statusFilter: 'all' | 'unreviewed' | 'urgent'
  phaseFilter: 'all' | PhaseKey
  searchFilter: IssueFilterState
}

export function Threats() {
  const client = useQueryClient()
  const initialMirror = getLatestLiveMirror<ThreatsMirror>('threats_filter')
  const [statusFilter, setStatusFilter] = useState<'all' | 'unreviewed' | 'urgent'>(initialMirror?.statusFilter ?? 'all')
  const [phaseFilter, setPhaseFilter] = useState<'all' | PhaseKey>(initialMirror?.phaseFilter ?? 'all')
  const [searchFilter, setSearchFilter] = useState<IssueFilterState>(initialMirror?.searchFilter ?? EMPTY_ISSUE_FILTER)
  const [expandedMapIds, setExpandedMapIds] = useState<Record<number, boolean>>({})

  useEffect(() => {
    return subscribeLiveMirror<ThreatsMirror>('threats_filter', (data) => {
      if (data?.statusFilter) setStatusFilter(data.statusFilter)
      if (data?.phaseFilter) setPhaseFilter(data.phaseFilter)
      if (data?.searchFilter) setSearchFilter(data.searchFilter)
    })
  }, [])

  const updateThreatsFilter = (next: Partial<ThreatsMirror>) => {
    const merged: ThreatsMirror = {
      statusFilter: next.statusFilter ?? statusFilter,
      phaseFilter: next.phaseFilter ?? phaseFilter,
      searchFilter: next.searchFilter ?? searchFilter,
    }
    if (next.statusFilter !== undefined) setStatusFilter(next.statusFilter)
    if (next.phaseFilter !== undefined) setPhaseFilter(next.phaseFilter)
    if (next.searchFilter !== undefined) setSearchFilter(next.searchFilter)
    sendLiveMirror<ThreatsMirror>('threats_filter', merged)
  }

  const alerts = useQuery({
    queryKey: ['alerts'],
    queryFn: async () => (await api.get<Alert[]>('/alerts')).data,
    refetchInterval: 15000,
  })
  const acknowledge = useMutation({
    mutationFn: (id: number) => api.post(`/alerts/${id}/acknowledge`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alerts'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const acknowledgeAll = useMutation({
    mutationFn: () => api.post('/alerts/acknowledge-all'),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alerts'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const [permission, setPermission] = useState<string>(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'))
  const testAlert = useMutation({
    mutationFn: () => api.post('/alerts/test'),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alerts'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const handleMessage = useCallback(
    (payload: { type: string; title?: string; description?: string }) => {
      if (payload.type === 'security_alert') {
        void client.invalidateQueries({ queryKey: ['alerts'] })
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(payload.title ?? 'ZolGuard alert', { body: payload.description })
        }
      }
    },
    [client],
  )
  const connected = useRealtime(handleMessage)
  const enableNotifications = async () => {
    if (typeof Notification !== 'undefined') setPermission(await Notification.requestPermission())
  }

  const all = useMemo(() => alerts.data ?? [], [alerts.data])
  const unreviewedCount = useMemo(() => all.filter((a) => !a.acknowledged).length, [all])

  const filtered = useMemo(() => {
    return all.filter((a) => {
      if (statusFilter === 'unreviewed' && a.acknowledged) return false
      if (statusFilter === 'urgent' && !['high', 'critical', 'medium'].includes(a.severity)) return false
      const phase = classifyPhase(a)
      if (phaseFilter !== 'all' && phase !== phaseFilter) return false
      return matchesIssueFilter(a.occurred_at, [a.title, a.description, a.severity, phase], searchFilter)
    })
  }, [all, statusFilter, phaseFilter, searchFilter])

  const phaseCounts = useMemo(() => {
    const counts: Record<PhaseKey, number> = { intruder: 0, access_face: 0, location: 0, safety: 0, device: 0 }
    all.forEach((a) => {
      counts[classifyPhase(a)] += 1
    })
    return counts
  }, [all])

  const grouped = useMemo(() => {
    const map: Record<PhaseKey, Alert[]> = { intruder: [], access_face: [], location: [], safety: [], device: [] }
    filtered.forEach((a) => {
      map[classifyPhase(a)].push(a)
    })
    return map
  }, [filtered])

  const visiblePhases = phaseFilter === 'all' ? PHASES.filter((p) => grouped[p.key].length > 0) : PHASES.filter((p) => p.key === phaseFilter)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">SECURITY INBOX</p>
          <h1 className="mt-1 text-3xl font-semibold">Threat detection by phase</h1>
          <p className="mt-2 text-slate-400">
            Every issue is separated into its own security phase with date, time, and keyword search.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {unreviewedCount > 0 && (
            <button
              type="button"
              disabled={acknowledgeAll.isPending}
              onClick={() => acknowledgeAll.mutate()}
              className="flex items-center gap-1.5 rounded-md border border-lime/40 px-3 py-2 text-xs font-semibold text-lime hover:bg-lime/10"
            >
              <CheckCheck size={15} /> Mark all reviewed ({unreviewedCount})
            </button>
          )}
          <button
            type="button"
            disabled={testAlert.isPending}
            onClick={() => testAlert.mutate()}
            className="rounded-md bg-cyan px-3 py-2 text-sm font-semibold text-ink disabled:opacity-60"
          >
            {testAlert.isPending ? 'Checking...' : 'Run live security check'}
          </button>
          {permission !== 'granted' && permission !== 'unsupported' && (
            <button
              type="button"
              onClick={enableNotifications}
              className="rounded-md border border-white/20 p-2 text-cyan"
              aria-label="Enable browser notifications"
            >
              <BellRing size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Date, Time & Keyword Search Bar */}
      <IssueSearchBar
        value={searchFilter}
        onChange={(next) => updateThreatsFilter({ searchFilter: next })}
        placeholder="Search alert title, person (e.g. mahi), severity, date, or time..."
        totalCount={all.length}
        filteredCount={filtered.length}
      />

      {/* Status + Phase Filter Tabs */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Radio size={14} className={connected ? 'text-lime' : 'text-coral'} />
            {connected ? 'Live connection active' : 'Reconnecting to live security feed...'}
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {([
              ['all', `All (${all.length})`],
              ['unreviewed', `Unreviewed (${unreviewedCount})`],
              ['urgent', 'Alerts & Intrusions'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => updateThreatsFilter({ statusFilter: key })}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  statusFilter === key ? 'bg-cyan text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => updateThreatsFilter({ phaseFilter: 'all' })}
            className={`rounded-md px-3 py-1.5 font-medium ${
              phaseFilter === 'all' ? 'bg-lime text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
            }`}
          >
            All Phases ({all.length})
          </button>
          {PHASES.map((phase) => (
            <button
              key={phase.key}
              type="button"
              onClick={() => updateThreatsFilter({ phaseFilter: phase.key })}
              className={`rounded-md px-3 py-1.5 font-medium ${
                phaseFilter === phase.key ? 'bg-lime text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
              }`}
            >
              {phase.label} ({phaseCounts[phase.key]})
            </button>
          ))}
        </div>
      </div>

      {/* Separate Phase Sections */}
      {visiblePhases.length === 0 ? (
        <div className="glass rounded-lg p-7 text-sm text-slate-400">
          No security issues match your current phase, date, time, or search filters.
        </div>
      ) : (
        <div className="space-y-5">
          {visiblePhases.map((phase) => {
            const Icon = phase.icon
            const items = grouped[phase.key]
            return (
              <section key={phase.key} className="glass rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2.5">
                    <Icon className="h-5 w-5 text-cyan" />
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        {phase.label} <span className="ml-1 text-xs font-normal text-slate-400">({items.length})</span>
                      </h2>
                      <p className="text-xs text-slate-400">{phase.subtitle}</p>
                    </div>
                  </div>
                  <Link to={phase.route} className="inline-flex items-center gap-1 text-xs font-semibold text-cyan hover:underline">
                    {phase.routeLabel} <ArrowRight size={13} />
                  </Link>
                </div>

                {items.length === 0 ? (
                  <p className="text-xs text-slate-400">No events recorded in this phase for the selected filter.</p>
                ) : (
                  <div className="space-y-2.5">
                    {items.map((alert) => {
                      const isHigh = alert.severity === 'critical' || alert.severity === 'high'
                      const isMed = alert.severity === 'medium'
                      const coords = extractMapCoords(alert.description)
                      const showInlineMap = Boolean(coords && expandedMapIds[alert.id])
                      return (
                        <article
                          key={alert.id}
                          className={`flex flex-wrap items-start gap-4 rounded-lg border border-white/10 bg-black/30 p-4 ${alert.acknowledged ? 'opacity-60' : ''}`}
                        >
                          <div
                            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                              isHigh ? 'bg-coral/15 text-coral' : isMed ? 'bg-cyan/15 text-cyan' : 'bg-lime/15 text-lime'
                            }`}
                          >
                            {isHigh ? <CircleAlert size={18} /> : <ShieldAlert size={18} />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-semibold text-white">{alert.title}</h3>
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  isHigh ? 'bg-coral/20 text-coral' : isMed ? 'bg-cyan/20 text-cyan' : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {alert.severity}
                              </span>
                            </div>
                            <p className="mt-1 text-sm text-slate-300">{alert.description}</p>
                            {coords && (
                              <div className="mt-2 space-y-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="inline-flex items-center gap-1 rounded border border-cyan/30 bg-cyan/10 px-2 py-0.5 text-cyan">
                                    <MapPin size={12} /> {coords.lat.toFixed(5)}, {coords.lon.toFixed(5)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedMapIds((prev) => ({ ...prev, [alert.id]: !prev[alert.id] }))
                                    }
                                    className="rounded border border-lime/35 bg-lime/10 px-2 py-0.5 font-medium text-lime hover:bg-lime/20"
                                  >
                                    {showInlineMap ? 'Hide Map' : 'Show Map'}
                                  </button>
                                  <a
                                    href={coords.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-0.5 font-medium text-white hover:bg-white/10"
                                  >
                                    <ExternalLink size={12} /> Open Google Maps
                                  </a>
                                </div>
                                {showInlineMap && (
                                  <div className="overflow-hidden rounded-lg border border-cyan/30">
                                    <iframe
                                      title={`Detection map #${alert.id}`}
                                      className="h-48 w-full border-0"
                                      loading="lazy"
                                      src={`https://www.openstreetmap.org/export/embed.html?bbox=${coords.lon - 0.004},${coords.lat - 0.003},${coords.lon + 0.004},${coords.lat + 0.003}&layer=mapnik&marker=${coords.lat},${coords.lon}`}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                            <p className="mt-1.5 text-xs text-slate-500">{formatLocalDateTime(alert.occurred_at)}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {alert.acknowledged ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-lime/30 bg-lime/10 px-2.5 py-1.5 text-xs font-medium text-lime">
                                <CheckCircle2 size={14} /> Reviewed
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={acknowledge.isPending}
                                onClick={() => acknowledge.mutate(alert.id)}
                                className="rounded-md border border-cyan/40 px-3 py-1.5 text-xs font-semibold text-cyan hover:bg-cyan/10"
                              >
                                Mark reviewed
                              </button>
                            )}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
