import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, Copy, ExternalLink, MapPin, MessageCircle, Radio, ShieldAlert, Users, X } from 'lucide-react'
import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { EMPTY_ISSUE_FILTER, IssueSearchBar, matchesIssueFilter, type IssueFilterState } from '../components/IssueSearchBar'
import { SosAndPermissionsHub } from '../components/SosAndPermissionsHub'
import { useRealtime } from '../hooks/useRealtime'
import { api } from '../lib/api'
import { formatLocalDateTime } from '../lib/time'

type Contact = { id: number; name: string; phone: string; relationship: string }
type SafetyAlert = { id: number; title: string; description: string; severity: string; occurred_at: string; acknowledged: boolean }
type Context = {
  readiness_score: number
  status: string
  browser_online: boolean
  location_active: boolean
  location_accuracy_meters: number | null
  outside_zones: string[]
  contacts: Contact[]
  explanation: string
}

export function SafetyCenter() {
  const client = useQueryClient()
  const [selected, setSelected] = useState<Contact | null>(null)
  const [draftMsg, setDraftMsg] = useState('')
  const [copied, setCopied] = useState(false)
  const [checkNotice, setCheckNotice] = useState('')
  const [historyFilter, setHistoryFilter] = useState<IssueFilterState>(EMPTY_ISSUE_FILTER)

  const context = useQuery({
    queryKey: ['live-context'],
    queryFn: async () => (await api.get<Context>('/security/live-context')).data,
    refetchInterval: 10000,
  })

  const alerts = useQuery({
    queryKey: ['alerts'],
    queryFn: async () => (await api.get<SafetyAlert[]>('/alerts')).data,
    refetchInterval: 15000,
  })

  const safetyCheck = useMutation({
    mutationFn: () => api.post<{ location_summary: string; contacts_ready: number }>('/security/safety-check'),
    onSuccess: ({ data }) => {
      setCheckNotice(`Safety check recorded (${data.contacts_ready} contact(s) ready). ${data.location_summary}`)
      void client.invalidateQueries({ queryKey: ['live-context'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
    },
  })

  const event = useCallback(
    (payload: { type: string }) => {
      if (payload.type === 'security_alert') {
        void client.invalidateQueries({ queryKey: ['live-context'] })
      }
    },
    [client],
  )
  const live = useRealtime(event)

  if (!context.data) return <p className="text-slate-400">Reading your live safety context...</p>
  const data = context.data

  const openCheckInModal = (contact: Contact) => {
    const locNote = data.outside_zones.length
      ? ` Outside boundaries: ${data.outside_zones.join(', ')}.`
      : data.location_active
        ? ' Live location is active.'
        : ''
    setDraftMsg(
      `SentinelAI safety check for ${contact.name}: I am checking in from my live security workspace.${locNote} Please contact me if you do not hear back.`,
    )
    setCopied(false)
    setSelected(contact)
  }

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(draftMsg)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch { /* ignore clipboard error */ }
  }

  const digits = selected?.phone.replace(/\D/g, '') ?? ''
  const waDigits = digits.length === 10 ? `91${digits}` : digits

  return (
    <div className="mx-auto max-w-4xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">LIVE SAFETY CENTER</p>
          <h1 className="mt-1 text-3xl font-semibold">Your live safety context</h1>
          <p className="mt-2 max-w-2xl leading-7 text-slate-400">
            This is a readiness signal, not a threat prediction. It shows whether the real safeguards you configured are currently available.
          </p>
        </div>
        <div className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${live ? 'border-lime/40 text-lime' : 'border-coral/40 text-coral'}`}>
          <Radio size={14} />
          {live ? 'Live updates connected' : 'Reconnecting'}
        </div>
      </header>

      <section className="mt-7 grid gap-4 lg:grid-cols-[.85fr_1.15fr]">
        <article className="glass rounded-lg p-6">
          <p className="text-xs font-semibold text-slate-400">SAFETY READINESS</p>
          <div className="mt-4 flex items-end gap-2">
            <p className="text-6xl font-semibold text-cyan">{data.readiness_score}</p>
            <p className="mb-2 text-lg text-slate-500">/100</p>
          </div>
          <p className="mt-3 text-lg font-semibold text-lime">{data.status}</p>
          <p className="mt-4 text-sm leading-6 text-slate-400">{data.explanation}</p>
        </article>
        <article className="glass rounded-lg p-6">
          <h2 className="font-semibold">What is live right now</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <Signal
              label="Browser presence"
              active={data.browser_online}
              detail={data.browser_online ? 'A connected session is currently online.' : 'Connect this device in Live protection.'}
            />
            <Signal
              label="Location signal"
              active={data.location_active}
              detail={data.location_active ? `Updated with ${data.location_accuracy_meters ?? 'unknown'}m accuracy.` : 'Enable location in Live protection.'}
            />
            <Signal
              label="Boundary status"
              active={data.location_active && !data.outside_zones.length}
              detail={
                data.outside_zones.length
                  ? `Outside: ${data.outside_zones.join(', ')}.`
                  : data.location_active
                    ? 'Inside enabled boundaries.'
                    : 'No fresh location signal.'
              }
            />
            <Signal
              label="Trusted contacts"
              active={data.contacts.length > 0}
              detail={data.contacts.length ? `${data.contacts.length} contact${data.contacts.length === 1 ? '' : 's'} ready for a check-in.` : 'Add a safety circle member.'}
            />
          </div>
        </article>
      </section>

      <SosAndPermissionsHub />

      <section className="mt-5 rounded-lg border border-lime/35 bg-lime/10 p-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="text-lime" />
              <h2 className="font-semibold">Initiate a safety check</h2>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              This records a live safety-check event in your private inbox and refreshes every open SentinelAI session. It does not send messages automatically; you choose exactly which contact to message below.
            </p>
            {checkNotice && <p className="mt-2 text-xs font-medium text-lime">{checkNotice}</p>}
          </div>
          <button
            type="button"
            disabled={safetyCheck.isPending}
            onClick={() => safetyCheck.mutate()}
            className="rounded-md bg-lime px-4 py-2 text-sm font-semibold text-ink disabled:opacity-60"
          >
            {safetyCheck.isPending ? 'Recording...' : 'Record safety check'}
          </button>
        </div>
      </section>

      <section className="glass mt-5 rounded-lg p-6">
        <div className="flex items-center gap-2">
          <Users className="text-cyan" />
          <h2 className="font-semibold">Trusted contact actions</h2>
        </div>
        <p className="mt-2 text-sm text-slate-400">
          Open a prefilled message for a contact when you decide it is appropriate. SentinelAI never sends it without your action.
        </p>
        {data.contacts.length ? (
          <div className="mt-5 grid gap-3 md:grid-cols-2">
            {data.contacts.map((contact) => (
              <article className="rounded-md bg-white/[.04] p-4" key={contact.id}>
                <p className="font-semibold">{contact.name}</p>
                <p className="mt-1 text-sm text-slate-400">
                  {contact.relationship}
                  {contact.phone ? ` · ${contact.phone}` : ' · Face-verified member'}
                </p>
                <button
                  type="button"
                  onClick={() => openCheckInModal(contact)}
                  className="mt-4 inline-flex items-center gap-2 rounded-md border border-cyan/40 bg-cyan/10 px-3 py-1.5 text-sm font-semibold text-cyan hover:bg-cyan/20"
                >
                  <MessageCircle size={16} /> Prepare check-in message
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-5 flex items-center gap-3 rounded-md bg-white/[.04] p-4 text-sm text-slate-400">
            <CircleAlert className="text-coral" />
            Add a safety circle member before running a connected safety check.
          </div>
        )}
      </section>

      <section className="glass mt-5 rounded-lg p-6 space-y-4">
        {(() => {
          const safetyEvents = (alerts.data || []).filter((a) => {
            const t = `${a.title} ${a.description}`.toLowerCase()
            return t.includes('safety check') || t.includes('security check') || t.includes('boundary') || t.includes('hand-off')
          })
          const visible = safetyEvents.filter((a) => matchesIssueFilter(a.occurred_at, [a.title, a.description, a.severity], historyFilter))
          const exportCsv = () => {
            const rows = [
              ['ID', 'Title', 'Severity', 'Description', 'Occurred At'],
              ...visible.map((ev) => [
                String(ev.id),
                `"${(ev.title || '').replace(/"/g, '""')}"`,
                ev.severity || 'low',
                `"${(ev.description || '').replace(/"/g, '""')}"`,
                formatLocalDateTime(ev.occurred_at),
              ]),
            ]
            const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' })
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = `sentinelai-safety-history-${new Date().toISOString().slice(0, 10)}.csv`
            link.click()
            URL.revokeObjectURL(url)
          }
          return (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Safety Check History</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Search, filter by visual calendar &amp; time picker, or export your recorded safety checks and boundary events.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['All', 'Safety Check', 'Boundary', 'Hand-Off'] as const).map((tag) => {
                    const qVal = tag === 'All' ? '' : tag.toLowerCase()
                    const isSelected = historyFilter.query.toLowerCase() === qVal
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setHistoryFilter({ ...historyFilter, query: qVal })}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          isSelected ? 'bg-cyan text-ink font-semibold' : 'bg-white/5 text-slate-300 hover:bg-white/15'
                        }`}
                      >
                        {tag}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    disabled={visible.length === 0}
                    onClick={exportCsv}
                    className="rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1 text-[11px] font-semibold text-lime hover:bg-lime/20 disabled:opacity-40"
                  >
                    Export CSV ({visible.length})
                  </button>
                </div>
              </div>
              <IssueSearchBar
                value={historyFilter}
                onChange={setHistoryFilter}
                placeholder="Search safety checks by text, date, or time..."
                totalCount={safetyEvents.length}
                filteredCount={visible.length}
              />
              {visible.length === 0 ? (
                <p className="text-xs text-slate-400">No safety checks match your current search or date/time filter.</p>
              ) : (
                <div className="space-y-2">
                  {visible.map((ev) => (
                    <div key={ev.id} className="rounded-lg border border-white/10 bg-black/30 p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">{ev.title}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            ev.severity === 'critical' || ev.severity === 'high'
                              ? 'bg-coral/20 text-coral'
                              : ev.severity === 'medium'
                                ? 'bg-cyan/20 text-cyan'
                                : 'bg-lime/15 text-lime'
                          }`}>
                            {ev.severity || 'low'}
                          </span>
                        </div>
                        <span className="text-slate-400">{formatLocalDateTime(ev.occurred_at)}</span>
                      </div>
                      <p className="mt-1 text-slate-300">{ev.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )
        })()}
      </section>

      {selected &&
        createPortal(
          <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/85 p-4 backdrop-blur-sm">
            <div className="glass w-full max-w-md rounded-xl p-5 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Check-in message for {selected.name}</h3>
                <button type="button" onClick={() => setSelected(null)} className="rounded p-1 text-slate-400 hover:text-white">
                  <X size={18} />
                </button>
              </div>
              <textarea
                rows={4}
                value={draftMsg}
                onChange={(e) => setDraftMsg(e.target.value)}
                className="mt-4 w-full rounded-md border border-white/15 bg-black/40 p-3 text-sm text-white outline-none focus:border-cyan"
              />
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyMessage()}
                  className="flex items-center gap-1.5 rounded-md bg-cyan px-3 py-2 text-xs font-semibold text-ink"
                >
                  <Copy size={14} /> {copied ? 'Copied!' : 'Copy message'}
                </button>
                {waDigits && (
                  <a
                    href={`https://wa.me/${waDigits}?text=${encodeURIComponent(draftMsg)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 rounded-md bg-lime px-3 py-2 text-xs font-semibold text-ink"
                  >
                    <ExternalLink size={14} /> Send via WhatsApp
                  </a>
                )}
                {selected.phone && (
                  <a
                    href={`sms:${selected.phone}?body=${encodeURIComponent(draftMsg)}`}
                    className="flex items-center gap-1.5 rounded-md border border-white/20 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5"
                  >
                    <MessageCircle size={14} /> Open SMS app
                  </a>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

function Signal({ label, active, detail }: { label: string; active: boolean; detail: string }) {
  return (
    <div className="rounded-md bg-white/[.04] p-4">
      <div className="flex items-center gap-2">
        <span className={active ? 'text-lime' : 'text-coral'}>{active ? <CheckCircle2 size={17} /> : <MapPin size={17} />}</span>
        <p className="text-sm font-medium">{label}</p>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400">{detail}</p>
    </div>
  )
}
