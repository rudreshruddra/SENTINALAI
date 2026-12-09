import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, BellRing, CheckCheck, CheckCircle2, CircleAlert, Radio, ShieldAlert } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useRealtime } from '../hooks/useRealtime'
import { api } from '../lib/api'

type Alert = { id: number; title: string; description: string; severity: string; occurred_at: string; acknowledged: boolean }

export function Threats() {
  const client = useQueryClient()
  const [filter, setFilter] = useState<'all' | 'unreviewed' | 'urgent'>('all')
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
          new Notification(payload.title ?? 'SentinelAI alert', { body: payload.description })
        }
      }
    },
    [client],
  )
  const connected = useRealtime(handleMessage)
  const enableNotifications = async () => {
    if (typeof Notification !== 'undefined') setPermission(await Notification.requestPermission())
  }

  const all = alerts.data ?? []
  const unreviewedCount = all.filter((a) => !a.acknowledged).length
  const filtered = all.filter((a) => {
    if (filter === 'unreviewed') return !a.acknowledged
    if (filter === 'urgent') return a.severity === 'high' || a.severity === 'critical' || a.severity === 'medium'
    return true
  })

  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">SECURITY INBOX</p>
          <h1 className="mt-1 text-3xl font-semibold">Threat detection</h1>
          <p className="mt-2 text-slate-400">
            Live intruder captures, movement-range locks, boundary alerts, and safety checks in real time.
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

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Radio size={14} className={connected ? 'text-lime' : 'text-coral'} />
          {connected ? 'Live connection active' : 'Reconnecting to live security feed...'}
        </div>
        <div className="flex gap-1.5 text-xs">
          {([
            ['all', `All (${all.length})`],
            ['unreviewed', `Unreviewed (${unreviewedCount})`],
            ['urgent', 'Alerts & Intrusions'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-md px-3 py-1.5 font-medium ${
                filter === key ? 'bg-cyan text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {filtered.length ? (
          filtered.map((alert) => {
            const isHigh = alert.severity === 'critical' || alert.severity === 'high'
            const isMed = alert.severity === 'medium'
            return (
              <article
                key={alert.id}
                className={`glass flex flex-wrap items-start gap-4 rounded-lg p-5 ${alert.acknowledged ? 'opacity-60' : ''}`}
              >
                <span
                  className={`mt-1 rounded-full p-2 ${
                    isHigh || isMed ? 'bg-coral/15 text-coral' : 'bg-lime/15 text-lime'
                  }`}
                >
                  {isHigh || isMed ? <CircleAlert size={19} /> : <ShieldAlert size={19} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold">{alert.title}</h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs uppercase ${
                        isHigh ? 'bg-coral/20 text-coral font-semibold' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {alert.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-6 text-slate-400">{alert.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                    <span>{new Date(alert.occurred_at).toLocaleString()}</span>
                    {(alert.title.toLowerCase().includes('intruder') || alert.title.toLowerCase().includes('locked')) && (
                      <Link to="/app/guard" className="inline-flex items-center gap-1 font-semibold text-cyan hover:underline">
                        Open Device Guard <ArrowRight size={12} />
                      </Link>
                    )}
                    {alert.title.toLowerCase().includes('boundary') && (
                      <Link to="/app/live" className="inline-flex items-center gap-1 font-semibold text-cyan hover:underline">
                        Open Live boundaries <ArrowRight size={12} />
                      </Link>
                    )}
                  </div>
                </div>
                {alert.acknowledged ? (
                  <span className="flex items-center gap-1 text-sm text-lime">
                    <CheckCircle2 size={16} /> Reviewed
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => acknowledge.mutate(alert.id)}
                    className="rounded-md border border-cyan/50 px-3 py-2 text-sm text-cyan hover:bg-cyan/10"
                  >
                    Mark reviewed
                  </button>
                )}
              </article>
            )
          })
        ) : (
          <div className="glass rounded-lg p-6 text-center text-sm text-slate-400">
            No alerts match this filter.
          </div>
        )}
      </div>
    </div>
  )
}
