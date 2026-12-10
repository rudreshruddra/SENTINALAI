import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileKey2, History, RefreshCw, ShieldAlert, Upload } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'

type VaultItem = {
  id: number
  evidence_uid: string
  incident_id: number | null
  original_filename: string
  storage_path: string
  mime_type: string
  file_size: number
  sha256_hash: string
  manifest_signature: string
  integrity_status: string
  notes: string
  captured_at: string
  uploaded_at: string
  last_verified_at: string | null
}

type CustodyResponse = {
  item: VaultItem
  access_logs: { id: number; actor_email: string; action: string; ip_address: string; detail: string; created_at: string }[]
  integrity_checks: { id: number; status: string; expected_sha256: string; actual_sha256: string; detail: string; checked_at: string }[]
}

export function EvidenceVault() {
  const qc = useQueryClient()
  const [notes, setNotes] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [banner, setBanner] = useState('')

  const items = useQuery({
    queryKey: ['v4-vault'],
    queryFn: async () => (await api.get<VaultItem[]>('/v4/vault')).data,
  })

  const custody = useQuery({
    queryKey: ['v4-vault-custody', selectedId],
    enabled: selectedId !== null,
    queryFn: async () => (await api.get<CustodyResponse>(`/v4/vault/${selectedId}/custody`)).data,
  })

  const syncMut = useMutation({
    mutationFn: async () => (await api.post('/v4/vault/sync-incidents')).data,
    onSuccess: (res) => {
      setBanner(`Synced ${res.synced_count} new incident evidence item(s) with SHA-256 sealing.`)
      qc.invalidateQueries({ queryKey: ['v4-vault'] })
    },
  })

  const verifyMut = useMutation({
    mutationFn: async (id: number) => (await api.post(`/v4/vault/${id}/verify`)).data,
    onSuccess: (res) => {
      setBanner(`Verification for ${res.evidence_uid}: ${res.status.toUpperCase()} — ${res.detail}`)
      qc.invalidateQueries({ queryKey: ['v4-vault'] })
      if (selectedId) qc.invalidateQueries({ queryKey: ['v4-vault-custody', selectedId] })
    },
  })

  const uploadFile = async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('notes', notes)
    await api.post('/v4/vault/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
    setNotes('')
    setBanner(`Sealed ${file.name} into Tamper-Evident Evidence Vault with SHA-256 + HMAC signature.`)
    qc.invalidateQueries({ queryKey: ['v4-vault'] })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">SentinelAI 4.0 · Module 3</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <FileKey2 className="h-6 w-6 text-amber-400" /> Tamper-Evident Evidence Vault
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Cryptographic SHA-256 file integrity hashes, HMAC-signed manifests, tampering detection, and immutable chain-of-custody logs.
          </p>
        </div>
        <button
          onClick={() => syncMut.mutate()}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400"
        >
          <RefreshCw className="h-4 w-4" /> Sync Intrusion Captures
        </button>
      </div>

      {banner && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200">{banner}</div>
      )}

      <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional chain-of-custody notes for uploaded evidence..."
            className="min-w-[220px] flex-1 rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/25">
            <Upload className="h-4 w-4" /> Seal New Evidence File
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void uploadFile(f)
                e.currentTarget.value = ''
              }}
            />
          </label>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {(items.data || []).map((v) => (
            <div key={v.id} className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-xs text-amber-400">{v.evidence_uid}</span>
                  <h3 className="text-sm font-semibold text-white">{v.original_filename}</h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                    v.integrity_status === 'verified'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-red-500/20 text-red-300'
                  }`}
                >
                  {v.integrity_status === 'verified' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                  {v.integrity_status}
                </span>
              </div>
              <div className="mt-2 grid gap-1 text-xs text-slate-400">
                <div>SHA-256: <code className="break-all text-slate-200">{v.sha256_hash}</code></div>
                <div>Manifest HMAC: <code className="break-all text-slate-300">{v.manifest_signature.slice(0, 32)}...</code></div>
                <div>Size: {(v.file_size / 1024).toFixed(1)} KB · Captured: {new Date(v.captured_at).toLocaleString()}</div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => verifyMut.mutate(v.id)}
                  className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                >
                  Verify SHA-256 Now
                </button>
                <button
                  onClick={() => setSelectedId(v.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                >
                  <History className="h-3.5 w-3.5" /> Chain of Custody
                </button>
              </div>
            </div>
          ))}
          {!items.data?.length && (
            <div className="rounded-xl border border-white/10 bg-[#140e0a] p-8 text-center text-sm text-slate-400">
              No sealed evidence yet. Upload a file or click "Sync Intrusion Captures".
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/10 bg-[#140e0a] p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <History className="h-4 w-4 text-amber-400" /> Chain-of-Custody Ledger
          </h2>
          {custody.data ? (
            <div className="mt-3 space-y-2.5 text-xs">
              <div className="font-mono text-amber-300">{custody.data.item.evidence_uid}</div>
              {custody.data.access_logs.map((l) => (
                <div key={l.id} className="rounded border border-white/10 bg-black/40 p-2.5">
                  <div className="flex justify-between">
                    <span className="font-semibold uppercase text-white">{l.action}</span>
                    <span className="text-slate-500">{new Date(l.created_at).toLocaleString()}</span>
                  </div>
                  <div className="mt-1 text-slate-300">{l.detail}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{l.actor_email}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-400">Click "Chain of Custody" on any vault record to inspect its access and verification history.</p>
          )}
        </div>
      </div>
    </div>
  )
}
