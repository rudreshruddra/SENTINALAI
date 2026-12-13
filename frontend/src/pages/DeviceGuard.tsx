import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Eye,
  KeyRound,
  Lock,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Video,
  Volume2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { FaceCapture } from '../components/FaceCapture'
import { EMPTY_ISSUE_FILTER, IssueSearchBar, matchesIssueFilter, type IssueFilterState } from '../components/IssueSearchBar'
import { OwnerFaceEnrollModal } from '../components/OwnerFaceEnrollModal'
import { PowerOffShieldCard } from '../components/PowerOffShieldCard'
import { SecureImage } from '../components/SecureImage'
import { TrustDeviceOtpModal, isNewDeviceOtpRequiredError } from '../components/TrustDeviceOtpModal'
import { API_ORIGIN, api, apiError, fetchAccessLogFaceBlobUrl, fetchEvidenceBlobUrl } from '../lib/api'
import {
  ALARM_SOUND_OPTIONS,
  previewAlarmSound,
  setConfiguredAlarmEnabled,
  setConfiguredAlarmSound,
  type AlarmSoundId,
} from '../lib/alarm'
import { verifyDualLockIfActive } from '../lib/biometric'
import { formatLocalDateTime, formatLocalTime } from '../lib/time'
import {
  disableAndroidScreenRecording,
  getNativeBackgroundStatus,
  isAndroidNativeApp,
  loadPersistentShieldPrefs,
  requestAndroidBatteryExemption,
  requestAndroidScreenRecording,
  requestAndroidUsageAccess,
  requestNativeRuntimePermissions,
  saveAndApplyShieldPrefs,
  syncNativeBackgroundService,
  testNativeScreenRecordingNow,
  triggerNativeBackgroundCaptureNow,
  type PersistentShieldPrefs,
} from '../lib/backgroundShield'

type BiometricAngleMeta = {
  index: number
  label: string
  pose: string
  liveness_verified: boolean
  landmark_engine: string
  enrolled_at: string
  url: string
}

type GuardConfig = {
  configured: boolean
  duress_configured?: boolean
  owner_face_path?: string
  enrolled_angles_count?: number
  biometric_lock_enabled?: boolean
  alarm_sound?: AlarmSoundId
  stealth_non_owner?: boolean
  biometric_vault?: {
    angles: BiometricAngleMeta[]
    angles_count: number
    has_3d_landmarks: boolean
    hardware_keystore_bound: boolean
    last_enrolled_at: string | null
    media_persisted: boolean
    owner_face_path: string
  }
  enabled: boolean
  photo_after: number
  video_after: number
  alarm_after: number
  video_seconds: number
  alarm_enabled: boolean
  email_alerts: boolean
  lock_on_open: boolean
  lock_on_move: boolean
  move_range_meters: number
  anchor_lat: string
  anchor_lon: string
  anchor_accuracy?: number
  anchor_label?: string
  anchor_updated_at?: string | null
  screen_record_enabled?: boolean
  failed_streak: number
  grants: number
}

type AccessGrant = {
  id: number
  name: string
  relationship: string
  face_path?: string
  active: boolean
  expires_at: string | null
  last_used_at: string | null
  created_at: string
}

type SafetyMember = {
  id: number
  name: string
  relationship: string
  face_path?: string
}

type Incident = {
  id: number
  kind: 'photo' | 'video' | 'attempt'
  attempts: number
  has_evidence: boolean
  content_type: string
  device_label: string
  latitude: string
  longitude: string
  alarm_triggered: boolean
  reviewed: boolean
  created_at: string
}

type AccessLog = {
  id: number
  grant_id: number | null
  actor: string
  outcome: 'owner' | 'granted' | 'denied'
  device_label: string
  has_face: boolean
  enrolled_face_path: string
  actions: { at: string; page: string; action: string }[]
  ended_at: string | null
  created_at: string
}

export function DeviceGuard() {
  const client = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await api.get<{ has_local_password?: boolean }>('/me')).data })
  const guard = useQuery({ queryKey: ['guard'], queryFn: async () => (await api.get<GuardConfig>('/guard')).data })
  const grants = useQuery({ queryKey: ['guard-grants'], queryFn: async () => (await api.get<AccessGrant[]>('/guard/grants')).data })
  const incidents = useQuery({ queryKey: ['guard-incidents'], queryFn: async () => (await api.get<Incident[]>('/guard/incidents')).data, refetchInterval: 15000 })
  const logs = useQuery({ queryKey: ['guard-logs'], queryFn: async () => (await api.get<AccessLog[]>('/guard/access-logs')).data, refetchInterval: 20000 })
  const safetyCircle = useQuery({ queryKey: ['contacts'], queryFn: async () => (await api.get<SafetyMember[]>('/contacts')).data })

  const [pinPassword, setPinPassword] = useState('')
  const [ownerPin, setOwnerPin] = useState('')
  const [pinNotice, setPinNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [duressPassword, setDuressPassword] = useState('')
  const [duressPin, setDuressPin] = useState('')
  const [disablePassword, setDisablePassword] = useState('')
  const [anchorLabel, setAnchorLabel] = useState('Safe Anchor')
  const [trackingGps, setTrackingGps] = useState(false)
  const [shieldPrefs, setShieldPrefs] = useState<PersistentShieldPrefs>(() => loadPersistentShieldPrefs())
  const [bgStatus, setBgStatus] = useState<{
    native: boolean
    running: boolean
    ignoringBatteryOptimizations: boolean
    hasUsageAccess: boolean
    screenCaptureActive: boolean
  }>({
    native: isAndroidNativeApp(),
    running: false,
    ignoringBatteryOptimizations: true,
    hasUsageAccess: false,
    screenCaptureActive: false,
  })

  useEffect(() => {
    void getNativeBackgroundStatus().then((st) => {
      setBgStatus({
        native: st.native,
        running: st.running,
        ignoringBatteryOptimizations: st.ignoringBatteryOptimizations,
        hasUsageAccess: st.hasUsageAccess,
        screenCaptureActive: Boolean(st.screenCaptureActive),
      })
    })
  }, [])

  const updatePersistentShield = async (patch: Partial<PersistentShieldPrefs>) => {
    if (bgStatus.native && (patch.alwaysOnEnabled || patch.liveAppMonitor)) {
      await requestNativeRuntimePermissions()
    }
    const next = await saveAndApplyShieldPrefs(patch)
    setShieldPrefs(next)
    const st = await getNativeBackgroundStatus()
    setBgStatus({
      native: st.native,
      running: st.running,
      ignoringBatteryOptimizations: st.ignoringBatteryOptimizations,
      hasUsageAccess: st.hasUsageAccess,
      screenCaptureActive: Boolean(st.screenCaptureActive),
    })
    setFeedback({
      kind: 'ok',
      text: 'Persistent 24/7 protection settings saved permanently — stays ON until you disable it.',
    })
  }

  const toggleNonOwnerScreenRecording = async (enable: boolean) => {
    if (!enable) {
      const dual = await verifyDualLockIfActive(guard.data?.biometric_lock_enabled, 'Verify Biometrics to disable unauthorized screen recording')
      if (!dual.allowed) {
        setFeedback({ kind: 'err', text: dual.error || 'Fingerprint required to disable Screen Recording.' })
        return
      }
    }
    if (enable) {
      if (bgStatus.native) {
        const granted = await requestAndroidScreenRecording()
        if (!granted) {
          setFeedback({
            kind: 'err',
            text: 'Tap "Start now" on the Android Screen Recording pop-up to authorize unauthorized-session video capture.',
          })
          return
        }
      }
      await updatePersistentShield({ screenRecordEnabled: true })
      if (draft) {
        saveSettings.mutate({ ...draft, screen_record_enabled: true })
      }
    } else {
      await disableAndroidScreenRecording()
      setShieldPrefs((p) => ({ ...p, screenRecordEnabled: false }))
      const st = await getNativeBackgroundStatus()
      setBgStatus((prev) => ({ ...prev, screenCaptureActive: Boolean(st.screenCaptureActive) }))
      if (draft) {
        saveSettings.mutate({ ...draft, screen_record_enabled: false })
      }
    }
  }
  const [draft, setDraft] = useState<GuardConfig | null>(null)
  const [grantForm, setGrantForm] = useState({ name: '', relationship: '', pin: '', expires_hours: '', face_path: '' })
  const [grantFaceFile, setGrantFaceFile] = useState<File | null>(null)
  const [grantFacePreview, setGrantFacePreview] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [preview, setPreview] = useState<{ title: string; kind: 'photo' | 'video'; meta: string; url: string } | null>(null)
  const [incidentFilter, setIncidentFilter] = useState<IssueFilterState>(EMPTY_ISSUE_FILTER)
  const [logFilter, setLogFilter] = useState<IssueFilterState>(EMPTY_ISSUE_FILTER)
  const [enroll5Open, setEnroll5Open] = useState(false)
  const [trustModalOpen, setTrustModalOpen] = useState(false)

  useEffect(() => {
    if (guard.data) {
      setDraft(guard.data)
      if (guard.data.anchor_label) setAnchorLabel(guard.data.anchor_label)
      if (guard.data.screen_record_enabled && !shieldPrefs.screenRecordEnabled) {
        void saveAndApplyShieldPrefs({ screenRecordEnabled: true }).then(setShieldPrefs)
      }
    }
  }, [guard.data, shieldPrefs.screenRecordEnabled])

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url)
    }
  }, [preview])

  const setPinMutation = useMutation({
    mutationFn: async () => {
      setPinNotice(null)
      const dual = await verifyDualLockIfActive(guard.data?.biometric_lock_enabled, 'Verify Biometrics to modify Master Security PIN')
      if (!dual.allowed) throw new Error(dual.error || 'Fingerprint required.')
      const cred = pinPassword.trim()
      return api.post('/guard/pin', {
        password: cred || undefined,
        current_pin: /^\d{4,8}$/.test(cred) ? cred : undefined,
        pin: ownerPin,
      })
    },
    onSuccess: () => {
      setPinPassword('')
      setOwnerPin('')
      sessionStorage.removeItem('sentinel_guard_unlocked')
      sessionStorage.removeItem('zolguard_session_pin')
      const msg = 'Master Security PIN updated! Locking once so you can verify your new PIN across ZolGuard.'
      setPinNotice({ kind: 'ok', text: msg })
      setFeedback({ kind: 'ok', text: msg })
      void client.invalidateQueries({ queryKey: ['guard'] })
      window.dispatchEvent(
        new CustomEvent('sentinel:lock-now', {
          detail: { reason: 'Master Security PIN updated! Enter your NEW Master PIN to unlock and apply across the app.' },
        }),
      )
    },
    onError: (err) => {
      const msg = err instanceof Error && !('response' in err) ? err.message : apiError(err, 'Could not save Master Security PIN.')
      setPinNotice({ kind: 'err', text: msg })
      setFeedback({ kind: 'err', text: msg })
    },
  })

  const setDuressMutation = useMutation({
    mutationFn: () => {
      return api.post('/guard/duress-pin', {
        password: duressPassword,
        pin: duressPin,
      })
    },
    onSuccess: () => {
      setDuressPassword('')
      setDuressPin('')
      setFeedback({ kind: 'ok', text: 'Duress Trap PIN armed. Entering it unlocks a silent decoy while sending GPS + camera evidence.' })
      void client.invalidateQueries({ queryKey: ['guard'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: apiError(err, 'Could not save Duress Trap PIN.') }),
  })

  const disableDuressMutation = useMutation({
    mutationFn: () => api.post('/guard/duress-pin/disable', { password: duressPassword }),
    onSuccess: () => {
      setDuressPassword('')
      setDuressPin('')
      setFeedback({ kind: 'ok', text: 'Duress Trap PIN disabled. Only your single Master Security PIN now unlocks as Owner.' })
      void client.invalidateQueries({ queryKey: ['guard'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: apiError(err, 'Enter your account password to disable Duress PIN.') }),
  })

  const uploadOwnerFace = useMutation({
    mutationFn: async (file: File) => {
      const dual = await verifyDualLockIfActive(guard.data?.biometric_lock_enabled, 'Verify Biometrics to update Primary Biometric Identity')
      if (!dual.allowed) throw new Error(dual.error || 'Fingerprint required.')
      let activePin = sessionStorage.getItem('zolguard_session_pin') || ''
      if (guard.data?.configured && !activePin) {
        const entered = window.prompt('Enter your active Master Security PIN to authorize saving your Primary Face:')
        if (!entered) throw new Error('Master Security PIN is required before updating Primary Biometric Photo.')
        activePin = entered.trim()
      }
      const fd = new FormData()
      fd.append('file', file)
      const headers: Record<string, string> = {}
      if (activePin) headers['x-master-pin'] = activePin
      return api.post('/guard/owner-face', fd, { headers })
    },
    onSuccess: () => {
      setFeedback({ kind: 'ok', text: 'Primary Biometric Identity locked with your active Master Security PIN.' })
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['me'] })
    },
    onError: (err) => {
      if (isNewDeviceOtpRequiredError(err)) {
        setTrustModalOpen(true)
        return
      }
      setFeedback({ kind: 'err', text: err instanceof Error && !('response' in err) ? err.message : apiError(err, 'Could not save Primary Biometric face.') })
    },
  })

  const saveSettings = useMutation({
    mutationFn: async (next: GuardConfig & { password?: string }) => {
      if (guard.data?.enabled && !next.enabled) {
        const dual = await verifyDualLockIfActive(guard.data?.biometric_lock_enabled, 'Confirm Fingerprint to turn OFF Device Guard')
        if (!dual.allowed) throw new Error(dual.error || 'Fingerprint required to turn OFF Device Guard.')
      }
      const cred = (next.password || '').trim()
      return api.put('/guard/settings', {
        enabled: next.enabled,
        photo_after: next.photo_after,
        video_after: next.video_after,
        alarm_after: next.alarm_after,
        video_seconds: next.video_seconds,
        alarm_enabled: next.alarm_enabled,
        email_alerts: next.email_alerts,
        lock_on_open: next.lock_on_open,
        lock_on_move: next.lock_on_move,
        move_range_meters: next.move_range_meters,
        screen_record_enabled: Boolean(next.screen_record_enabled ?? shieldPrefs.screenRecordEnabled),
        biometric_lock_enabled: Boolean(next.biometric_lock_enabled),
        alarm_sound: next.alarm_sound || 'classic_siren',
        stealth_non_owner: next.stealth_non_owner ?? true,
        password: cred || undefined,
        master_pin: /^\d{4,8}$/.test(cred) ? cred : undefined,
      })
    },
    onSuccess: (_res, next) => {
      setConfiguredAlarmEnabled(next.alarm_enabled)
      setConfiguredAlarmSound(next.alarm_sound || 'classic_siren')
      setDisablePassword('')
      void syncNativeBackgroundService()
      setFeedback({ kind: 'ok', text: 'Device Guard protection rules saved permanently (active until you change them).' })
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: err instanceof Error && !('response' in err) ? err.message : apiError(err, 'Could not update Device Guard settings.') }),
  })

  const setAnchor = () => {
    setFeedback(null)
    if (!('geolocation' in navigator)) {
      setFeedback({ kind: 'err', text: 'GPS location is not supported on this browser or device.' })
      return
    }
    setTrackingGps(true)
    const savePos = (pos: GeolocationPosition) => {
      void api
        .post('/guard/anchor', {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_meters: Math.round(pos.coords.accuracy || 0),
          label: anchorLabel.trim() || 'Safe Anchor',
        })
        .then(() => {
          setFeedback({
            kind: 'ok',
            text: `GPS Safe Anchor '${anchorLabel.trim() || 'Safe Anchor'}' saved (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}, ±${Math.round(pos.coords.accuracy || 0)}m).`,
          })
          void client.invalidateQueries({ queryKey: ['guard'] })
          void client.invalidateQueries({ queryKey: ['live-context'] })
        })
        .catch((err) => setFeedback({ kind: 'err', text: apiError(err, 'Could not save anchor location.') }))
        .finally(() => setTrackingGps(false))
    }

    navigator.geolocation.getCurrentPosition(
      savePos,
      () => {
        // Fallback to network/Wi-Fi accuracy if high-accuracy GPS times out on desktop
        navigator.geolocation.getCurrentPosition(
          savePos,
          () => {
            setTrackingGps(false)
            setFeedback({ kind: 'err', text: 'Could not read GPS location. Allow Location permission in browser/device settings and retry.' })
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
        )
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    )
  }

  const addGrant = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ id: number; name: string }>('/guard/grants', {
        name: grantForm.name.trim(),
        relationship: grantForm.relationship.trim(),
        pin: grantForm.pin.trim(),
        expires_hours: grantForm.expires_hours ? Number(grantForm.expires_hours) : null,
        face_path: grantForm.face_path || '',
      })
      if (grantFaceFile) {
        const fd = new FormData()
        fd.append('file', grantFaceFile)
        await api.post(`/guard/grants/${data.id}/face`, fd)
      }
      return data
    },
    onSuccess: (data) => {
      setGrantForm({ name: '', relationship: '', pin: '', expires_hours: '', face_path: '' })
      setGrantFaceFile(null)
      setGrantFacePreview(null)
      setFeedback({ kind: 'ok', text: `Access granted to ${data.name}. Their live face and personal PIN are saved.` })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
    },
    onError: (err) => {
      setGrantFaceFile(null)
      setGrantFacePreview(null)
      setGrantForm((prev) => ({ ...prev, face_path: '' }))
      setFeedback({ kind: 'err', text: apiError(err, 'Could not create access grant.') })
    },
  })

  const handleGrantSubmit = () => {
    setFeedback(null)
    if (grantForm.name.trim().length < 2) {
      setFeedback({ kind: 'err', text: 'Enter the person’s full name (at least 2 characters).' })
      return
    }
    if (!/^\d{4,8}$/.test(grantForm.pin.trim())) {
      setFeedback({ kind: 'err', text: 'Enter a 4 to 8 digit personal PIN for this person.' })
      return
    }
    if (!grantFaceFile && !grantForm.face_path) {
      setFeedback({ kind: 'err', text: 'Assign a live face photo (capture now or pick from Safety Circle) before granting access.' })
      return
    }
    addGrant.mutate()
  }

  const revokeGrant = useMutation({
    mutationFn: (id: number) => api.delete(`/guard/grants/${id}`),
    onMutate: async (id: number) => {
      await client.cancelQueries({ queryKey: ['guard-grants'] })
      const prev = client.getQueryData<AccessGrant[]>(['guard-grants'])
      client.setQueryData<AccessGrant[]>(['guard-grants'], (old) =>
        (old || []).map((g) => (g.id === id ? { ...g, active: false } : g)),
      )
      return { prev }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['guard-grants'], ctx.prev)
    },
    onSuccess: () => {
      setAnchorLabel('')
      setFeedback({ kind: 'ok', text: 'Access revoked and saved venue/location cleared.' })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['guard'] })
    },
  })

  const [editingGrant, setEditingGrant] = useState<{ id: number; name: string; relationship: string; expires_hours: string } | null>(null)

  const updateGrant = useMutation({
    mutationFn: (payload: { id: number; name: string; relationship: string; expires_hours: string }) =>
      api.put(`/guard/grants/${payload.id}`, {
        name: payload.name.trim(),
        relationship: payload.relationship.trim(),
        expires_hours: payload.expires_hours ? Number(payload.expires_hours) : null,
      }),
    onSuccess: () => {
      setEditingGrant(null)
      setFeedback({ kind: 'ok', text: 'Person details and venue name saved.' })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['geofences'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: apiError(err, 'Could not save person details.') }),
  })

  const reactivateGrant = useMutation({
    mutationFn: (id: number) => api.post(`/guard/grants/${id}/reactivate`),
    onSuccess: () => {
      setFeedback({ kind: 'ok', text: 'Access restored! Person is now ACTIVE again.' })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['guard'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: apiError(err, 'Could not restore access.') }),
  })

  const purgeGrant = useMutation({
    mutationFn: (id: number) => api.delete(`/guard/grants/${id}/purge`),
    onMutate: async (id: number) => {
      await client.cancelQueries({ queryKey: ['guard-grants'] })
      const prev = client.getQueryData<AccessGrant[]>(['guard-grants'])
      client.setQueryData<AccessGrant[]>(['guard-grants'], (old) => (old || []).filter((g) => g.id !== id))
      return { prev }
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['guard-grants'], ctx.prev)
      setFeedback({ kind: 'err', text: apiError(err, 'Could not delete person record.') })
    },
    onSuccess: () => {
      setFeedback({ kind: 'ok', text: 'Person record and associated venue permanently deleted.' })
      void client.invalidateQueries({ queryKey: ['guard-grants'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['guard'] })
    },
  })

  const [pinningPerson, setPinningPerson] = useState<string | null>(null)

  const pinVenueForGrant = (personName: string) => {
    if (!('geolocation' in navigator)) {
      setFeedback({ kind: 'err', text: 'GPS location is not supported in this browser.' })
      return
    }
    setPinningPerson(personName)
    setFeedback({ kind: 'ok', text: `Pinning current GPS venue for ${personName}...` })

    const saveVenuePos = async (pos: GeolocationPosition) => {
      try {
        const range = draft?.move_range_meters || 200
        await api.post('/guard/anchor', {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_meters: Math.round(pos.coords.accuracy || 0),
          label: personName,
        })
        await api.post('/geofences', {
          name: personName,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          radius_meters: range,
          enabled: true,
        })
        setFeedback({
          kind: 'ok',
          text: `Pinned live GPS venue (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)} · ${range}m) for ${personName}. View it in Evidence & Map or Live Protection.`,
        })
        void client.invalidateQueries({ queryKey: ['guard'] })
        void client.invalidateQueries({ queryKey: ['guard-map-status'] })
        void client.invalidateQueries({ queryKey: ['geofences'] })
        void client.invalidateQueries({ queryKey: ['live-context'] })
      } catch (err) {
        setFeedback({ kind: 'err', text: apiError(err, 'Could not save venue for this person.') })
      } finally {
        setPinningPerson(null)
      }
    }

    navigator.geolocation.getCurrentPosition(
      saveVenuePos,
      () => {
        navigator.geolocation.getCurrentPosition(
          saveVenuePos,
          () => {
            setPinningPerson(null)
            setFeedback({ kind: 'err', text: 'Allow Location permission in your browser/device settings to pin a GPS venue.' })
          },
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
        )
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    )
  }

  const deleteAnchor = useMutation({
    mutationFn: () => api.delete('/guard/anchor'),
    onSuccess: () => {
      setAnchorLabel('')
      setFeedback({ kind: 'ok', text: 'Saved GPS anchor and its mapped boundary were deleted.' })
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['live-context'] })
    },
    onError: (err) => setFeedback({ kind: 'err', text: apiError(err, 'Could not delete GPS anchor.') }),
  })

  const reviewIncident = useMutation({
    mutationFn: (id: number) => api.post(`/guard/incidents/${id}/review`),
    onMutate: async (id: number) => {
      await client.cancelQueries({ queryKey: ['guard-incidents'] })
      const prev = client.getQueryData<Incident[]>(['guard-incidents'])
      client.setQueryData<Incident[]>(['guard-incidents'], (old) =>
        (old || []).map((item) => (item.id === id ? { ...item, reviewed: true } : item)),
      )
      return { prev }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['guard-incidents'], ctx.prev)
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['guard-incidents'] }),
  })

  const deleteIncident = useMutation({
    mutationFn: (id: number) => api.delete(`/guard/incidents/${id}`),
    onMutate: async (id: number) => {
      await client.cancelQueries({ queryKey: ['guard-incidents'] })
      const prev = client.getQueryData<Incident[]>(['guard-incidents'])
      client.setQueryData<Incident[]>(['guard-incidents'], (old) => (old || []).filter((item) => item.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['guard-incidents'], ctx.prev)
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['guard-incidents'] }),
  })

  const openEvidence = async (incident: Incident) => {
    try {
      const url = await fetchEvidenceBlobUrl(incident.id)
      if (preview?.url) URL.revokeObjectURL(preview.url)
      setPreview({
        title: `${incident.kind === 'video' ? 'Intruder Short Video' : 'Intruder Photo'} — Attempt #${incident.attempts}`,
        kind: incident.kind === 'video' ? 'video' : 'photo',
        meta: `Captured ${formatLocalDateTime(incident.created_at)} on ${incident.device_label || 'device'}${
          incident.latitude ? ` · GPS ${incident.latitude}, ${incident.longitude}` : ''
        }`,
        url,
      })
    } catch (err) {
      setFeedback({ kind: 'err', text: apiError(err, 'Could not load evidence file.') })
    }
  }

  const openLogFace = async (log: AccessLog) => {
    try {
      const url = await fetchAccessLogFaceBlobUrl(log.id)
      if (preview?.url) URL.revokeObjectURL(preview.url)
      setPreview({
        title: `Live Unlock Face — ${log.actor}`,
        kind: 'photo',
        meta: `Captured at unlock on ${formatLocalDateTime(log.created_at)} (${log.device_label || 'device'})`,
        url,
      })
    } catch (err) {
      setFeedback({ kind: 'err', text: apiError(err, 'Could not load unlock face snapshot.') })
    }
  }

  if (!draft) return <p className="text-slate-400">Loading Device Guard...</p>

  const turningOff = Boolean(guard.data?.enabled && !draft.enabled)

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">INTRUDER PROTECTION</p>
          <h1 className="mt-1 text-3xl font-semibold">Device Guard &amp; Access Control</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
            Only you and people you explicitly grant a PIN can unlock this device. Repeated unauthorised attempts capture a front-camera photo, record a short video, sound a siren alarm, and email both you and the administrator.
          </p>
        </div>
        {draft.configured && (
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem('sentinel_guard_unlocked')
              window.dispatchEvent(new Event('sentinel:lock-now'))
            }}
            className="flex items-center gap-2 rounded-md bg-cyan px-4 py-2.5 text-sm font-semibold text-ink shadow-glow"
          >
            <Lock size={16} /> Lock &amp; Test Guard Now
          </button>
        )}
      </header>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-lg border p-3.5 text-sm ${
            feedback.kind === 'ok' ? 'border-lime/40 bg-lime/10 text-lime' : 'border-coral/40 bg-coral/10 text-coral'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.kind === 'ok' ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Owner PIN + Escalation Rules */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="glass rounded-xl p-5">
          <div className="flex items-center gap-2">
            <KeyRound className="text-cyan" size={19} />
            <h2 className="font-semibold">{draft.configured ? 'Update Master Security PIN' : 'Step 1: Set Master Security PIN'}</h2>
          </div>
          <p className="mt-1.5 text-xs leading-5 text-slate-400">
            Your 4–8 digit Master Security PIN applies everywhere across ZolGuard (Sign-In, Lock Screen, Biometric Profile, Guest Pass &amp; Settings).{' '}
            {draft.configured
              ? 'Verify with your current Master PIN or account password.'
              : me.data?.has_local_password === false
                ? 'Signed in with Google — choose a 4–8 digit Master PIN below and tap Save Master PIN.'
                : 'Verify with your account password.'}
          </p>
          <div className="mt-4 space-y-3">
            {(draft.configured || me.data?.has_local_password !== false) && (
              <input
                type="password"
                placeholder={draft.configured ? 'Current Master PIN or Account Password' : 'Account password'}
                value={pinPassword}
                onChange={(e) => setPinPassword(e.target.value)}
              />
            )}
            <input
              inputMode="numeric"
              maxLength={8}
              placeholder="New Master PIN (4–8 digits)"
              value={ownerPin}
              onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
            />
            <button
              type="button"
              disabled={((draft.configured || me.data?.has_local_password !== false) && !pinPassword) || ownerPin.length < 4 || setPinMutation.isPending}
              onClick={() => setPinMutation.mutate()}
              className="rounded-md bg-cyan px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50"
            >
              {setPinMutation.isPending ? 'Saving...' : draft.configured ? 'Update Master PIN' : 'Save Master PIN'}
            </button>
            {pinNotice && (
              <p className={`rounded-md border px-3 py-2 text-xs ${pinNotice.kind === 'ok' ? 'border-lime/40 bg-lime/10 text-lime' : 'border-coral/40 bg-coral/10 text-coral'}`}>
                {pinNotice.text}
              </p>
            )}

            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-300">PRIMARY BIOMETRIC IDENTITY VAULT</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-lime/35 bg-lime/10 px-2 py-0.5 text-[10px] font-semibold text-lime">
                    {guard.data?.enrolled_angles_count || 0} / 8 angles
                  </span>
                  {guard.data?.biometric_vault?.has_3d_landmarks && (
                    <span className="rounded-full border border-cyan/35 bg-cyan/10 px-2 py-0.5 text-[10px] font-semibold text-cyan">
                      3D Mesh Verified
                    </span>
                  )}
                  {guard.data?.biometric_vault?.hardware_keystore_bound && (
                    <span className="rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      Keystore Bound
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-1 mb-2.5 text-[11px] text-slate-400">
                Uses on-device 3D MediaPipe Facial Landmarks + Anti-Spoof Liveness stored persistently in PostgreSQL Vault so bright backlighting &amp; server restarts never lose your profile.
              </p>

              {(guard.data?.biometric_vault?.angles?.length ?? 0) > 0 && (
                <div className="mb-3 rounded-lg border border-cyan/25 bg-black/30 p-2.5">
                  <div className="mb-2 flex items-center justify-between text-[10px] text-slate-400">
                    <span className="font-semibold uppercase tracking-wider text-cyan">Enrolled Biometric Angles</span>
                    {guard.data?.biometric_vault?.last_enrolled_at && (
                      <span>Saved {formatLocalDateTime(guard.data.biometric_vault.last_enrolled_at)}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {guard.data!.biometric_vault!.angles.slice(0, 5).map((ang) => (
                      <div key={ang.index} className="rounded-md border border-white/10 bg-black/40 p-1 text-center">
                        <SecureImage
                          src={`${API_ORIGIN}${ang.url}`}
                          alt={ang.label}
                          className="mx-auto h-12 w-full rounded object-cover"
                          fallback={
                            <div className="grid h-12 w-full place-items-center rounded bg-white/5 text-[9px] text-slate-400">
                              Saved ✓
                            </div>
                          }
                        />
                        <p className="mt-1 truncate text-[9px] font-semibold text-white">{ang.label}</p>
                        {ang.pose && <p className="truncate text-[8px] text-lime">{ang.pose}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mb-3">
                <button
                  type="button"
                  onClick={async () => {
                    const dual = await verifyDualLockIfActive(guard.data?.biometric_lock_enabled, 'Verify Biometrics to re-scan Primary Biometric Identity')
                    if (!dual.allowed) {
                      setFeedback({ kind: 'err', text: dual.error || 'Biometric confirmation required.' })
                      return
                    }
                    setEnroll5Open(true)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-cyan px-3.5 py-2 text-xs font-bold text-ink"
                >
                  <ShieldCheck size={14} /> Launch 5-Angle 3D Biometric Scan
                </button>
              </div>
              <FaceCapture
                previewUrl={draft.owner_face_path ? `${API_ORIGIN}${draft.owner_face_path}` : null}
                onCapture={(file) => uploadOwnerFace.mutate(file)}
                label="Quick Single Photo Update"
              />
            </div>

            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-lime">NEW: DURESS TRAP PIN (SILENT BEACON)</p>
                {draft.duress_configured && (
                  <span className="rounded-full bg-lime/15 px-2 py-0.5 text-[10px] font-semibold text-lime">ACTIVE</span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-4 text-slate-400">
                If coerced to unlock, entering this separate PIN opens a silent decoy screen with no alarm while emailing live GPS + front-camera photo to Admins.
              </p>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                <input
                  type="password"
                  placeholder="Account password"
                  value={duressPassword}
                  onChange={(e) => setDuressPassword(e.target.value)}
                />
                <input
                  inputMode="numeric"
                  maxLength={8}
                  placeholder="Duress PIN (4–8 digits)"
                  value={duressPin}
                  onChange={(e) => setDuressPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                />
                <button
                  type="button"
                  disabled={!duressPassword || duressPin.length < 4 || setDuressMutation.isPending}
                  onClick={() => setDuressMutation.mutate()}
                  className="rounded-md border border-lime/50 bg-lime/10 px-3 py-2 text-xs font-semibold text-lime disabled:opacity-50"
                >
                  {setDuressMutation.isPending ? 'Saving...' : 'Save Duress PIN'}
                </button>
              </div>
              {draft.duress_configured && (
                <button
                  type="button"
                  disabled={!duressPassword || disableDuressMutation.isPending}
                  onClick={() => disableDuressMutation.mutate()}
                  className="mt-2 rounded-md border border-coral/40 bg-coral/10 px-3 py-1.5 text-[11px] font-semibold text-coral disabled:opacity-50"
                >
                  {disableDuressMutation.isPending ? 'Disabling...' : 'Disable Duress PIN (enter Account password above)'}
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="glass rounded-xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className={draft.enabled ? 'text-lime' : 'text-slate-400'} size={19} />
              <h2 className="font-semibold">Escalation &amp; Alarm Rules</h2>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                draft.enabled ? 'bg-lime/15 text-lime' : 'bg-white/10 text-slate-400'
              }`}
            >
              {draft.enabled ? 'ARMED' : 'DISARMED'}
            </span>
          </div>

          <div className="mt-4 space-y-3 text-sm">
            <label className="flex items-center justify-between rounded-md bg-white/[.04] p-3">
              <span>Arm Device Guard</span>
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              />
            </label>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block text-slate-300">
                Photo after wrong PINs
                <input
                  type="number"
                  min={1}
                  max={10}
                  className="mt-1"
                  value={draft.photo_after}
                  onChange={(e) => setDraft({ ...draft, photo_after: Number(e.target.value) })}
                />
              </label>
              <label className="block text-slate-300">
                Video after wrong PINs
                <input
                  type="number"
                  min={1}
                  max={15}
                  className="mt-1"
                  value={draft.video_after}
                  onChange={(e) => setDraft({ ...draft, video_after: Number(e.target.value) })}
                />
              </label>
              <label className="block text-slate-300">
                Alarm after wrong PINs
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="mt-1"
                  value={draft.alarm_after}
                  onChange={(e) => setDraft({ ...draft, alarm_after: Number(e.target.value) })}
                />
              </label>
              <label className="block text-slate-300">
                Video length (seconds)
                <input
                  type="number"
                  min={3}
                  max={20}
                  className="mt-1"
                  value={draft.video_seconds}
                  onChange={(e) => setDraft({ ...draft, video_seconds: Number(e.target.value) })}
                />
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-3 text-xs">
              <label className="flex items-center justify-between gap-2 rounded-md bg-white/[.04] p-2.5">
                <span>Buzz siren on threat</span>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={draft.alarm_enabled}
                  onChange={(e) => setDraft({ ...draft, alarm_enabled: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-md bg-white/[.04] p-2.5">
                <span>Email alerts</span>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={draft.email_alerts}
                  onChange={(e) => setDraft({ ...draft, email_alerts: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-md bg-white/[.04] p-2.5">
                <span>Lock on open</span>
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={draft.lock_on_open}
                  onChange={(e) => setDraft({ ...draft, lock_on_open: e.target.checked })}
                />
              </label>
            </div>

            <div className="rounded-lg border border-cyan/25 bg-black/25 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-white">Buzz Alarm Sound Profile</p>
                  <p className="text-[11px] text-slate-400">
                    Choose which alarm sound plays when wrong-PIN or perimeter lockouts fire.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => previewAlarmSound((draft.alarm_sound as AlarmSoundId) || 'classic_siren')}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan/40 bg-cyan/10 px-2.5 py-1 text-[11px] font-semibold text-cyan hover:bg-cyan/20"
                >
                  <Volume2 size={13} /> Test Sound
                </button>
              </div>
              <select
                value={draft.alarm_sound || 'classic_siren'}
                onChange={(e) => setDraft({ ...draft, alarm_sound: e.target.value as AlarmSoundId })}
                className="w-full rounded-md border border-white/15 bg-ink px-3 py-2 text-xs text-white"
              >
                {ALARM_SOUND_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} — {opt.description}
                  </option>
                ))}
              </select>

              <label className="flex items-center justify-between gap-3 rounded-md bg-white/[.04] p-2.5">
                <span>
                  <strong className="text-lime">Stealth Capture (Silent Non-Owner Threat Mode)</strong>
                  <small className="block text-[11px] text-slate-400">
                    When an unrecognized face appears, silently save photos &amp; Unknown Folders without sounding an alarm so intruders don&apos;t realize they were caught.
                  </small>
                </span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={draft.stealth_non_owner ?? true}
                  onChange={(e) => setDraft({ ...draft, stealth_non_owner: e.target.checked })}
                />
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 rounded-lg border border-lime/25 bg-lime/[.05] p-3 text-xs">
              <span>
                <strong className="text-lime">Dual-Lock (Master PIN + Live Fingerprint)</strong>
                <small className="mt-0.5 block text-[11px] text-slate-400">
                  Even if someone learns your Master Security PIN, require your bound hardware Fingerprint before Primary unlock completes.
                </small>
              </span>
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={Boolean(draft.biometric_lock_enabled)}
                onChange={(e) => setDraft({ ...draft, biometric_lock_enabled: e.target.checked })}
              />
            </label>

            <div className="rounded-lg border border-cyan/25 bg-cyan/5 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-200">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={draft.lock_on_move}
                    onChange={(e) => {
                      const checked = e.target.checked
                      setDraft({ ...draft, lock_on_move: checked })
                      if (checked && !draft.anchor_lat && !draft.anchor_lon) {
                        setAnchor()
                      }
                    }}
                  />
                  Lock device if moved to another place
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-400">Range (m):</span>
                  <input
                    type="number"
                    min={25}
                    max={50000}
                    className="w-24"
                    value={draft.move_range_meters}
                    onChange={(e) => setDraft({ ...draft, move_range_meters: Number(e.target.value) })}
                  />
                </div>
              </div>
              <div className="space-y-2 text-[11px] text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Assign active person to location"
                    value={(grants.data || []).some((g) => g.active && g.name === anchorLabel) ? anchorLabel : ''}
                    onChange={(e) => {
                      if (e.target.value) setAnchorLabel(e.target.value)
                    }}
                    className="max-w-[180px] py-1.5 text-xs"
                  >
                    <option value="">Select active person...</option>
                    {(grants.data || [])
                      .filter((g) => g.active)
                      .map((g) => (
                        <option key={g.id} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                  </select>
                  <input
                    placeholder="Or custom location label"
                    value={anchorLabel}
                    onChange={(e) => setAnchorLabel(e.target.value)}
                    className="max-w-[190px] py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={trackingGps}
                    onClick={setAnchor}
                    className="rounded border border-cyan/40 bg-cyan/10 px-3 py-1.5 font-semibold text-cyan hover:bg-cyan/20 disabled:opacity-50"
                  >
                    {trackingGps ? 'Reading GPS...' : 'Track GPS & Save Anchor'}
                  </button>
                </div>
                <label className="flex items-center justify-between gap-2 rounded-md border border-lime/25 bg-lime/5 px-2.5 py-2 text-xs text-slate-200">
                  <span>
                    <strong className="text-lime">Auto-track live GPS on intruder / unauthorized access</strong>
                    <span className="block text-[11px] text-slate-400">
                      Automatically captures &amp; updates live GPS whenever an unauthorized person fails PIN or biometric verification.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    checked={shieldPrefs.autoGpsOnIntruder}
                    onChange={(e) => void updatePersistentShield({ autoGpsOnIntruder: e.target.checked })}
                  />
                </label>
                {draft.anchor_lat && draft.anchor_lon ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2">
                    <p className="text-lime">
                      Saved <strong>{draft.anchor_label || 'Safe Anchor'}</strong>: {Number(draft.anchor_lat).toFixed(5)}, {Number(draft.anchor_lon).toFixed(5)}
                      {draft.anchor_accuracy ? ` (±${draft.anchor_accuracy}m)` : ''}{' '}
                      <a
                        href={`https://maps.google.com/?q=${draft.anchor_lat},${draft.anchor_lon}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-cyan underline"
                      >
                        View on Map
                      </a>
                    </p>
                    <button
                      type="button"
                      disabled={deleteAnchor.isPending}
                      onClick={() => deleteAnchor.mutate()}
                      className="rounded border border-coral/40 bg-coral/10 px-2.5 py-1 text-[11px] font-semibold text-coral hover:bg-coral/20 disabled:opacity-50"
                    >
                      {deleteAnchor.isPending ? 'Deleting...' : 'Delete Anchor'}
                    </button>
                  </div>
                ) : (
                  <p>No GPS anchor saved yet — select an active person or label and click Track GPS &amp; Save Anchor.</p>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-lime/30 bg-lime/5 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-lime">
                  24/7 Always-On Background Protection
                </p>
                <span className="rounded-full bg-lime/15 px-2 py-0.5 text-[10px] font-semibold text-lime">
                  {shieldPrefs.alwaysOnEnabled ? (bgStatus.running ? 'RUNNING 24/7' : 'SAVED PERMANENTLY') : 'PAUSED'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Once configured, your rules stay permanently saved until you change them. On Android, ZolGuard runs a persistent Foreground Protection Service so monitoring &amp; live GPS continue even when the app is closed.
              </p>
              <label className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2 text-xs text-slate-200">
                <span>Keep monitoring 24/7 even when ZolGuard app is closed</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={shieldPrefs.alwaysOnEnabled}
                  onChange={(e) => void updatePersistentShield({ alwaysOnEnabled: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2 text-xs text-slate-200">
                <span>Auto-resume protection automatically after phone restart</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={shieldPrefs.autoStartOnBoot}
                  onChange={(e) => void updatePersistentShield({ autoStartOnBoot: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2 text-xs text-slate-200">
                <span>
                  <strong className="text-cyan">Live Device Monitor (1-Min Face Check + Apps Used)</strong>
                  <span className="block text-[11px] text-slate-400">
                    Continuously checks camera every ~45–60s when unlocked (both inside ZolGuard and across all apps) and automatically groups repeat unrecognized faces into Subject 1..N folders with geotag details.
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={shieldPrefs.liveAppMonitor}
                  onChange={(e) => void updatePersistentShield({ liveAppMonitor: e.target.checked })}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2 text-xs text-slate-200">
                <span>
                  <strong className="text-white">Monitor Camera Lens</strong>
                  <span className="block text-[11px] text-slate-400">
                    Switch between Front (Selfie), Back (Rear), or alternating Front + Back background captures.
                  </span>
                </span>
                <select
                  aria-label="Monitor Camera Lens"
                  value={shieldPrefs.monitorCamera}
                  onChange={(e) =>
                    void updatePersistentShield({ monitorCamera: e.target.value as 'front' | 'back' | 'both' })
                  }
                  className="rounded-md border border-white/15 bg-ink px-2.5 py-1.5 text-xs text-cyan"
                >
                  <option value="front">Front Camera (Selfie)</option>
                  <option value="back">Back Camera (Rear)</option>
                  <option value="both">Both (Front + Back)</option>
                </select>
              </div>
              <label className="flex items-center justify-between gap-2 rounded-md bg-black/30 px-2.5 py-2 text-xs text-slate-200">
                <span>
                  <strong className="text-amber-300">Unauthorized Screen Recording (Saved in Subject Vault → Videos)</strong>
                  <span className="block text-[11px] text-slate-400">
                    Records screen activity ONLY when an unauthorized user is detected (never records the Primary Holder or granted guests). Stays ON permanently until you disable it.
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={shieldPrefs.screenRecordEnabled}
                  onChange={(e) => void toggleNonOwnerScreenRecording(e.target.checked)}
                />
              </label>
              {bgStatus.native && shieldPrefs.screenRecordEnabled && !bgStatus.screenCaptureActive && (
                <button
                  type="button"
                  onClick={() => void toggleNonOwnerScreenRecording(true)}
                  className="w-full rounded-md border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  Tap to Activate Screen Recording Permission (Required once per phone restart)
                </button>
              )}
              {bgStatus.native && (
                <div className="grid gap-2 sm:grid-cols-3 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const perms = await requestNativeRuntimePermissions()
                      setFeedback({
                        kind: perms.camera && perms.location ? 'ok' : 'err',
                        text: perms.camera
                          ? 'Native Camera, Location & Notification permissions granted for 24/7 guard.'
                          : 'Grant Camera & Location in Android system prompt so background captures work.',
                      })
                      await syncNativeBackgroundService()
                    }}
                    className="rounded-md border border-white/20 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10"
                  >
                    Grant Camera &amp; GPS
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await requestNativeRuntimePermissions()
                      await syncNativeBackgroundService()
                      const res = await triggerNativeBackgroundCaptureNow()
                      setFeedback({
                        kind: res.started ? 'ok' : 'err',
                        text: res.started
                          ? 'Background photo check triggered — non-owner frames save automatically to Folders & Evidence.'
                          : res.reason || 'Enable 24/7 protection & grant Camera permission first.',
                      })
                      window.setTimeout(() => {
                        void client.invalidateQueries({ queryKey: ['unknown-users'] })
                        void client.invalidateQueries({ queryKey: ['guard-incidents'] })
                      }, 3500)
                    }}
                    className="rounded-md border border-cyan/40 bg-cyan/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan hover:bg-cyan/20"
                  >
                    Run Live Photo Check
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await testNativeScreenRecordingNow()
                      setFeedback({
                        kind: res.started ? 'ok' : 'err',
                        text: res.started
                          ? 'Recording 5s screen clip now — check Evidence & Folders in ~8 seconds!'
                          : res.reason || 'Activate Screen Recording permission above first.',
                      })
                      window.setTimeout(() => {
                        void client.invalidateQueries({ queryKey: ['unknown-users'] })
                        void client.invalidateQueries({ queryKey: ['guard-incidents'] })
                      }, 8500)
                    }}
                    className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20"
                  >
                    Test Screen Record (5s)
                  </button>
                </div>
              )}
              {bgStatus.native && !bgStatus.hasUsageAccess && (
                <button
                  type="button"
                  onClick={() => void requestAndroidUsageAccess()}
                  className="w-full rounded-md border border-cyan/40 bg-cyan/15 px-3 py-2 text-xs font-semibold text-cyan hover:bg-cyan/25"
                >
                  Grant App Usage Access (Required to detect which apps are opened)
                </button>
              )}
              {bgStatus.native && !bgStatus.ignoringBatteryOptimizations && (
                <button
                  type="button"
                  onClick={() => void requestAndroidBatteryExemption()}
                  className="w-full rounded-md border border-lime/40 bg-lime/15 px-3 py-2 text-xs font-semibold text-lime hover:bg-lime/25"
                >
                  Allow Unrestricted Battery (Prevents Android from closing ZolGuard)
                </button>
              )}
            </div>

            {turningOff && (
              <input
                type="password"
                placeholder="Enter account password to disarm Device Guard"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
              />
            )}

            <button
              type="button"
              disabled={saveSettings.isPending || (turningOff && !disablePassword)}
              onClick={() => saveSettings.mutate({ ...draft, password: disablePassword || undefined })}
              className="rounded-md bg-lime px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50"
            >
              {saveSettings.isPending ? 'Saving...' : 'Save Guard Rules'}
            </button>
          </div>
        </section>
      </div>

      {/* Authorized Guests (Access Grants) */}
      <section className="glass rounded-xl p-5">
        <div className="flex items-center gap-2">
          <UserCheck className="text-cyan" size={19} />
          <h2 className="font-semibold">Authorized Guests (Device Access Grants)</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Assign a live face and personal PIN to anyone permitted to use your device. When they unlock, ZolGuard captures their face and logs every screen they open.
        </p>

        {safetyCircle.data && safetyCircle.data.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-semibold text-slate-400">QUICK-FILL FROM SAFETY CIRCLE</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {safetyCircle.data.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => {
                    setGrantForm((prev) => ({
                      ...prev,
                      name: member.name,
                      relationship: member.relationship,
                      face_path: member.face_path || '',
                    }))
                    setGrantFaceFile(null)
                    setGrantFacePreview(member.face_path ? `${API_ORIGIN}${member.face_path}` : null)
                  }}
                  className="flex items-center gap-2 rounded-full border border-cyan/35 bg-cyan/10 px-3 py-1 text-xs text-cyan hover:bg-cyan/20"
                >
                  {member.face_path && (
                    <SecureImage src={member.face_path} alt={member.name} className="h-5 w-5 rounded-full object-cover" />
                  )}
                  <span>{member.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <input
            placeholder="Person's name"
            value={grantForm.name}
            onChange={(e) => setGrantForm({ ...grantForm, name: e.target.value })}
          />
          <input
            placeholder="Relationship (e.g. Family)"
            value={grantForm.relationship}
            onChange={(e) => setGrantForm({ ...grantForm, relationship: e.target.value })}
          />
          <input
            inputMode="numeric"
            maxLength={8}
            placeholder="Personal PIN (4–8 digits)"
            value={grantForm.pin}
            onChange={(e) => setGrantForm({ ...grantForm, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })}
          />
          <input
            type="number"
            min={1}
            placeholder="Expires in hours (optional)"
            value={grantForm.expires_hours}
            onChange={(e) => setGrantForm({ ...grantForm, expires_hours: e.target.value })}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white/[.03] p-3">
          <FaceCapture
            previewUrl={grantFacePreview}
            onCapture={(file, url) => {
              setGrantFaceFile(file)
              setGrantFacePreview(url)
              setGrantForm((prev) => ({ ...prev, face_path: '' }))
            }}
            label="Capture live face"
          />
          <button
            type="button"
            disabled={addGrant.isPending}
            onClick={handleGrantSubmit}
            className="flex items-center justify-center gap-1.5 rounded-md bg-cyan px-4 py-2.5 text-sm font-semibold text-ink disabled:opacity-50"
          >
            <Plus size={16} /> {addGrant.isPending ? 'Granting access...' : 'Grant Access'}
          </button>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {grants.data?.length ? (
            grants.data.map((g) => {
              const isEditing = editingGrant?.id === g.id
              return (
                <div key={g.id} className="rounded-xl border border-white/10 bg-white/[.04] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {g.face_path ? (
                        <SecureImage
                          src={g.face_path}
                          alt={g.name}
                          className="h-11 w-11 shrink-0 rounded-full border border-lime/50 object-cover"
                          fallback={
                            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-slate-300">
                              <UserCheck size={18} />
                            </span>
                          }
                        />
                      ) : (
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 text-slate-300">
                          <UserCheck size={18} />
                        </span>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-white">{g.name}</p>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${g.active ? 'bg-lime/15 text-lime' : 'bg-white/10 text-slate-400'}`}>
                            {g.active ? 'ACTIVE' : 'REVOKED'}
                          </span>
                          {g.active && guard.data?.anchor_lat && guard.data?.anchor_label === g.name && (
                            <a
                              href={`https://www.openstreetmap.org/?mlat=${guard.data.anchor_lat}&mlon=${guard.data.anchor_lon}#map=16/${guard.data.anchor_lat}/${guard.data.anchor_lon}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-cyan/40 bg-cyan/15 px-2 py-0.5 text-[10px] font-semibold text-cyan hover:bg-cyan/25"
                            >
                              <MapPin size={10} /> Venue pinned · {guard.data.move_range_meters}m
                            </a>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {g.relationship || 'Guest'} · {g.last_used_at ? `Last used ${formatLocalDateTime(g.last_used_at)}` : 'Never used'}
                          {g.expires_at ? ` · Expires ${formatLocalDateTime(g.expires_at)}` : ''}
                        </p>
                      </div>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2 rounded-lg border border-cyan/30 bg-black/30 p-3">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          value={editingGrant.name}
                          onChange={(e) => setEditingGrant({ ...editingGrant, name: e.target.value })}
                          placeholder="Person / Venue name"
                          className="text-xs"
                        />
                        <input
                          value={editingGrant.relationship}
                          onChange={(e) => setEditingGrant({ ...editingGrant, relationship: e.target.value })}
                          placeholder="Relationship / Venue role"
                          className="text-xs"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={720}
                          value={editingGrant.expires_hours}
                          onChange={(e) => setEditingGrant({ ...editingGrant, expires_hours: e.target.value })}
                          placeholder="Extend hours (0 = no expiry)"
                          className="w-48 text-xs"
                        />
                        <button
                          type="button"
                          disabled={!editingGrant.name.trim() || updateGrant.isPending}
                          onClick={() => updateGrant.mutate(editingGrant)}
                          className="inline-flex items-center gap-1 rounded-md bg-lime px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-50"
                        >
                          <Save size={13} /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGrant(null)}
                          className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                        >
                          <X size={13} /> Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5">
                      <button
                        type="button"
                        onClick={() => setEditingGrant({ id: g.id, name: g.name, relationship: g.relationship || '', expires_hours: '' })}
                        className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                      >
                        <Pencil size={12} /> Edit / Save
                      </button>
                      {g.active ? (
                        <>
                          <button
                            type="button"
                            disabled={pinningPerson === g.name}
                            onClick={() => pinVenueForGrant(g.name)}
                            className="inline-flex items-center gap-1 rounded-md border border-cyan/40 bg-cyan/10 px-2.5 py-1 text-[11px] font-medium text-cyan hover:bg-cyan/20 disabled:opacity-50"
                          >
                            <MapPin size={12} /> {pinningPerson === g.name ? 'Pinning GPS...' : 'Pin GPS Venue'}
                          </button>
                          <button
                            type="button"
                            disabled={revokeGrant.isPending}
                            onClick={() => revokeGrant.mutate(g.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-coral/40 bg-coral/10 px-2.5 py-1 text-[11px] font-medium text-coral hover:bg-coral/20"
                          >
                            <Lock size={12} /> Revoke
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={reactivateGrant.isPending}
                          onClick={() => reactivateGrant.mutate(g.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-lime/40 bg-lime/10 px-2.5 py-1 text-[11px] font-medium text-lime hover:bg-lime/20"
                        >
                          <RotateCcw size={12} /> Restore Access
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={purgeGrant.isPending}
                        onClick={() => purgeGrant.mutate(g.id)}
                        className="ml-auto inline-flex items-center gap-1 rounded-md border border-coral/35 px-2.5 py-1 text-[11px] font-medium text-coral hover:bg-coral/15"
                        title="Permanently delete this record and clear any saved venue"
                      >
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  )}
                </div>
              )
            })
          ) : (
            <p className="text-sm text-slate-500">No one else has access yet — only your owner PIN can unlock this device.</p>
          )}
        </div>
      </section>

      {/* Intruder Evidence Gallery */}
      <section className="glass rounded-xl p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="text-coral" size={19} />
            <h2 className="font-semibold">Captured Intruder Evidence</h2>
          </div>
          <span className="text-xs text-slate-400">{incidents.data?.length ?? 0} record(s)</span>
        </div>

        <div className="mt-3">
          <IssueSearchBar
            value={incidentFilter}
            onChange={setIncidentFilter}
            placeholder="Search intruder proof, device, date, or time..."
            totalCount={incidents.data?.length ?? 0}
            filteredCount={(incidents.data || []).filter((inc) => matchesIssueFilter(inc.created_at, [inc.kind, inc.device_label, inc.attempts, inc.alarm_triggered ? 'alarm' : ''], incidentFilter)).length}
          />
        </div>

        <div className="mt-4 space-y-3">
          {(incidents.data || []).filter((inc) => matchesIssueFilter(inc.created_at, [inc.kind, inc.device_label, inc.attempts, inc.alarm_triggered ? 'alarm' : ''], incidentFilter)).length ? (
            (incidents.data || [])
              .filter((inc) => matchesIssueFilter(inc.created_at, [inc.kind, inc.device_label, inc.attempts, inc.alarm_triggered ? 'alarm' : ''], incidentFilter))
              .map((inc) => (
              <article key={inc.id} className={`flex flex-wrap items-center justify-between gap-4 rounded-lg bg-white/[.04] p-4 ${inc.reviewed ? 'opacity-65' : ''}`}>
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-10 w-10 place-items-center rounded-lg bg-coral/15 text-coral">
                    {inc.kind === 'video' ? <Video size={19} /> : <Camera size={19} />}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">
                        {inc.kind === 'video' ? 'Intruder Short Video' : 'Intruder Photo Snapshot'}
                      </p>
                      <span className="rounded-full bg-coral/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-coral">
                        {inc.attempts} failed attempts
                      </span>
                      {inc.alarm_triggered && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-lime/15 px-2 py-0.5 text-[10px] font-semibold text-lime">
                          <Volume2 size={11} /> Alarm triggered
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {inc.device_label || 'Device'} · {formatLocalDateTime(inc.created_at)}
                      {inc.latitude && inc.longitude ? ` · GPS ${Number(inc.latitude).toFixed(4)}, ${Number(inc.longitude).toFixed(4)}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {inc.has_evidence && (
                    <button
                      type="button"
                      onClick={() => void openEvidence(inc)}
                      className="flex items-center gap-1.5 rounded-md bg-cyan px-3 py-1.5 text-xs font-semibold text-ink"
                    >
                      <Eye size={14} /> View {inc.kind}
                    </button>
                  )}
                  {!inc.reviewed && (
                    <button
                      type="button"
                      onClick={() => reviewIncident.mutate(inc.id)}
                      className="rounded-md border border-lime/40 px-2.5 py-1.5 text-xs text-lime"
                    >
                      Mark reviewed
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Delete incident"
                    onClick={() => deleteIncident.mutate(inc.id)}
                    className="p-1.5 text-coral hover:bg-coral/10 rounded"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </article>
            ))
          ) : (
            <p className="text-sm text-slate-500">No intruder photos or videos have been recorded yet.</p>
          )}
        </div>
      </section>

      {/* Access & Activity Audit Log */}
      <section className="glass rounded-xl p-5">
        <h2 className="font-semibold">Recent Unlock &amp; Granted Activity Log</h2>
        <p className="mt-1 text-xs text-slate-400">
          Records who unlocked the device, their live face snapshot, and every screen or action they performed while granted access.
        </p>
        <div className="mt-3">
          <IssueSearchBar
            value={logFilter}
            onChange={setLogFilter}
            placeholder="Search actor, outcome, action, date, or time..."
            totalCount={logs.data?.length ?? 0}
            filteredCount={(logs.data || []).filter((log) => matchesIssueFilter(log.created_at, [log.actor, log.outcome, log.device_label, ...(log.actions || []).map((a) => `${a.page} ${a.action}`)], logFilter)).length}
          />
        </div>
        <div className="mt-4 space-y-3">
          {(logs.data || []).filter((log) => matchesIssueFilter(log.created_at, [log.actor, log.outcome, log.device_label, ...(log.actions || []).map((a) => `${a.page} ${a.action}`)], logFilter)).length ? (
            (logs.data || [])
              .filter((log) => matchesIssueFilter(log.created_at, [log.actor, log.outcome, log.device_label, ...(log.actions || []).map((a) => `${a.page} ${a.action}`)], logFilter))
              .slice(0, 30)
              .map((log) => (
              <div key={log.id} className="rounded-lg bg-white/[.03] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {log.enrolled_face_path && (
                      <SecureImage src={log.enrolled_face_path} alt={log.actor} className="h-8 w-8 rounded-full border border-cyan/50 object-cover" />
                    )}
                    <span
                      className={`h-2 w-2 rounded-full ${
                        log.outcome === 'denied' ? 'bg-coral' : log.outcome === 'granted' ? 'bg-cyan' : 'bg-lime'
                      }`}
                    />
                    <span className="font-semibold text-white">{log.actor}</span>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase text-slate-300">{log.outcome}</span>
                    <span className="text-slate-400">· {log.device_label}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {log.has_face && (
                      <button
                        type="button"
                        onClick={() => void openLogFace(log)}
                        className="flex items-center gap-1 rounded border border-cyan/40 px-2 py-1 text-[11px] font-medium text-cyan hover:bg-cyan/10"
                      >
                        <Camera size={12} /> View unlock face
                      </button>
                    )}
                    <time className="text-slate-500">{formatLocalDateTime(log.created_at)}</time>
                  </div>
                </div>
                {log.actions && log.actions.length > 0 && (
                  <div className="mt-2.5 space-y-1 border-l border-cyan/30 pl-3 text-[11px] text-slate-300">
                    {log.actions.map((act, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span>{act.action}</span>
                        <time className="text-slate-500">{formatLocalTime(act.at)}</time>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          ) : (
            <p className="text-sm text-slate-500">No unlock activity recorded yet.</p>
          )}
        </div>
      </section>

      {/* Power-Off & Anti-Shutdown Shield */}
      <PowerOffShieldCard guardEnabled={Boolean(guard.data?.enabled)} />

      <OwnerFaceEnrollModal
        open={enroll5Open}
        guardConfigured={Boolean(guard.data?.configured)}
        onClose={() => setEnroll5Open(false)}
        onCompleted={(info) => {
          setFeedback({
            kind: 'ok',
            text: `Saved ${info.enrolled_angles_count} Primary Biometric angles with live motion anti-spoof verification.`,
          })
          void client.invalidateQueries({ queryKey: ['guard'] })
          void client.invalidateQueries({ queryKey: ['me'] })
        }}
      />

      <TrustDeviceOtpModal
        open={trustModalOpen}
        onClose={() => setTrustModalOpen(false)}
        onTrusted={() => setFeedback({ kind: 'ok', text: 'Device verified via Email OTP! Retry your biometric or profile update now.' })}
      />

      {/* Evidence Preview Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-5">
          <div className="glass w-full max-w-xl rounded-xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{preview.title}</h3>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(preview.url)
                  setPreview(null)
                }}
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="mt-4 overflow-hidden rounded-lg bg-black">
              {preview.kind === 'video' ? (
                <video src={preview.url} controls autoPlay className="max-h-[420px] w-full" />
              ) : (
                <img src={preview.url} alt={preview.title} className="max-h-[420px] w-full object-contain" />
              )}
            </div>
            <p className="mt-3 text-xs text-slate-400">{preview.meta}</p>
          </div>
        </div>
      )}
    </div>
  )
}
