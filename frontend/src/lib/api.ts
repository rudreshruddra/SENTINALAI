import { Capacitor } from '@capacitor/core'
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'

const CLOUD_API_BASE = 'https://sentinelai-backend-wlsj.onrender.com/api/v1'

function resolveApiBase() {
  const configured = import.meta.env.VITE_API_URL?.trim()
  const isNative = (() => {
    try {
      return Capacitor.isNativePlatform()
    } catch {
      return false
    }
  })()

  // Native Android APK running on any real phone must always use the 24/7 cloud server,
  // never a laptop-only localhost URL (unless emulator explicitly points to 10.0.2.2).
  if (isNative) {
    if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configured)) {
      return configured.replace(/\/$/, '')
    }
    return CLOUD_API_BASE
  }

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

// 60s timeout gracefully handles 24/7 cloud cold-start wakeups on slow mobile networks
export const api = axios.create({ baseURL: API_BASE, timeout: 60000 })

// Silent non-blocking backend warmup on app startup
if (typeof window !== 'undefined' && API_ORIGIN.startsWith('https://')) {
  void fetch(`${API_ORIGIN}/health`, { method: 'GET' }).catch(() => {})
}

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

export function getClientDeviceId(): string {
  if (typeof window === 'undefined') return ''
  let id = localStorage.getItem('sentinel_hw_device_id') || ''
  if (!id) {
    id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem('sentinel_hw_device_id', id)
  }
  return id
}

api.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  const deviceId = getClientDeviceId()
  if (deviceId) config.headers['X-Device-Id'] = deviceId
  return config
})

type RetryConfig = InternalAxiosRequestConfig & { _retried?: boolean }

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const status = error.response?.status
    const cfg = error.config as RetryConfig | undefined
    const url = cfg?.url ?? ''

    // Auto-retry once on transient network drop / Render cold-start 502/503/504
    const isTransient = !error.response || status === 502 || status === 503 || status === 504
    if (cfg && !cfg._retried && isTransient && (cfg.method || 'get').toLowerCase() === 'get') {
      cfg._retried = true
      await new Promise((r) => setTimeout(r, 1500))
      return api(cfg)
    }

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
    if (!error.response) return 'Cannot reach the SentinelAI cloud server right now. Check mobile data/Wi-Fi and try again.'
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
