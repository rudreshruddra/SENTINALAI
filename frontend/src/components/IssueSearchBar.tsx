import { Calendar, Clock, Search, X } from 'lucide-react'

export type IssueFilterState = {
  query: string
  date: string // YYYY-MM-DD
  timeFrom: string // HH:MM
  timeTo: string // HH:MM
}

export const EMPTY_ISSUE_FILTER: IssueFilterState = {
  query: '',
  date: '',
  timeFrom: '',
  timeTo: '',
}

export function hasActiveIssueFilter(f: IssueFilterState): boolean {
  return Boolean(f.query.trim() || f.date || f.timeFrom || f.timeTo)
}

export function matchesIssueFilter(
  timestamp: string | null | undefined,
  searchableFields: Array<string | number | null | undefined>,
  filter: IssueFilterState,
): boolean {
  const dt = timestamp ? new Date(timestamp) : null
  const validDate = dt && !Number.isNaN(dt.getTime()) ? dt : null

  if (filter.date) {
    if (!validDate) return false
    const y = validDate.getFullYear()
    const m = String(validDate.getMonth() + 1).padStart(2, '0')
    const d = String(validDate.getDate()).padStart(2, '0')
    if (`${y}-${m}-${d}` !== filter.date) return false
  }

  if (filter.timeFrom || filter.timeTo) {
    if (!validDate) return false
    const hhmm = `${String(validDate.getHours()).padStart(2, '0')}:${String(validDate.getMinutes()).padStart(2, '0')}`
    if (filter.timeFrom && hhmm < filter.timeFrom) return false
    if (filter.timeTo && hhmm > filter.timeTo) return false
  }

  const q = filter.query.trim().toLowerCase()
  if (q) {
    const formattedTime = validDate ? `${validDate.toLocaleString()} ${validDate.toLocaleDateString()} ${validDate.toLocaleTimeString()}` : ''
    const haystack = [...searchableFields.map((v) => (v == null ? '' : String(v))), formattedTime].join(' ').toLowerCase()
    if (!haystack.includes(q)) return false
  }

  return true
}

export function IssueSearchBar({
  value,
  onChange,
  placeholder = 'Search issues, person, date, or time...',
  totalCount,
  filteredCount,
}: {
  value: IssueFilterState
  onChange: (next: IssueFilterState) => void
  placeholder?: string
  totalCount?: number
  filteredCount?: number
}) {
  const active = hasActiveIssueFilter(value)

  return (
    <div className="glass rounded-xl p-3 space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
        <div className="relative lg:col-span-5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={value.query}
            onChange={(e) => onChange({ ...value, query: e.target.value })}
            placeholder={placeholder}
            className="w-full py-2 pl-9 pr-3 text-xs"
            aria-label="Search issues"
          />
        </div>

        <div className="relative lg:col-span-3">
          <Calendar className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="date"
            value={value.date}
            onChange={(e) => onChange({ ...value, date: e.target.value })}
            className="w-full py-2 pl-9 pr-2 text-xs"
            aria-label="Filter by date"
            title="Filter by date"
          />
        </div>

        <div className="relative lg:col-span-2">
          <Clock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="time"
            value={value.timeFrom}
            onChange={(e) => onChange({ ...value, timeFrom: e.target.value })}
            className="w-full py-2 pl-8 pr-2 text-xs"
            aria-label="From time"
            title="From time"
          />
        </div>

        <div className="relative lg:col-span-2">
          <Clock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="time"
            value={value.timeTo}
            onChange={(e) => onChange({ ...value, timeTo: e.target.value })}
            className="w-full py-2 pl-8 pr-2 text-xs"
            aria-label="To time"
            title="To time"
          />
        </div>
      </div>

      {(active || (typeof totalCount === 'number' && typeof filteredCount === 'number')) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            {typeof filteredCount === 'number' && typeof totalCount === 'number'
              ? `Showing ${filteredCount} of ${totalCount} record(s)`
              : active
                ? 'Filter active'
                : ''}
          </span>
          {active && (
            <button
              type="button"
              onClick={() => onChange(EMPTY_ISSUE_FILTER)}
              className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-0.5 text-slate-200 hover:bg-white/10"
            >
              <X className="h-3 w-3" /> Clear date/time & search
            </button>
          )}
        </div>
      )}
    </div>
  )
}
