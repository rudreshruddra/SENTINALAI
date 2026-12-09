import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  HeartPulse,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquareText,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useRealtime } from '../hooks/useRealtime'
import { notifyDevice, startAlarm } from '../lib/alarm'
import { api, clearSession, getStoredUser } from '../lib/api'
import { GuardLockOverlay } from './GuardLockOverlay'
import { Logo } from './Logo'

type Me = {
  id: number
  email: string
  full_name: string
  is_admin: boolean
  email_verified: boolean
  avatar_path: string
}

type GuardSummary = {
  configured: boolean
  enabled: boolean
  lock_on_open: boolean
  lock_on_move: boolean
  move_range_meters: number
  anchor_lat: string
  anchor_lon: string
}

const userNav = [
  [LayoutDashboard, 'Overview', '/app'],
  [ShieldCheck, 'Guard', '/app/guard'],
  [Radio, 'Live', '/app/live'],
  [HeartPulse, 'Safety', '/app/safety'],
  [ShieldAlert, 'Threats', '/app/threats'],
  [Users, 'Contacts', '/app/contacts'],
  [MessageSquareText, 'Assistant', '/app/assistant'],
  [Settings, 'Settings', '/app/settings'],
] as const

const itemClass = (active: boolean) =>
  `flex shrink-0 flex-col items-center gap-1 rounded-md px-3 py-2 text-[10px] font-medium ${
    active ? 'bg-cyan/15 text-cyan' : 'text-slate-400 hover:bg-white/5 hover:text-white'
  }`

export function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const client = useQueryClient()
  const cached = getStoredUser()
  const [locked, setLocked] = useState(false)
  const [lockReason, setLockReason] = useState('')
  const [unlockNotice, setUnlockNotice] = useState('')
  const [guestSession, setGuestSession] = useState<{ actor: string; logId: number } | null>(() => {
    const logId = Number(sessionStorage.getItem('sentinel_access_log_id'))
    const actor = sessionStorage.getItem('sentinel_access_actor')
    return logId && actor ? { actor, logId } : null
  })

  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const { data } = await api.get<Me>('/me')
      localStorage.setItem(
        'sentinel_user',
        JSON.stringify({
          id: data.id,
          email: data.email,
          full_name: data.full_name,
          is_admin: data.is_admin,
          email_verified: data.email_verified,
        }),
      )
      return data
    },
  })

  const guard = useQuery({
    queryKey: ['guard'],
    queryFn: async () => (await api.get<GuardSummary>('/guard')).data,
  })

  const prefs = useQuery({
    queryKey: ['prefs'],
    queryFn: async () => (await api.get<{ lockdown_on_security_error: boolean }>('/preferences/notifications')).data,
  })

  useEffect(() => {
    if (guard.data?.enabled && guard.data.lock_on_open && !sessionStorage.getItem('sentinel_guard_unlocked')) {
      setLocked(true)
    }
  }, [guard.data?.enabled, guard.data?.lock_on_open])

  useEffect(() => {
    const onLockEvent = () => setLocked(true)
    window.addEventListener('sentinel:lock-now', onLockEvent)
    return () => window.removeEventListener('sentinel:lock-now', onLockEvent)
  }, [])

  useEffect(() => {
    if (!guestSession) return
    const pageLabels: Record<string, string> = {
      '/app': 'Overview Dashboard',
      '/app/guard': 'Device Guard',
      '/app/live': 'Live Protection',
      '/app/safety': 'Safety Center',
      '/app/threats': 'Threat Inbox',
      '/app/contacts': 'Safety Circle',
      '/app/assistant': 'Security Assistant',
      '/app/settings': 'Settings',
      '/admin': 'Admin Console',
    }
    const page = pageLabels[location.pathname] ?? location.pathname
    void api.post(`/guard/logs/${guestSession.logId}/activity`, { page, action: `Opened ${page}` }).catch(() => {})
  }, [guestSession, location.pathname])

  useEffect(() => {
    if (!guard.data?.enabled || !guard.data.lock_on_move || !guestSession || locked) return
    if (!('geolocation' in navigator)) return
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        void api
          .post<{ locked: boolean; reason?: string }>('/guard/location-guard', {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            log_id: guestSession.logId,
            actor: guestSession.actor,
          })
          .then(({ data }) => {
            if (data.locked) {
              sessionStorage.removeItem('sentinel_guard_unlocked')
              sessionStorage.removeItem('sentinel_access_log_id')
              sessionStorage.removeItem('sentinel_access_actor')
              setGuestSession(null)
              setLockReason(data.reason || 'Device moved outside allowed range.')
              setLocked(true)
              startAlarm()
              void notifyDevice('SentinelAI Range Lock', data.reason || 'Device moved outside allowed range and was locked.')
            }
          })
          .catch(() => {})
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    )
    return () => navigator.geolocation.clearWatch(watch)
  }, [guard.data?.enabled, guard.data?.lock_on_move, guestSession, locked])

  const onRealtime = useCallback(
    (payload: { type: string; title?: string; description?: string; severity?: string }) => {
      if (payload.type === 'security_alert' || payload.type === 'admin_alert') {
        void client.invalidateQueries({ queryKey: ['alerts'] })
        void client.invalidateQueries({ queryKey: ['dashboard'] })
        void client.invalidateQueries({ queryKey: ['guard-incidents'] })
        void client.invalidateQueries({ queryKey: ['admin-overview'] })
        void notifyDevice(payload.title ?? 'SentinelAI Alert', payload.description ?? 'New security activity recorded.')
        const title = (payload.title ?? '').toLowerCase()
        const isSilentDuress = title.includes('duress')
        const isSecurityError = payload.severity === 'critical' || payload.severity === 'high'
        if (isSecurityError && !isSilentDuress && prefs.data?.lockdown_on_security_error !== false) {
          sessionStorage.removeItem('sentinel_guard_unlocked')
          setLockReason(`SECURITY ERROR LOCKDOWN: ${payload.title ?? 'Critical security error detected'}`)
          setLocked(true)
          startAlarm()
        }
      }
    },
    [client, prefs.data?.lockdown_on_security_error],
  )
  useRealtime(onRealtime)

  const user = me.data ?? cached
  const isAdmin = Boolean(user?.is_admin)
  const inAdmin = location.pathname.startsWith('/admin')
  const initials = (user?.full_name || user?.email || 'U')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const signOut = () => {
    clearSession()
    client.clear()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-ink">
      <GuardLockOverlay
        open={locked}
        lockReason={lockReason}
        onUnlocked={({ actor, result, logId, previousFailures }) => {
          sessionStorage.setItem('sentinel_guard_unlocked', '1')
          setLocked(false)
          setLockReason('')
          if (result === 'granted' && logId) {
            sessionStorage.setItem('sentinel_access_log_id', String(logId))
            sessionStorage.setItem('sentinel_access_actor', actor)
            setGuestSession({ actor, logId })
          } else {
            sessionStorage.removeItem('sentinel_access_log_id')
            sessionStorage.removeItem('sentinel_access_actor')
            setGuestSession(null)
          }
          if (previousFailures && previousFailures > 0) {
            setUnlockNotice(`Unlocked by ${actor}. There were ${previousFailures} failed PIN attempt(s) while locked — review Device Guard.`)
          } else {
            setUnlockNotice('')
          }
          void client.invalidateQueries({ queryKey: ['guard-incidents'] })
          void client.invalidateQueries({ queryKey: ['guard-logs'] })
          void client.invalidateQueries({ queryKey: ['alerts'] })
        }}
      />

      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-orange-200/15 bg-ink/90 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link to={inAdmin ? '/admin' : '/app'}>
            <Logo />
          </Link>
          <span
            className={`hidden rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:inline-flex ${
              isAdmin ? 'border-lime/50 bg-lime/10 text-lime' : 'border-cyan/40 bg-cyan/10 text-cyan'
            }`}
          >
            {isAdmin ? (inAdmin ? 'ADMIN CONSOLE' : 'ADMIN') : 'USER WORKSPACE'}
          </span>
        </div>

        <div className="flex items-center gap-2 text-sm text-slate-300">
          {isAdmin && (
            <Link
              to={inAdmin ? '/app' : '/admin'}
              className="flex items-center gap-1.5 rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1.5 text-xs font-semibold text-lime hover:bg-lime/20"
            >
              <Shield size={14} />
              <span className="hidden sm:inline">{inAdmin ? 'User Workspace' : 'Admin Console'}</span>
            </Link>
          )}
          {guard.data?.configured && (
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('sentinel_guard_unlocked')
                setLocked(true)
              }}
              title="Lock with Device Guard"
              className="flex items-center gap-1.5 rounded-md border border-cyan/40 bg-cyan/10 px-2.5 py-1.5 text-xs font-semibold text-cyan hover:bg-cyan/20"
            >
              <Lock size={14} />
              <span className="hidden sm:inline">Lock</span>
            </button>
          )}
          <Link aria-label="Notifications" to="/app/threats" className="rounded-md p-2 hover:bg-white/10">
            <Bell size={18} />
          </Link>
          <Link
            to="/app/settings"
            aria-label="Open settings"
            className="grid h-8 w-8 place-items-center rounded-full bg-coral text-xs font-semibold text-ink"
          >
            {initials}
          </Link>
          <button
            type="button"
            onClick={signOut}
            aria-label="Sign out"
            title="Sign out"
            className="rounded-md p-2 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <LogOut size={17} />
          </button>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-56 shrink-0 flex-col justify-between border-r border-orange-200/15 p-4 md:flex">
          <div>
            <p className="mb-2 px-3 text-[10px] font-semibold tracking-widest text-slate-500">USER WORKSPACE</p>
            {userNav.map(([Icon, label, path]) => (
              <NavLink
                key={path}
                to={path}
                end={path === '/app'}
                className={({ isActive }) =>
                  `mb-1 flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${
                    isActive ? 'bg-cyan/15 text-cyan' : 'text-slate-400 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <Icon size={17} />
                {label}
              </NavLink>
            ))}

            {isAdmin && (
              <div className="mt-5 border-t border-orange-200/15 pt-4">
                <p className="mb-2 px-3 text-[10px] font-semibold tracking-widest text-lime/80">ADMINISTRATION</p>
                <NavLink
                  to="/admin"
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${
                      isActive ? 'bg-lime/15 text-lime' : 'text-slate-300 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  <Shield size={17} />
                  Admin Console
                </NavLink>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-white/[.03] p-3 text-xs">
            <p className="truncate font-medium text-white">{user?.full_name || 'SentinelAI User'}</p>
            <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 pb-28 sm:p-6 sm:pb-28 lg:p-8 lg:pb-8">
          {guestSession && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan/40 bg-cyan/10 px-4 py-2.5 text-xs text-cyan">
              <span>
                Authorised session active for <strong>{guestSession.actor}</strong> — live face snapshot and screen activity are being saved.
              </span>
              <button
                type="button"
                onClick={() => {
                  void api.post(`/guard/logs/${guestSession.logId}/activity`, {
                    page: 'Device Guard',
                    action: 'Ended granted session & locked device',
                    ended: true,
                  }).catch(() => {})
                  sessionStorage.removeItem('sentinel_guard_unlocked')
                  sessionStorage.removeItem('sentinel_access_log_id')
                  sessionStorage.removeItem('sentinel_access_actor')
                  setGuestSession(null)
                  setLocked(true)
                }}
                className="rounded bg-cyan px-3 py-1 font-semibold text-ink"
              >
                End session &amp; lock
              </button>
            </div>
          )}
          {unlockNotice && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-coral/40 bg-coral/10 px-4 py-3 text-sm text-coral">
              <span>{unlockNotice}</span>
              <div className="flex gap-2">
                <Link to="/app/guard" className="rounded bg-coral px-3 py-1 text-xs font-semibold text-white">
                  Review evidence
                </Link>
                <button type="button" onClick={() => setUnlockNotice('')} className="text-xs text-slate-300 hover:text-white">
                  Dismiss
                </button>
              </div>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-orange-200/15 bg-[#090403]/95 px-2 pb-[max(.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-xl md:hidden"
      >
        <div className="flex gap-1 overflow-x-auto pb-1">
          {userNav.map(([Icon, label, path]) => (
            <NavLink key={path} to={path} end={path === '/app'} className={({ isActive }) => itemClass(isActive)}>
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
          {isAdmin && (
            <NavLink to="/admin" className={({ isActive }) => itemClass(isActive)}>
              <Shield size={18} />
              <span>Admin</span>
            </NavLink>
          )}
        </div>
      </nav>
    </div>
  )
}
