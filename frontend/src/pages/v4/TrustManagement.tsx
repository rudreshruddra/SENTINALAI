import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type TrustGrant = {
  grant_id: number
  name: string
  relationship: string
  active: boolean
  expires_at: string | null
  last_used_at: string | null
  trust_score: number
  trust_tier: string
  requires_reapproval: boolean
  reasons: string[]
  recent_events: number
}

export function TrustManagement() {
  const qc = useQueryClient()
  const [notice, setNotice] = useState('')

  const trust = useQuery({
    queryKey: ['v4-trust'],
    queryFn: async () =>
      (await api.get<{ average_trust_score: number; total_grants: number; reapproval_needed: number; grants: TrustGrant[] }>('/v4/trust/evaluate')).data,
  })

  const reapproveMut = useMutation({
    mutationFn: async (grantId: number) => (await api.post(`/v4/trust/${grantId}/reapprove?extend_hours=24`)).data,
    onSuccess: () => {
      setNotice('Guest grant reapproved and extended by 24 hours.')
      qc.invalidateQueries({ queryKey: ['v4-trust'] })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 8</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <UserCheck className="h-6 w-6 text-amber-400" /> Dynamic Trust Score Management
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Transparent guest session trust scoring with clear score explanations and owner-controlled reapproval.
          </p>
        </div>
        <button
          onClick={() => trust.refetch()}
          className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25"
        >
          <RefreshCw className="h-4 w-4" /> Recalculate Scores
        </button>
      </div>

      {notice && <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-200">{notice}</div>}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Average Guest Trust Score</div>
          <div className="mt-1 text-3xl font-bold text-white">{trust.data?.average_trust_score ?? 100} / 100</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Evaluated Guest Grants</div>
          <div className="mt-1 text-3xl font-bold text-white">{trust.data?.total_grants ?? 0}</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <div className="text-xs text-slate-400">Needs Owner Reapproval</div>
          <div className="mt-1 text-3xl font-bold text-amber-300">{trust.data?.reapproval_needed ?? 0}</div>
        </div>
      </div>

      <div className="space-y-3">
        {(trust.data?.grants || []).map((g) => (
          <div key={g.grant_id} className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {g.name} <span className="text-xs font-normal text-slate-400">({g.relationship || 'Guest'})</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Status: {g.active ? 'ACTIVE' : 'REVOKED'} · Events: {g.recent_events} · Expires: {g.expires_at ? new Date(g.expires_at).toLocaleString() : 'No expiry'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-xl font-extrabold text-white">{g.trust_score}/100</div>
                  <div className="text-[11px] uppercase text-amber-300">{g.trust_tier.replace('_', ' ')}</div>
                </div>
                {g.requires_reapproval && (
                  <button
                    onClick={() => reapproveMut.mutate(g.grant_id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-black hover:bg-amber-400"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Reapprove (+24h)
                  </button>
                )}
              </div>
            </div>
            <ul className="mt-3 space-y-1 text-xs text-slate-300">
              {g.reasons.map((r, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-400" /> {r}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!trust.data?.grants?.length && (
          <div className="rounded-xl border border-white/10 bg-[#140e0a] p-6 text-sm text-slate-400">
            No guest access grants exist yet. Add a guest in Device Guardian to evaluate their dynamic trust score here.
          </div>
        )}
      </div>
    </div>
  )
}
