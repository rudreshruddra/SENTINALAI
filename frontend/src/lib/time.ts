/**
 * Normalizes ISO timestamps returned by FastAPI / SQLAlchemy (which may omit trailing 'Z' on SQLite)
 * so every screen displays accurate local device time instead of UTC-shifted time.
 */
export function parseUtcDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const raw = String(value).trim()
  if (!raw) return null
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
  const normalized = hasTz ? raw : `${raw.replace(' ', 'T')}Z`
  const d = new Date(normalized)
  if (!Number.isNaN(d.getTime())) return d
  const fallback = new Date(raw)
  return Number.isNaN(fallback.getTime()) ? null : fallback
}

export function formatLocalDateTime(value: string | number | Date | null | undefined, fallback = 'Unknown time'): string {
  const d = parseUtcDate(value)
  if (!d) return fallback
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })
}

export function formatLocalTime(value: string | number | Date | null | undefined, fallback = ''): string {
  const d = parseUtcDate(value)
  if (!d) return fallback
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

export function formatLocalDate(value: string | number | Date | null | undefined, fallback = ''): string {
  const d = parseUtcDate(value)
  if (!d) return fallback
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  })
}
