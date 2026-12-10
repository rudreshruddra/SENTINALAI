import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, AlertTriangle, BrainCircuit, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/api'

type ThreatFactor = { code: string; title: string; weight: number; detail: string }
type ThreatAssessment = {
  id: number
  risk_score: number
  risk_level: string
  factors: ThreatFactor[]
  recommendations: string[]
  metrics: Record<string, any>
  model_version: string
  created_at: string
}

const badgeStyle = (level: string) => {
  if (level === 'critical') return 'bg-red-500/20 text-red-300 border-red-500/40'
  if (level === 'high') return 'bg-orange-500/20 text-orange-300 border-orange-500/40'
  if (level === 'medium') return 'bg-amber-500/20 text-amber-300 border-amber-500/40'
  return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
}

export function ThreatIntelligence() {
  const qc = useQueryClient()
  const current = useQuery({
    queryKey: ['v4-threat-predict'],
    queryFn: async () => (await api.get<ThreatAssessment>('/v4/threats/predict')).data,
  })
  const history = useQuery({
    queryKey: ['v4-threat-history'],
    queryFn: async () => (await api.get<ThreatAssessment[]>('/v4/threats/history?limit=12')).data,
  })
  const analyze = useMutation({
    mutationFn: async () => (await api.post<ThreatAssessment>('/v4/threats/analyze')).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['v4-threat-predict'] })
      qc.invalidateQueries({ queryKey: ['v4-threat-history'] })
      qc.invalidateQueries({ queryKey: ['v4-overview'] })
    },
  })

  const data = current.data
  const score = data?.risk_score ?? 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 1</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <BrainCircuit className="h-6 w-6 text-amber-400" /> AI Behavioral Threat Prediction
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Explainable risk scoring across sign-in history, off-hours patterns, intrusion bursts, denied access, and device trust.
          </p>
        </div>
        <button
          onClick={() => analyze.mutate()}
          disabled={analyze.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-black hover:bg-amber-400 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${analyze.isPending ? 'animate-spin' : ''}`} />
          {analyze.isPending ? 'Analyzing...' : 'Run Behavioral Analysis'}
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-amber-500/30 bg-[#140e0a] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-slate-400">Explainable Risk Score</span>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase ${badgeStyle(data?.risk_level || 'low')}`}>
              {data?.risk_level || 'low'}
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-5xl font-extrabold text-white">{score}</span>
            <span className="text-sm text-slate-400">/ 100</span>
          </div>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full transition-all ${score >= 75 ? 'bg-red-500' : score >= 50 ? 'bg-orange-500' : score >= 25 ? 'bg-amber-400' : 'bg-emerald-400'}`}
              style={{ width: `${Math.max(4, score)}%` }}
            />
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Model: <code className="text-amber-300">{data?.model_version || 'sentinel-rule-v4.0'}</code>
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 md:col-span-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="h-4 w-4 text-amber-400" /> Live Telemetry Inputs (Past 7 Days)
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Security Events', data?.metrics?.events_7d ?? 0],
              ['High Alerts (24h)', data?.metrics?.high_alerts_24h ?? 0],
              ['Unreviewed Intrusions', data?.metrics?.unreviewed_incidents ?? 0],
              ['Denied Access', data?.metrics?.denied_access_7d ?? 0],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-lg border border-white/10 bg-black/40 p-3">
                <div className="text-xs text-slate-400">{label}</div>
                <div className="mt-1 text-2xl font-bold text-white">{val}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Note: {data?.metrics?.disclaimer || 'Risk score is an explainable heuristic indicator and does not guarantee an active attack.'}
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <ShieldAlert className="h-4 w-4 text-amber-400" /> Explainable Risk Factors
          </h2>
          <div className="mt-4 space-y-3">
            {(data?.factors || []).map((f) => (
              <div key={f.code} className="rounded-lg border border-white/10 bg-black/40 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-white">{f.title}</span>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">+{f.weight} pts</span>
                </div>
                <p className="mt-1 text-xs text-slate-400">{f.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Recommended Security Actions
          </h2>
          <ul className="mt-4 space-y-2.5">
            {(data?.recommendations || []).map((rec, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-lg border border-white/10 bg-black/40 p-3 text-sm text-slate-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
        <h2 className="text-base font-semibold text-white">Risk Score Trend History</h2>
        <div className="mt-4 flex items-end gap-2 overflow-x-auto pb-2" style={{ minHeight: 120 }}>
          {(history.data || []).slice().reverse().map((h) => (
            <div key={h.id} className="flex min-w-[44px] flex-col items-center gap-1">
              <span className="text-[11px] font-semibold text-slate-300">{h.risk_score}</span>
              <div className="flex h-20 w-7 items-end rounded bg-white/5 p-0.5">
                <div
                  className={`w-full rounded ${h.risk_score >= 75 ? 'bg-red-500' : h.risk_score >= 50 ? 'bg-orange-500' : h.risk_score >= 25 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                  style={{ height: `${Math.max(8, h.risk_score)}%` }}
                />
              </div>
              <span className="text-[10px] text-slate-500">{new Date(h.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          ))}
          {!history.data?.length && <p className="text-sm text-slate-400">Run an analysis to record risk trend points.</p>}
        </div>
      </div>
    </div>
  )
}
