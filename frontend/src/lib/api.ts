import axios, { AxiosError } from 'axios'

const CLOUD_API_BASE = 'https://sentinelai-backend-wlsj.onrender.com/api/v1'

function resolveApiBase() {
  const configured = import.meta.env.VITE_API_URL?.trim()
  if (configured) return configured.replace(/\/$/, '')
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host.endsWith('.vercel.app') || host.endsWith('.github.io')) return CLOUD_API_BASE
    if (window.location.protocol.startsWith('http') && window.location.port !== '5173' && window.location.port !== '5174') {
      return `${window.location.origin}/api/v1`
    }
  }
  return 'http://localhost:8001/api/v1'
}

export const API_BASE = resolveApiBase()
export const API_ORIGIN = API_BASE.replace(/\/api\/v1$/, '')

export const api = axios.create({ baseURL: API_BASE, timeout: 25000 })

export type SessionUser = {
  id: number
  email: string
  full_name: string
  is_admin: boolean
  email_verified: boolean
}

export function getToken() {
  return localStorage.getItem('sentinel_token')
}

export function getStoredUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem('sentinel_user')
    return raw ? (JSON.parse(raw) as SessionUser) : null
  } catch {
    return null
  }
}

export function saveSession(token: string, user?: SessionUser | null) {
  localStorage.setItem('sentinel_token', token)
  if (user) localStorage.setItem('sentinel_user', JSON.stringify(user))
}

export function clearSession() {
  localStorage.removeItem('sentinel_token')
  localStorage.removeItem('sentinel_user')
  sessionStorage.removeItem('sentinel_guard_unlocked')
}

api.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const status = error.response?.status
    const url = error.config?.url ?? ''
    if (status === 401 && !url.includes('/auth/')) {
      clearSession()
      if (typeof window !== 'undefined' && !['/login', '/register', '/forgot-password', '/verify-email', '/'].includes(window.location.pathname)) {
        window.location.assign('/login')
      }
    }
    return Promise.reject(error)
  },
)

export function apiError(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof AxiosError) {
    const data = error.response?.data as { detail?: string | { message?: string } | Array<{ msg?: string }> } | undefined
    const detail = data?.detail
    if (typeof detail === 'string' && detail.trim()) return detail
    if (detail && typeof detail === 'object' && !Array.isArray(detail) && detail.message) return detail.message
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg
    if (!error.response) return 'Cannot reach the SentinelAI server. Check your connection and try again.'
  }
  return error instanceof Error && error.message ? error.message : fallback
}

export async function fetchEvidenceBlobUrl(incidentId: number): Promise<string> {
  const response = await api.get<Blob>(`/guard/incidents/${incidentId}/evidence`, { responseType: 'blob' })
  return URL.createObjectURL(response.data)
}

export async function fetchAccessLogFaceBlobUrl(logId: number): Promise<string> {
  const response = await api.get<Blob>(`/guard/logs/${logId}/face`, { responseType: 'blob' })
  return URL.createObjectURL(response.data)
}

export type Dashboard = {
  score: number
  score_label: string
  devices: { id: number; name: string; platform: string; status: string; risk_score: number; last_seen: string }[]
  events: { id: number; title: string; severity: string; description: string; occurred_at: string }[]
  recommendations: string[]
}
