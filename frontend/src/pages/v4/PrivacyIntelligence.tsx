import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, RefreshCw, ShieldCheck, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/api'

type Finding = {
  id: number
  category: string
  title: string
  severity: string
  status: string
  evidence: string
  recommendation: string
  scanned_at: string
}

async function detectClientPermissions(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    for (const name of ['geolocation', 'camera', 'notifications'] as const) {
      try {
        const res = await navigator.permissions.query({ name: name as PermissionName })
        out[name] = res.state
      } catch {
        out[name] = 'unknown'
      }
    }
  }
  return out
}

export function PrivacyIntelligence() {
  const qc = useQueryClient()
  const findings = useQuery({
    queryKey: ['v4-privacy'],
    queryFn: async () => (await api.get<{ exposure_score: number; open_findings: number; findings: Finding[] }>('/v4/privacy/findings')).data,
  })

  const scanMut = useMutation({
    mutationFn: async () => {
      const permissions = await detectClientPermissions()
      return (await api.post('/v4/privacy/scan', { permissions })).data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['v4-privacy'] })
      qc.invalidateQueries({ queryKey: ['v4-overview'] })
    },
  })

  const score = findings.data?.exposure_score ?? 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 7</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <Eye className="h-6 w-6 text-amber-400" /> Privacy Leak Detector
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Audits supported browser/Android permissions, account verification, Guard PIN hardening, and connected sessions without inspecting private third-party app data.
          </p>
        </div>
        <button
          onClick={() => scanMut.mutate()}
          disabled={scanMut.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400"
        >
          <RefreshCw className={`h-4 w-4 ${scanMut.isPending ? 'animate-spin' : ''}`} />
          {scanMut.isPending ? 'Scanning...' : 'Run Privacy Audit'}
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
          <div className="text-xs uppercase text-slate-400">Privacy Exposure Score (Lower is Better)</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-4xl font-extrabold text-white">{score}</span>
            <span className="text-sm text-slate-400">/ 100</span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div className={`h-full ${score >= 60 ? 'bg-red-500' : score >= 30 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${Math.max(4, score)}%` }} />
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
          <div className="text-xs uppercase text-slate-400">Open Privacy Findings</div>
          <div className="mt-2 text-4xl font-extrabold text-amber-300">{findings.data?.open_findings ?? 0}</div>
          <p className="mt-2 text-xs text-slate-400">Only explicitly supported platform permissions and your SentinelAI account configuration are evaluated.</p>
        </div>
      </div>

      <div className="space-y-3">
        {(findings.data?.findings || []).map((f) => (
          <div key={f.id} className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {f.severity === 'info' ? <ShieldCheck className="h-4 w-4 text-emerald-400" /> : <ShieldAlert className="h-4 w-4 text-amber-400" />}
                <h3 className="font-semibold text-white">{f.title}</h3>
              </div>
              <div className="flex gap-2 text-[11px] uppercase">
                <span className="rounded bg-white/10 px-2 py-0.5 text-slate-300">{f.category}</span>
                <span className={`rounded px-2 py-0.5 font-semibold ${f.severity === 'high' ? 'bg-red-500/20 text-red-300' : f.severity === 'medium' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                  {f.severity}
                </span>
              </div>
            </div>
            <p className="mt-1.5 text-xs text-slate-400">Evidence: {f.evidence}</p>
            <p className="mt-1 text-xs text-emerald-300">Recommendation: {f.recommendation}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
