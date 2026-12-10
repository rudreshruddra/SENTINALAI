import { Calendar, ChevronLeft, ChevronRight, Clock, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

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
    if (filter.timeFrom && filter.timeTo && filter.timeFrom > filter.timeTo) {
      // Overnight window (e.g. 22:00 to 06:00)
      if (hhmm < filter.timeFrom && hhmm > filter.timeTo) return false
    } else {
      if (filter.timeFrom && hhmm < filter.timeFrom) return false
      if (filter.timeTo && hhmm > filter.timeTo) return false
    }
  }

  const q = filter.query.trim().toLowerCase()
  if (q) {
    const formattedTime = validDate ? `${validDate.toLocaleString()} ${validDate.toLocaleDateString()} ${validDate.toLocaleTimeString()}` : ''
    const haystack = [...searchableFields.map((v) => (v == null ? '' : String(v))), formattedTime].join(' ').toLowerCase()
    if (!haystack.includes(q)) return false
  }

  return true
}

function fmtDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function fmtHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55']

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
  const containerRef = useRef<HTMLDivElement>(null)
  const [openPicker, setOpenPicker] = useState<'none' | 'date' | 'from' | 'to'>('none')

  const initialCal = value.date ? new Date(`${value.date}T00:00:00`) : new Date()
  const [calYear, setCalYear] = useState(initialCal.getFullYear())
  const [calMonth, setCalMonth] = useState(initialCal.getMonth())

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenPicker('none')
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const todayStr = fmtDate(new Date())
  const yesterdayStr = fmtDate(new Date(Date.now() - 86400000))

  const firstDayOfMonth = new Date(calYear, calMonth, 1).getDay()
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
  const dayCells: Array<number | null> = [
    ...Array.from({ length: firstDayOfMonth }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]

  const prevMonth = () => {
    if (calMonth === 0) {
      setCalYear((y) => y - 1)
      setCalMonth(11)
    } else {
      setCalMonth((m) => m - 1)
    }
  }
  const nextMonth = () => {
    if (calMonth === 11) {
      setCalYear((y) => y + 1)
      setCalMonth(0)
    } else {
      setCalMonth((m) => m + 1)
    }
  }

  const applyTimePart = (which: 'from' | 'to', hh?: string, mm?: string) => {
    const cur = which === 'from' ? value.timeFrom : value.timeTo
    const [curH, curM] = (cur || '00:00').split(':')
    const nextVal = `${hh ?? curH ?? '00'}:${mm ?? curM ?? '00'}`
    if (which === 'from') onChange({ ...value, timeFrom: nextVal })
    else onChange({ ...value, timeTo: nextVal })
  }

  const applyLastHour = () => {
    const now = new Date()
    const hourAgo = new Date(now.getTime() - 3600000)
    onChange({ ...value, date: fmtDate(now), timeFrom: fmtHHMM(hourAgo), timeTo: fmtHHMM(now) })
    setOpenPicker('none')
  }

  return (
    <div ref={containerRef} className="glass relative rounded-xl p-3 space-y-2.5">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
        {/* Keyword Search */}
        <div className="relative lg:col-span-4">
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

        {/* Date Input + Visual Calendar Picker Button */}
        <div className="relative lg:col-span-4">
          <button
            type="button"
            onClick={() => setOpenPicker((p) => (p === 'date' ? 'none' : 'date'))}
            title="Open calendar picker"
            className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded p-1 text-cyan hover:bg-cyan/15"
          >
            <Calendar className="h-3.5 w-3.5" />
          </button>
          <input
            type="date"
            value={value.date}
            onChange={(e) => onChange({ ...value, date: e.target.value })}
            className="w-full py-2 pl-9 pr-16 text-xs [color-scheme:dark]"
            aria-label="Filter by date"
            title="Type date or click Pick to choose from calendar"
          />
          <button
            type="button"
            onClick={() => setOpenPicker((p) => (p === 'date' ? 'none' : 'date'))}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded bg-cyan/15 px-2 py-1 text-[10px] font-semibold text-cyan hover:bg-cyan/25"
          >
            Pick
          </button>

          {openPicker === 'date' && (
            <div className="absolute left-0 top-full z-50 mt-2 w-72 rounded-xl border border-cyan/30 bg-[#180a05] p-3 shadow-2xl">
              <div className="mb-2 flex items-center justify-between">
                <button type="button" onClick={prevMonth} className="rounded p-1 text-slate-300 hover:bg-white/10">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-semibold text-white">
                  {MONTH_NAMES[calMonth]} {calYear}
                </span>
                <button type="button" onClick={nextMonth} className="rounded p-1 text-slate-300 hover:bg-white/10">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-slate-400">
                {WEEKDAYS.map((d) => (
                  <span key={d} className="py-0.5 font-semibold">{d}</span>
                ))}
                {dayCells.map((day, idx) => {
                  if (!day) return <span key={`e-${idx}`} />
                  const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                  const isSel = value.date === iso
                  const isToday = todayStr === iso
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => {
                        onChange({ ...value, date: iso })
                        setOpenPicker('none')
                      }}
                      className={`rounded-md py-1 text-xs font-medium transition ${
                        isSel
                          ? 'bg-cyan text-ink font-bold'
                          : isToday
                            ? 'border border-lime/60 text-lime hover:bg-lime/15'
                            : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      {day}
                    </button>
                  )
                })}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
                <button
                  type="button"
                  onClick={() => { onChange({ ...value, date: todayStr }); setOpenPicker('none') }}
                  className="rounded bg-lime/15 px-2 py-1 text-[10px] font-semibold text-lime hover:bg-lime/25"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => { onChange({ ...value, date: yesterdayStr }); setOpenPicker('none') }}
                  className="rounded bg-white/10 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-white/20"
                >
                  Yesterday
                </button>
                <button
                  type="button"
                  onClick={() => { onChange({ ...value, date: '' }); setOpenPicker('none') }}
                  className="ml-auto rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </div>

        {/* From Time Input + Visual Clock Picker */}
        <div className="relative lg:col-span-2">
          <button
            type="button"
            onClick={() => setOpenPicker((p) => (p === 'from' ? 'none' : 'from'))}
            title="Pick start time"
            className="absolute left-1.5 top-1/2 z-10 -translate-y-1/2 rounded p-1 text-cyan hover:bg-cyan/15"
          >
            <Clock className="h-3.5 w-3.5" />
          </button>
          <input
            type="time"
            value={value.timeFrom}
            onChange={(e) => onChange({ ...value, timeFrom: e.target.value })}
            className="w-full py-2 pl-8 pr-2 text-xs [color-scheme:dark]"
            aria-label="From time"
            title="From time — type or click clock icon to pick"
          />

          {openPicker === 'from' && (
            <TimePopover
              title="From Time"
              current={value.timeFrom}
              onSelect={(hh, mm) => applyTimePart('from', hh, mm)}
              onClear={() => onChange({ ...value, timeFrom: '' })}
              onClose={() => setOpenPicker('none')}
            />
          )}
        </div>

        {/* To Time Input + Visual Clock Picker */}
        <div className="relative lg:col-span-2">
          <button
            type="button"
            onClick={() => setOpenPicker((p) => (p === 'to' ? 'none' : 'to'))}
            title="Pick end time"
            className="absolute left-1.5 top-1/2 z-10 -translate-y-1/2 rounded p-1 text-cyan hover:bg-cyan/15"
          >
            <Clock className="h-3.5 w-3.5" />
          </button>
          <input
            type="time"
            value={value.timeTo}
            onChange={(e) => onChange({ ...value, timeTo: e.target.value })}
            className="w-full py-2 pl-8 pr-2 text-xs [color-scheme:dark]"
            aria-label="To time"
            title="To time — type or click clock icon to pick"
          />

          {openPicker === 'to' && (
            <TimePopover
              title="To Time"
              current={value.timeTo}
              onSelect={(hh, mm) => applyTimePart('to', hh, mm)}
              onClear={() => onChange({ ...value, timeTo: '' })}
              onClose={() => setOpenPicker('none')}
            />
          )}
        </div>
      </div>

      {/* Quick Date & Time Preset Pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-500">Quick filter:</span>
        <button
          type="button"
          onClick={() => onChange({ ...value, date: todayStr })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.date === todayStr ? 'bg-cyan text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, date: yesterdayStr })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.date === yesterdayStr ? 'bg-cyan text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Yesterday
        </button>
        <button
          type="button"
          onClick={applyLastHour}
          className="rounded-full bg-white/5 px-2.5 py-0.5 font-medium text-slate-300 hover:bg-white/10"
        >
          Last 1h
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, timeFrom: '06:00', timeTo: '12:00' })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.timeFrom === '06:00' && value.timeTo === '12:00' ? 'bg-lime text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Morning
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, timeFrom: '12:00', timeTo: '18:00' })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.timeFrom === '12:00' && value.timeTo === '18:00' ? 'bg-lime text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Afternoon
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, timeFrom: '18:00', timeTo: '23:59' })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.timeFrom === '18:00' && value.timeTo === '23:59' ? 'bg-lime text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Evening
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, timeFrom: '00:00', timeTo: '05:59' })}
          className={`rounded-full px-2.5 py-0.5 font-medium transition ${value.timeFrom === '00:00' && value.timeTo === '05:59' ? 'bg-lime text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          Night
        </button>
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

function TimePopover({
  title,
  current,
  onSelect,
  onClear,
  onClose,
}: {
  title: string
  current: string
  onSelect: (hh?: string, mm?: string) => void
  onClear: () => void
  onClose: () => void
}) {
  const [curH, curM] = (current || '').split(':')
  return (
    <div className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-cyan/30 bg-[#180a05] p-3 shadow-2xl">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-white">{title} ({current || '--:--'})</span>
        <button type="button" onClick={onClose} className="rounded p-0.5 text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase text-slate-400">Hour</p>
          <div className="grid max-h-36 grid-cols-4 gap-1 overflow-y-auto pr-1">
            {HOURS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onSelect(h, curM || '00')}
                className={`rounded py-1 text-[11px] font-medium ${curH === h ? 'bg-cyan text-ink font-bold' : 'bg-white/5 text-slate-200 hover:bg-white/15'}`}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase text-slate-400">Minute</p>
          <div className="grid max-h-36 grid-cols-3 gap-1 overflow-y-auto pr-1">
            {MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onSelect(curH || '00', m)}
                className={`rounded py-1 text-[11px] font-medium ${curM === m ? 'bg-lime text-ink font-bold' : 'bg-white/5 text-slate-200 hover:bg-white/15'}`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2">
        <button
          type="button"
          onClick={() => {
            const now = new Date()
            onSelect(String(now.getHours()).padStart(2, '0'), String(now.getMinutes()).padStart(2, '0'))
            onClose()
          }}
          className="rounded bg-lime/15 px-2 py-1 text-[10px] font-semibold text-lime hover:bg-lime/25"
        >
          Now
        </button>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => { onClear(); onClose() }}
            className="rounded border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-cyan px-2.5 py-1 text-[10px] font-semibold text-ink"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
