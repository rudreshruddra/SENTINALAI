import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Clock, FileSearch, FileText, Plus, Printer, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type TimelineItem = {
  timestamp: string
  source: string
  category: string
  severity: string
  title: string
  detail: string
}

type ForensicCase = {
  id: number
  case_code: string
  title: string
  severity: string
  status: string
  summary: string
  observed_facts: string[]
  ai_interpretations: string[]
  evidence_gaps: string[]
  timeline: TimelineItem[]
  linked_evidence_ids: number[]
  created_at: string
}

export function IncidentInvestigation() {
  const qc = useQueryClient()
  const [title, setTitle] = useState('')
  const [hours, setHours] = useState(72)
  const [selectedId, setSelectedId] = useState<number | null>(null)

  const cases = useQuery({
    queryKey: ['v4-investigations'],
    queryFn: async () => (await api.get<ForensicCase[]>('/v4/investigations')).data,
  })

  const createCase = useMutation({
    mutationFn: async () => (await api.post<ForensicCase>('/v4/investigations', { title: title.trim() || 'Incident Reconstruction', hours })).data,
    onSuccess: (created) => {
      setTitle('')
      setSelectedId(created.id)
      qc.invalidateQueries({ queryKey: ['v4-investigations'] })
    },
  })

  const recorrelate = useMutation({
    mutationFn: async (id: number) => (await api.post<ForensicCase>(`/v4/investigations/${id}/correlate?hours=${hours}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['v4-investigations'] }),
  })

  const active = (cases.data || []).find((c) => c.id === selectedId) || cases.data?.[0] || null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 2</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <FileSearch className="h-6 w-6 text-amber-400" /> AI Digital Crime Scene Reconstruction
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Chronological correlation of auth, GPS, access, and intrusion records — clearly separating observed facts from AI interpretations.
          </p>
        </div>
        {active && (
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25"
          >
            <Printer className="h-4 w-4" /> Export Forensic Report (PDF)
          </button>
        )}
      </div>

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label className="text-xs text-slate-400">New Investigation Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Unauthorized Late-Night Access Attempt"
              className="mt-1 w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="w-36">
            <label className="text-xs text-slate-400">Window (Hours)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={hours}
              onChange={(e) => setHours(Number(e.target.value) || 72)}
              className="mt-1 w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <button
            onClick={() => createCase.mutate()}
            disabled={createCase.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" /> {createCase.isPending ? 'Reconstructing...' : 'Reconstruct Case'}
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <h2 className="text-sm font-semibold text-white">Forensic Cases ({cases.data?.length || 0})</h2>
          {(cases.data || []).map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedId(c.id)}
              className={`w-full rounded-lg border p-3 text-left transition ${
                active?.id === c.id ? 'border-amber-500 bg-amber-500/15' : 'border-white/10 bg-black/40 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-amber-300">{c.case_code}</span>
                <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase text-slate-200">{c.severity}</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-white">{c.title}</div>
              <div className="mt-1 text-xs text-slate-400">{c.timeline.length} correlated events</div>
            </button>
          ))}
          {!cases.data?.length && <p className="text-xs text-slate-400">Create your first forensic case to reconstruct recent activity.</p>}
        </div>

        <div className="space-y-4 lg:col-span-2">
          {active ? (
            <>
              <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs text-amber-400">{active.case_code}</span>
                    <h2 className="text-lg font-bold text-white">{active.title}</h2>
                    <p className="mt-1 text-xs text-slate-400">{active.summary}</p>
                  </div>
                  <button
                    onClick={() => recorrelate.mutate(active.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Re-correlate
                  </button>
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                      <FileText className="h-3.5 w-3.5" /> Observed Facts (Persisted Records)
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-xs text-slate-200">
                      {active.observed_facts.map((f, i) => <li key={i}>• {f}</li>)}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                      <Sparkles className="h-3.5 w-3.5" /> AI Interpretations (Heuristic)
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-xs text-slate-200">
                      {active.ai_interpretations.map((f, i) => <li key={i}>• {f}</li>)}
                    </ul>
                  </div>
                </div>

                {active.evidence_gaps.length > 0 && (
                  <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-red-300">
                      <AlertCircle className="h-3.5 w-3.5" /> Identified Evidence Gaps
                    </h3>
                    <ul className="mt-1.5 space-y-1 text-xs text-red-200">
                      {active.evidence_gaps.map((g, i) => <li key={i}>• {g}</li>)}
                    </ul>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Clock className="h-4 w-4 text-amber-400" /> Chronological Event Timeline ({active.timeline.length})
                </h3>
                <div className="mt-3 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                  {active.timeline.map((ev, idx) => (
                    <div key={idx} className="rounded-lg border border-white/10 bg-black/40 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{ev.title}</span>
                        <span className="font-mono text-[11px] text-slate-400">{new Date(ev.timestamp).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">{ev.detail}</p>
                      <div className="mt-1.5 flex gap-2 text-[10px] uppercase">
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-slate-300">{ev.source}</span>
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">{ev.severity}</span>
                      </div>
                    </div>
                  ))}
                  {!active.timeline.length && <p className="text-xs text-slate-400">No events found in this time window.</p>}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#140e0a] p-8 text-center text-sm text-slate-400">
              Select or create a forensic case to view its correlated timeline and printable report.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
