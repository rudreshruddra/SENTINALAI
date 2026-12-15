import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  Clock,
  Download,
  HeartPulse,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  MessageSquareText,
  Radio,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useRealtime } from '../hooks/useRealtime'
import { notifyDevice, setConfiguredAlarmEnabled, setConfiguredAlarmSound, startAlarm, type AlarmSoundId } from '../lib/alarm'
import { api, clearSession, getStoredUser } from '../lib/api'
import { getNativeBackgroundStatus, isAndroidNativeApp, loadPersistentShieldPrefs, stopNativeBackgroundService, syncNativeBackgroundService } from '../lib/backgroundShield'
import { fetchLiveLocationPreference, getLocalLiveLocationEnabled, LIVE_LOCATION_EVENT } from '../lib/liveLocation'
import { GuardLockOverlay } from './GuardLockOverlay'
import { Logo } from './Logo'
import { QuickHandoffModal, type HandoffSession } from './QuickHandoffModal'
import { SecurityVerificationGate } from './SecurityVerificationGate'

type Me = {
  id: number
  email: string
  full_name: string
  is_admin: boolean
  email_verified: boolean
  phone_verified?: boolean
  verified_phone?: string
  phone?: string
  avatar_path: string
}

type GuardSummary = {
  configured: boolean
  enabled: boolean
  alarm_enabled?: boolean
  alarm_sound?: string
  stealth_non_owner?: boolean
  lock_on_open: boolean
  lock_on_move: boolean
  move_range_meters: number
  anchor_lat: string
  anchor_lon: string
  owner_face_path?: string
}

const userNav = [
  [LayoutDashboard, 'Overview', '/app'],
  [ShieldCheck, 'Guard', '/app/guard'],
  [MapPin, 'Evidence & Map', '/app/evidence'],
  [Radio, 'Live', '/app/live'],
  [HeartPulse, 'Safety', '/app/safety'],
  [ShieldAlert, 'Threats', '/app/threats'],
  [Users, 'Contacts', '/app/contacts'],
  [MessageSquareText, 'Assistant', '/app/assistant'],
  [Download, 'Updates', '/app/updates'],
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
  const [pendingEndHandoff, setPendingEndHandoff] = useState(false)
  const [unlockNotice, setUnlockNotice] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [handoffOpen, setHandoffOpen] = useState(false)
  const [handoffSession, setHandoffSession] = useState<HandoffSession | null>(() => {
    try {
      const raw = sessionStorage.getItem('sentinel_handoff_session')
      return raw ? (JSON.parse(raw) as HandoffSession) : null
    } catch {
      return null
    }
  })
  const [handoffSecondsLeft, setHandoffSecondsLeft] = useState(0)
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

  const apkInfo = useQuery({
    queryKey: ['apk-info'],
    queryFn: async () => (await api.get<{ available: boolean; version_ts: number; version_code?: number; size_bytes: number; download_url: string }>('/public/apk-info')).data,
    refetchInterval: 60000,
  })
  const authCfg = useQuery({
    queryKey: ['auth-config'],
    queryFn: async () => (await api.get<{ verification_required: boolean }>('/auth/config')).data,
    staleTime: 300_000,
  })
  const installedBuildTs = typeof __APP_BUILD_TS__ === 'number' ? __APP_BUILD_TS__ : 0
  const [nativeVersionCode, setNativeVersionCode] = useState(0)
  useEffect(() => {
    if (!isAndroidNativeApp()) return
    void getNativeBackgroundStatus().then((st) => {
      if (st?.appVersionCode) setNativeVersionCode(Number(st.appVersionCode))
    })
  }, [])
  const installedVersionCode = nativeVersionCode || (typeof __APP_VERSION_CODE__ === 'number' ? __APP_VERSION_CODE__ : 0)
  const hasNewApk = Boolean(
    isAndroidNativeApp() &&
      apkInfo.data?.available &&
      (apkInfo.data.version_code && installedVersionCode > 0
        ? apkInfo.data.version_code > installedVersionCode
        : apkInfo.data.version_ts > 0 && apkInfo.data.version_ts > installedBuildTs + 180),
  )

  const needsSecurityVerification = Boolean(
    me.data &&
      authCfg.data?.verification_required &&
      (!me.data.email_verified || !me.data.phone_verified),
  )

  const ownerSetupReady = Boolean(
    !needsSecurityVerification &&
      guard.data?.configured &&
      guard.data?.enabled &&
      guard.data?.owner_face_path,
  )

  useEffect(() => {
    if (!me.data || !guard.data) return
    setConfiguredAlarmEnabled(guard.data.alarm_enabled ?? true)
    setConfiguredAlarmSound(guard.data.alarm_sound || 'classic_siren')
    if (ownerSetupReady) {
      void syncNativeBackgroundService(undefined, true)
    } else {
      void stopNativeBackgroundService()
    }
  }, [me.data, guard.data, ownerSetupReady])

  useEffect(() => {
    if (guard.data?.enabled && guard.data.lock_on_open && !sessionStorage.getItem('sentinel_guard_unlocked')) {
      setLocked(true)
    }
  }, [guard.data?.enabled, guard.data?.lock_on_open])

  useEffect(() => {
    const onLockEvent = (ev: Event) => {
      const reason = (ev as CustomEvent<{ reason?: string }>).detail?.reason
      sessionStorage.removeItem('sentinel_guard_unlocked')
      sessionStorage.removeItem('zolguard_session_pin')
      if (reason) setLockReason(reason)
      setLocked(true)
    }
    window.addEventListener('sentinel:lock-now', onLockEvent)
    return () => window.removeEventListener('sentinel:lock-now', onLockEvent)
  }, [])

  // Require Master Security PIN every time the app is moved to Recents / background and reopened
  useEffect(() => {
    if (!guard.data?.enabled || !guard.data.lock_on_open) return
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        // Keep Temporary Guest Pass / active guest sessions governed by their own timer & face guard
        if (handoffSession || guestSession) return
        sessionStorage.removeItem('sentinel_guard_unlocked')
        sessionStorage.removeItem('zolguard_session_pin')
        setLockReason('Session resumed from background — enter Master Security PIN to unlock.')
        setLocked(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [guard.data?.enabled, guard.data?.lock_on_open, handoffSession, guestSession])

  const endQuickHandoff = useCallback(
    async (reason: string) => {
      if (!handoffSession) return
      const gid = handoffSession.grantId
      sessionStorage.removeItem('sentinel_handoff_session')
      sessionStorage.removeItem('sentinel_guard_unlocked')
      sessionStorage.removeItem('sentinel_access_log_id')
      sessionStorage.removeItem('sentinel_access_actor')
      setHandoffSession(null)
      setGuestSession(null)
      await api.post(`/guard/quick-handoff/${gid}/end`).catch(() => {})
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['guard-logs'] })
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
      if (guard.data?.configured) {
        setLockReason(reason)
        setLocked(true)
      }
    },
    [client, guard.data?.configured, handoffSession],
  )

  useEffect(() => {
    if (!handoffSession) {
      setHandoffSecondsLeft(0)
      return
    }
    const tick = () => {
      const ms = new Date(handoffSession.expiresAt).getTime() - Date.now()
      if (ms <= 0) {
        setHandoffSecondsLeft(0)
        void endQuickHandoff('Temporary Guest Pass expired — access and map permissions automatically revoked. Enter Master Security PIN to unlock.')
        return
      }
      setHandoffSecondsLeft(Math.ceil(ms / 1000))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [endQuickHandoff, handoffSession])

  useEffect(() => {
    if (!guestSession) return
    const pageLabels: Record<string, string> = {
      '/app': 'Overview Dashboard',
      '/app/guard': 'Device Guard',
      '/app/evidence': 'Evidence & Map',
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
    const activeMoveGuard = (guard.data?.enabled && guard.data.lock_on_move) || Boolean(handoffSession)
    if (!activeMoveGuard || !guestSession || locked) return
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
              if (handoffSession) {
                void api.post(`/guard/quick-handoff/${handoffSession.grantId}/end`).catch(() => {})
                sessionStorage.removeItem('sentinel_handoff_session')
                setHandoffSession(null)
              }
              sessionStorage.removeItem('sentinel_guard_unlocked')
              sessionStorage.removeItem('sentinel_access_log_id')
              sessionStorage.removeItem('sentinel_access_actor')
              setGuestSession(null)
              setLockReason(data.reason || 'Device moved outside allowed range.')
              setLocked(true)
              if (guard.data?.alarm_enabled !== false) {
                startAlarm((guard.data?.alarm_sound as AlarmSoundId | undefined) || 'classic_siren')
              }
              void notifyDevice('ZolGuard Perimeter Lock', data.reason || 'Device moved outside allowed range and was secured.')
            }
          })
          .catch(() => {})
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    )
    return () => navigator.geolocation.clearWatch(watch)
  }, [guard.data?.enabled, guard.data?.lock_on_move, guard.data?.alarm_enabled, guard.data?.alarm_sound, guestSession, handoffSession, locked])

  // Persistent Always-On Live Location: stays ON across tabs, app close, and reopen until Owner explicitly disables it
  const [liveLocationEnabled, setLiveLocationEnabled] = useState<boolean>(() => getLocalLiveLocationEnabled())

  useEffect(() => {
    void fetchLiveLocationPreference().then((enabled) => setLiveLocationEnabled(enabled))
    const onToggle = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail
      setLiveLocationEnabled(Boolean(detail?.enabled))
    }
    window.addEventListener(LIVE_LOCATION_EVENT, onToggle)
    return () => window.removeEventListener(LIVE_LOCATION_EVENT, onToggle)
  }, [])

  useEffect(() => {
    if (!liveLocationEnabled || !('geolocation' in navigator)) return
    let active = true
    let lastPostedMs = 0
    const postFix = (pos: GeolocationPosition) => {
      if (!active) return
      const nowMs = Date.now()
      if (nowMs - lastPostedMs < 12000) return
      lastPostedMs = nowMs
      void api
        .post('/location/check', {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_meters: Math.round(pos.coords.accuracy || 0),
        })
        .then(() => {
          void client.invalidateQueries({ queryKey: ['live-context'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
        })
        .catch(() => {})
    }
    navigator.geolocation.getCurrentPosition(postFix, () => {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 })
    const watch = navigator.geolocation.watchPosition(
      postFix,
      () => {
        // Never disable persistent live location on a temporary GPS timeout or weak signal
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    )
    return () => {
      active = false
      navigator.geolocation.clearWatch(watch)
    }
  }, [liveLocationEnabled, client])

  // Continuous guest face verification: if face cannot be read properly during guest access, lock mobile immediately
  useEffect(() => {
    if (!guestSession || locked) return
    let cancelled = false
    const verifyGuestFace = async () => {
      await new Promise((r) => setTimeout(r, 1200))
      if (cancelled || !navigator.mediaDevices?.getUserMedia || (window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen) return
      let stream: MediaStream | null = null
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } },
          audio: false,
        })
        const video = document.createElement('video')
        video.srcObject = stream
        video.muted = true
        video.playsInline = true
        await video.play().catch(() => {})
        for (let i = 0; i < 15 && (!video.videoWidth || video.readyState < 2); i++) {
          await new Promise((r) => setTimeout(r, 60))
        }
        if (!video.videoWidth || !video.videoHeight) return
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((b) => {
            if (b && b.size > 0) return resolve(b)
            try {
              const b64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1] || ''
              if (!b64) return resolve(null)
              const bin = atob(b64)
              const arr = new Uint8Array(bin.length)
              for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j)
              resolve(new Blob([arr], { type: 'image/jpeg' }))
            } catch {
              resolve(null)
            }
          }, 'image/jpeg', 0.8)
        })
        if (!blob || blob.size === 0) return
        const fd = new FormData()
        fd.append('file', new File([blob], 'guest-check.jpg', { type: 'image/jpeg' }))
        const { data } = await api.post<{ face_verified?: boolean; unreadable?: boolean; mismatch?: boolean; stealth?: boolean; reason?: string }>(
          `/guard/logs/${guestSession.logId}/face`,
          fd,
        )
        if (!cancelled && (!data.face_verified || data.unreadable || data.mismatch)) {
          if (handoffSession) {
            void api.post(`/guard/quick-handoff/${handoffSession.grantId}/end`).catch(() => {})
            sessionStorage.removeItem('sentinel_handoff_session')
            setHandoffSession(null)
          }
          sessionStorage.removeItem('sentinel_guard_unlocked')
          sessionStorage.removeItem('sentinel_access_log_id')
          sessionStorage.removeItem('sentinel_access_actor')
          setGuestSession(null)
          const msg = `FACE NOT READ PROPERLY: ${data.reason || 'Guest face unclear or mismatched.'} Mobile locked immediately.`
          setLockReason(msg)
          setLocked(true)
          void notifyDevice('ZolGuard Biometric Lock', msg)
          void client.invalidateQueries({ queryKey: ['guard-incidents'] })
          void client.invalidateQueries({ queryKey: ['guard-logs'] })
        }
      } catch {
        // Ignore transient camera startup contention right after lock screen dismisses
      } finally {
        stream?.getTracks().forEach((t) => t.stop())
      }
    }
    const timer = window.setInterval(() => {
      void verifyGuestFace()
    }, 45000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [client, guestSession, handoffSession, locked])

  // Continuous live face check inside ZolGuard ONLY when not verified as Primary Holder (Owner)
  // (Prevents false self-captures & self-alerts while the Owner is actively using Settings/Guard/Evidence)
  useEffect(() => {
    const prefs = loadPersistentShieldPrefs()
    if (!prefs.liveAppMonitor || locked || !ownerSetupReady) return
    if (!isGuestRestricted && sessionStorage.getItem('sentinel_guard_unlocked') === '1') return
    let stopped = false
    let useBackNext = false
    const checkFaceInsideApp = async () => {
      if (
        stopped ||
        document.visibilityState !== 'visible' ||
        locked ||
        (window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen ||
        (!isGuestRestricted && sessionStorage.getItem('sentinel_guard_unlocked') === '1') ||
        location.pathname.startsWith('/app/settings') ||
        location.pathname.startsWith('/app/guard')
      ) {
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) return
      const currentPrefs = loadPersistentShieldPrefs()
      const mode = currentPrefs.monitorCamera || 'front'
      let facingMode: 'user' | 'environment' = 'user'
      if (mode === 'back') facingMode = 'environment'
      else if (mode === 'both') {
        facingMode = useBackNext ? 'environment' : 'user'
        useBackNext = !useBackNext
      }
      let stream: MediaStream | null = null
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 960 }, height: { ideal: 720 } },
          audio: false,
        })
        const track = stream.getVideoTracks()[0]
        const video = document.createElement('video')
        video.muted = true
        video.playsInline = true
        video.srcObject = stream
        await video.play().catch(() => {})
        await new Promise((r) => window.setTimeout(r, 650))
        if (!track || stopped) return
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth || 960
        canvas.height = video.videoHeight || 720
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88))
        if (blob && blob.size > 400) {
          let lat: number | undefined
          let lon: number | undefined
          if (navigator.geolocation) {
            await new Promise<void>((resolve) => {
              navigator.geolocation.getCurrentPosition(
                (pos) => {
                  lat = pos.coords.latitude
                  lon = pos.coords.longitude
                  resolve()
                },
                () => resolve(),
                { enableHighAccuracy: false, timeout: 2000, maximumAge: 60000 }
              )
            })
          }
          const form = new FormData()
          form.append('file', new File([blob], 'inapp-monitor.jpg', { type: 'image/jpeg' }))
          form.append('app_name', 'ZolGuard Workspace')
          form.append('package_name', 'com.rudresh.sentinelai')
          form.append('device_label', navigator.userAgent.includes('Android') ? 'Android mobile' : navigator.platform || 'Laptop Web')
          if (typeof lat === 'number' && typeof lon === 'number') {
            form.append('latitude', String(lat))
            form.append('longitude', String(lon))
          }
          const { data } = await api.post<{ is_non_owner?: boolean }>('/guard/device-monitor/snapshot', form)
          if (data?.is_non_owner) {
            void client.invalidateQueries({ queryKey: ['guard-incidents'] })
            void client.invalidateQueries({ queryKey: ['guard-map-status'] })
            void client.invalidateQueries({ queryKey: ['alerts'] })
          }
        }
      } catch {
        // camera unavailable or denied; skip silently without crashing
      } finally {
        stream?.getTracks().forEach((t) => t.stop())
      }
    }
    const timer = window.setInterval(() => {
      void checkFaceInsideApp()
    }, 55_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [client, ownerSetupReady, locked])

  const onRealtime = useCallback(
    (payload: {
      type: string
      title?: string
      description?: string
      severity?: string
      path?: string
      extra?: { stealth?: boolean; alarm_triggered?: boolean }
    }) => {
      if (payload.type === 'state_sync') {
        const p = payload.path || ''
        if (p.includes('/guard/incidents') || p.includes('/guard/device-monitor')) {
          void client.invalidateQueries({ queryKey: ['guard-incidents'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
        } else if (p.includes('/guard/grants') || p.includes('/guard/quick-handoff')) {
          void client.invalidateQueries({ queryKey: ['guard-grants'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
          void client.invalidateQueries({ queryKey: ['geofences'] })
        } else if (p.includes('/guard/logs')) {
          void client.invalidateQueries({ queryKey: ['guard-logs'] })
        } else if (p.includes('/guard')) {
          void client.invalidateQueries({ queryKey: ['guard'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
        } else if (p.includes('/contacts')) {
          void client.invalidateQueries({ queryKey: ['contacts'] })
        } else if (p.includes('/geofences') || p.includes('/location')) {
          void client.invalidateQueries({ queryKey: ['geofences'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
          void client.invalidateQueries({ queryKey: ['live-context'] })
        } else if (p.includes('/devices')) {
          void client.invalidateQueries({ queryKey: ['devices'] })
          void client.invalidateQueries({ queryKey: ['dashboard'] })
        } else if (p.includes('/alerts')) {
          void client.invalidateQueries({ queryKey: ['alerts'] })
        } else if (p.includes('/preferences') || p.includes('/me')) {
          void client.invalidateQueries({ queryKey: ['me'] })
          void client.invalidateQueries({ queryKey: ['prefs'] })
        } else {
          void client.invalidateQueries({ queryKey: ['dashboard'] })
          void client.invalidateQueries({ queryKey: ['alerts'] })
        }
        return
      }
      if (payload.type === 'security_alert' || payload.type === 'admin_alert') {
        void client.invalidateQueries({ queryKey: ['alerts'] })
        void client.invalidateQueries({ queryKey: ['dashboard'] })
        void client.invalidateQueries({ queryKey: ['guard-incidents'] })
        void client.invalidateQueries({ queryKey: ['admin-overview'] })
        void notifyDevice(payload.title ?? 'ZolGuard Security Alert', payload.description ?? 'New security activity recorded.')
        const title = (payload.title ?? '').toLowerCase()
        const isPassiveOrStealth =
          Boolean(payload.extra?.stealth) ||
          payload.extra?.alarm_triggered === false ||
          title.includes('duress') ||
          title.includes('non-owner face detected') ||
          title.includes('screen recording saved') ||
          title.includes('new device')
        const isSecurityError = payload.severity === 'critical' || payload.severity === 'high'
        if (isSecurityError && !isPassiveOrStealth && prefs.data?.lockdown_on_security_error !== false && guard.data?.configured) {
          sessionStorage.removeItem('sentinel_guard_unlocked')
          setLockReason(`SECURITY ERROR LOCKDOWN: ${payload.title ?? 'Critical security error detected'}`)
          setLocked(true)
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
    sessionStorage.removeItem('sentinel_guard_unlocked')
    sessionStorage.removeItem('zolguard_session_pin')
    void stopNativeBackgroundService()
    clearSession()
    client.clear()
    navigate('/login', { replace: true })
  }

  if (needsSecurityVerification && me.data) {
    return (
      <SecurityVerificationGate
        email={me.data.email}
        emailVerified={Boolean(me.data.email_verified)}
        phoneVerified={Boolean(me.data.phone_verified)}
        initialPhone={me.data.verified_phone || me.data.phone || ''}
        onSignOut={signOut}
      />
    )
  }

  const isGuestRestricted = Boolean(handoffSession || guestSession)
  const visibleNav = isGuestRestricted
    ? userNav.filter(([, , path]) => path === '/app' || path === '/app/live' || path === '/app/safety' || path === '/app/assistant')
    : userNav

  return (
    <div className="min-h-screen bg-ink">
      <QuickHandoffModal
        open={handoffOpen}
        onClose={() => setHandoffOpen(false)}
        onFaceFailedLock={(reason) => {
          sessionStorage.removeItem('sentinel_guard_unlocked')
          setLockReason(reason)
          setLocked(true)
          void notifyDevice('ZolGuard Guest Verification Lock', reason)
          void client.invalidateQueries({ queryKey: ['guard-incidents'] })
          void client.invalidateQueries({ queryKey: ['guard-logs'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
        }}
        onStarted={(session) => {
          sessionStorage.setItem('sentinel_handoff_session', JSON.stringify(session))
          sessionStorage.setItem('sentinel_access_log_id', String(session.logId))
          sessionStorage.setItem('sentinel_access_actor', session.actor)
          setHandoffSession(session)
          setGuestSession({ actor: session.actor, logId: session.logId })
          void client.invalidateQueries({ queryKey: ['guard'] })
          void client.invalidateQueries({ queryKey: ['guard-grants'] })
          void client.invalidateQueries({ queryKey: ['guard-map-status'] })
          void client.invalidateQueries({ queryKey: ['guard-logs'] })
          void client.invalidateQueries({ queryKey: ['alerts'] })
          if (['/app/guard', '/app/evidence', '/app/settings', '/admin'].some((p) => location.pathname.startsWith(p))) {
            navigate('/app')
          }
        }}
      />

      <GuardLockOverlay
        open={locked}
        lockReason={lockReason}
        onCancel={
          pendingEndHandoff
            ? () => {
                setPendingEndHandoff(false)
                setLocked(false)
                setLockReason('')
              }
            : undefined
        }
        cancelLabel="Cancel — Keep Guest Pass Active"
        onUnlockAndHandoff={pendingEndHandoff ? undefined : () => setHandoffOpen(true)}
        onUnlocked={({ actor, result, logId, previousFailures }) => {
          if (pendingEndHandoff) {
            if (result !== 'owner') {
              // Reject ending Guest Pass if a guest PIN was entered instead of the Master Security PIN
              setLockReason('Only the Master Security PIN can terminate a Temporary Guest Pass and unlock protected vaults.')
              setLocked(true)
              return
            }
            setPendingEndHandoff(false)
            void endQuickHandoff('Temporary Guest Pass verified & terminated by Primary Holder.')
            sessionStorage.setItem('sentinel_guard_unlocked', '1')
            setLocked(false)
            setLockReason('')
            return
          }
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

      <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-slate-700/60 bg-ink/90 px-3 backdrop-blur-xl sm:px-6 lg:px-8">
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <Link to={inAdmin ? '/admin' : '/app'} className="shrink-0">
            <Logo />
          </Link>
          <span
            className={`hidden rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:inline-flex ${
              isGuestRestricted
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                : isAdmin
                  ? 'border-lime/50 bg-lime/10 text-lime'
                  : 'border-cyan/40 bg-cyan/10 text-cyan'
            }`}
          >
            {isGuestRestricted ? 'GUEST LIMITS ACTIVE' : isAdmin ? (inAdmin ? 'ADMIN CONSOLE' : 'ADMIN') : 'PRIMARY HOLDER'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-sm text-slate-300 sm:gap-2">
          <button
            type="button"
            onClick={async () => {
              if (refreshing) return
              setRefreshing(true)
              try {
                await client.invalidateQueries()
              } finally {
                window.setTimeout(() => setRefreshing(false), 450)
              }
            }}
            aria-label="Refresh workspace"
            title="Refresh live alerts & evidence"
            className="flex items-center gap-1 rounded-md border border-cyan/30 bg-cyan/10 p-2 text-xs font-semibold text-cyan hover:bg-cyan/20 sm:px-2.5 sm:py-1.5"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {isAdmin && !isGuestRestricted && (
            <Link
              to={inAdmin ? '/app' : '/admin'}
              className="flex items-center gap-1.5 rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1.5 text-xs font-semibold text-lime hover:bg-lime/20"
            >
              <Shield size={14} />
              <span className="hidden sm:inline">{inAdmin ? 'User Workspace' : 'Admin Console'}</span>
            </Link>
          )}
          {!isGuestRestricted && (
            <button
              type="button"
              onClick={() => setHandoffOpen(true)}
              title="Issue Temporary Guest Pass"
              className="flex items-center gap-1.5 rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1.5 text-xs font-semibold text-lime hover:bg-lime/20"
            >
              <UserPlus size={14} />
              <span className="hidden sm:inline">Guest Pass</span>
            </button>
          )}
          {guard.data?.configured && (
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('sentinel_guard_unlocked')
                sessionStorage.removeItem('zolguard_session_pin')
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
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-56 shrink-0 flex-col justify-between border-r border-slate-700/60 p-4 md:flex">
          <div>
            <p className="mb-2 px-3 text-[10px] font-semibold tracking-widest text-slate-500">
              {isGuestRestricted ? 'GUEST ACCESS ONLY' : 'HOLDER WORKSPACE'}
            </p>
            {visibleNav.map(([Icon, label, path]) => (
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
                <span className="flex-1">{label}</span>
                {path === '/app/updates' && hasNewApk && (
                  <span className="h-2 w-2 rounded-full bg-lime" title="Update available" />
                )}
              </NavLink>
            ))}

            {isAdmin && !isGuestRestricted && (
              <div className="mt-5 border-t border-slate-700/60 pt-4">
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
            <p className="truncate font-medium text-white">{user?.full_name || 'ZolGuard Account'}</p>
            <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 pb-28 sm:p-6 sm:pb-28 lg:p-8 lg:pb-8">
          {guard.data && !guard.data.configured && !location.pathname.startsWith('/app/guard') && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan/40 bg-cyan/10 px-4 py-3 text-xs text-cyan">
              <span>
                <strong>Quick Security Initialization:</strong> Configure your Master Security PIN once to enable Lock-on-Open, Intruder Evidence Capture, Perimeter GPS Lock &amp; Guest Pass.
              </span>
              <Link to="/app/guard" className="rounded bg-cyan px-3 py-1.5 font-semibold text-ink hover:opacity-90">
                Configure Master PIN
              </Link>
            </div>
          )}
          {handoffSession ? (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-lime/45 bg-lime/10 px-4 py-3 text-xs text-lime">
              <span className="flex items-center gap-2">
                <Clock size={15} className="shrink-0" />
                <span>
                  <strong>TEMPORARY GUEST PASS ACTIVE</strong> · {handoffSession.actor} ·{' '}
                  <strong>
                    {String(Math.floor(handoffSecondsLeft / 60)).padStart(2, '0')}:
                    {String(handoffSecondsLeft % 60).padStart(2, '0')}
                  </strong>{' '}
                  remaining — face verification active, GPS perimeter locked &amp; primary settings restricted.
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  if (guard.data?.configured) {
                    setPendingEndHandoff(true)
                    setLockReason('Enter your Master Security PIN to revoke the Temporary Guest Pass and secure this device.')
                    setLocked(true)
                  } else {
                    void endQuickHandoff('Temporary Guest Pass ended by Primary Holder — access & map permissions revoked.')
                  }
                }}
                className="rounded bg-lime px-3 py-1.5 font-bold text-ink hover:opacity-90"
              >
                Revoke &amp; Lock Now
              </button>
            </div>
          ) : guestSession ? (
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
          ) : null}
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
          {isGuestRestricted &&
          ['/app/guard', '/app/evidence', '/app/threats', '/app/contacts', '/app/updates', '/app/settings', '/admin'].some((p) =>
            location.pathname.startsWith(p),
          ) ? (
            <div className="glass mx-auto mt-10 max-w-lg rounded-2xl p-8 text-center space-y-4">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-coral/15 text-coral">
                <Lock size={28} />
              </div>
              <h2 className="text-xl font-bold text-white">Restricted Primary Holder Vault</h2>
              <p className="text-sm text-slate-400">
                Device Guard, Evidence &amp; Map, Contacts, Threats, and Settings are strictly restricted during{' '}
                <strong>{handoffSession ? 'Temporary Guest Pass' : 'Accessed Guest Session'}</strong> so guests cannot alter security policies, read alerts, or delete evidence.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (handoffSession) {
                    if (guard.data?.configured) {
                      setPendingEndHandoff(true)
                      setLockReason('Enter your Master Security PIN to revoke Guest Pass and unlock protected vaults.')
                      setLocked(true)
                    } else {
                      void endQuickHandoff('Ended Temporary Guest Pass to access Primary Holder controls — verify Master PIN.')
                    }
                  } else {
                    sessionStorage.removeItem('sentinel_guard_unlocked')
                    sessionStorage.removeItem('sentinel_access_log_id')
                    sessionStorage.removeItem('sentinel_access_actor')
                    setGuestSession(null)
                    setLockReason('Guest session ended — enter your Master Security PIN to restore Primary Holder access.')
                    setLocked(true)
                  }
                }}
                className="rounded-xl bg-cyan px-5 py-2.5 text-sm font-semibold text-ink hover:opacity-90"
              >
                Exit Guest Session &amp; Verify Master PIN
              </button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-700/60 bg-ink/95 px-2 pb-[max(.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-xl md:hidden"
      >
        <div className="flex gap-1 overflow-x-auto pb-1">
          {visibleNav.map(([Icon, label, path]) => (
            <NavLink key={path} to={path} end={path === '/app'} className={({ isActive }) => itemClass(isActive)}>
              <Icon size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
          {isAdmin && !isGuestRestricted && (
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
