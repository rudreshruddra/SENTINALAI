import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertOctagon, CheckCircle2, Lock, ShieldAlert, Unlock } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type PolicyData = {
  policy: {
    auto_escalate: boolean
    low_action: string
    medium_action: string
    high_action: string
    critical_action: string
    lockdown_active: boolean
    active_level: string
    has_recovery_code: boolean
  }
  actions: { id: number; risk_level: string; action_taken: string; reason: string; triggered_by: string; created_at: string }[]
}

export function EmergencyDefense() {
  const qc = useQueryClient()
  const [reason, setReason] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [newRecoveryCode, setNewRecoveryCode] = useState('')
  const [notice, setNotice] = useState('')

  const data = useQuery({
    queryKey: ['v4-emergency'],
    queryFn: async () => (await api.get<PolicyData>('/v4/emergency/policy')).data,
  })

  const triggerMut = useMutation({
    mutationFn: async (risk_level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL') =>
      (await api.post('/v4/emergency/trigger', { risk_level, reason: reason.trim() || `Owner activated ${risk_level} response` })).data,
    onSuccess: (res) => {
      setReason('')
      setNotice(`Executed ${res.risk_level} policy (${res.action_taken}).`)
      qc.invalidateQueries({ queryKey: ['v4-emergency'] })
      qc.invalidateQueries({ queryKey: ['v4-overview'] })
    },
  })

  const recoverMut = useMutation({
    mutationFn: async () =>
      (await api.post('/v4/emergency/recover', { recovery_code: recoveryCode || undefined, reason: 'Owner manual recovery override' })).data,
    onSuccess: () => {
      setRecoveryCode('')
      setNotice('Emergency lockdown cleared via owner recovery override.')
      qc.invalidateQueries({ queryKey: ['v4-emergency'] })
      qc.invalidateQueries({ queryKey: ['v4-overview'] })
    },
    onError: (e: any) => setNotice(e?.response?.data?.detail || 'Recovery failed'),
  })

  const savePolicyMut = useMutation({
    mutationFn: async () =>
      (await api.put('/v4/emergency/policy', {
        auto_escalate: data.data?.policy.auto_escalate ?? true,
        low_action: data.data?.policy.low_action || 'informational_alert',
        medium_action: data.data?.policy.medium_action || 'require_additional_auth',
        high_action: data.data?.policy.high_action || 'revoke_sessions_protect_vault',
        critical_action: data.data?.policy.critical_action || 'emergency_workflow_notify_contacts',
        recovery_code: newRecoveryCode.trim() || undefined,
      })).data,
    onSuccess: () => {
      setNewRecoveryCode('')
      setNotice('Adaptive emergency policy and recovery code saved.')
      qc.invalidateQueries({ queryKey: ['v4-emergency'] })
    },
  })

  const policy = data.data?.policy

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 6</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <AlertOctagon className="h-6 w-6 text-amber-400" /> Adaptive Emergency Lockdown
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Configurable risk-tiered defense (LOW / MEDIUM / HIGH / CRITICAL) with owner recovery override — never locks the owner out of their own device.
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold uppercase ${
            policy?.lockdown_active
              ? 'border-red-500/40 bg-red-500/20 text-red-300'
              : 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {policy?.lockdown_active ? <Lock className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          {policy?.lockdown_active ? `Lockdown Active (${policy.active_level})` : 'Normal Posture'}
        </span>
      </div>

      {notice && <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">{notice}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 space-y-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldAlert className="h-4 w-4 text-amber-400" /> Risk-Tiered Emergency Response
          </h2>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for activating emergency response..."
            className="w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <div className="grid grid-cols-2 gap-2.5">
            {([
              ['LOW', 'Informational Alert', 'border-sky-500/40 bg-sky-500/10 text-sky-300'],
              ['MEDIUM', 'Additional Auth', 'border-amber-500/40 bg-amber-500/10 text-amber-300'],
              ['HIGH', 'Restrict Sessions + Vault', 'border-orange-500/40 bg-orange-500/15 text-orange-300'],
              ['CRITICAL', 'Emergency Workflow + Contacts', 'border-red-500/40 bg-red-500/15 text-red-300'],
            ] as const).map(([lvl, desc, cls]) => (
              <button
                key={lvl}
                onClick={() => triggerMut.mutate(lvl)}
                className={`rounded-lg border p-3 text-left transition hover:brightness-125 ${cls}`}
              >
                <div className="text-xs font-bold">{lvl}</div>
                <div className="mt-0.5 text-[11px] opacity-85">{desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5 space-y-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Unlock className="h-4 w-4 text-emerald-400" /> Owner Recovery & Override
          </h2>
          <div className="flex gap-2">
            <input
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              placeholder={policy?.has_recovery_code ? 'Enter recovery code (optional if owner session)' : 'No recovery code set (owner session allowed)'}
              className="flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
            <button
              onClick={() => recoverMut.mutate()}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:bg-emerald-400"
            >
              Clear Lockdown
            </button>
          </div>
          <div className="border-t border-white/10 pt-3">
            <label className="text-xs text-slate-400">Set / Rotate Owner Recovery Code</label>
            <div className="mt-1.5 flex gap-2">
              <input
                value={newRecoveryCode}
                onChange={(e) => setNewRecoveryCode(e.target.value)}
                placeholder="New 4–32 character recovery code"
                className="flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
              <button
                onClick={() => savePolicyMut.mutate()}
                className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                Save Policy
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-5">
        <h2 className="text-sm font-semibold text-white">Emergency Action Audit Trail</h2>
        <div className="mt-3 space-y-2">
          {(data.data?.actions || []).map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/40 p-3 text-xs">
              <div>
                <span className="mr-2 rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">{a.risk_level}</span>
                <span className="font-semibold text-white">{a.action_taken}</span>
                <p className="mt-1 text-slate-400">{a.reason}</p>
              </div>
              <span className="text-slate-500">{new Date(a.created_at).toLocaleString()}</span>
            </div>
          ))}
          {!data.data?.actions?.length && <p className="text-xs text-slate-400">No emergency actions recorded yet.</p>}
        </div>
      </div>
    </div>
  )
}
