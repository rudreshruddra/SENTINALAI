import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Camera, CheckCircle2, Fingerprint, KeyRound, LogOut, Plus, RefreshCw, Save, Shield, ShieldCheck, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { OwnerFaceEnrollModal } from '../components/OwnerFaceEnrollModal'
import { SecureImage, clearSecureMediaCache } from '../components/SecureImage'
import { TrustDeviceOtpModal, isNewDeviceOtpRequiredError } from '../components/TrustDeviceOtpModal'
import { api, apiError, clearSession, saveSession, type SessionUser } from '../lib/api'
import { clearLocalBiometric, enrollDeviceBiometric, getLocalBiometricState, verifyDualLockIfActive } from '../lib/biometric'

type Profile = { full_name:string; email:string; email_verified?:boolean; phone:string; phone_verified?:boolean; verified_phone?:string; location_label:string; avatar_path:string; avatar_persisted?:boolean; emergency_mode:boolean }
type Preferences = { push_enabled:boolean; email_enabled:boolean; sms_enabled:boolean; weekly_summary:boolean; lockdown_on_security_error:boolean }
type Device = { id:number; name:string; platform:string; status:string }

export function Settings() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [pwForm, setPwForm] = useState({ current_password: '', new_password: '' })
  const [pwStatus, setPwStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const changePw = useMutation({
    mutationFn: () => api.post<{ access_token: string; user: SessionUser }>('/auth/change-password', pwForm),
    onSuccess: ({ data }) => {
      saveSession(data.access_token, data.user)
      setPwForm({ current_password: '', new_password: '' })
      setPwStatus({ ok: true, text: 'Password updated. All other sessions were signed out.' })
    },
    onError: (err) => setPwStatus({ ok: false, text: apiError(err, 'Could not change password.') }),
  })
  const logoutAll = useMutation({
    mutationFn: () => api.post('/auth/logout-all'),
    onSuccess: () => {
      clearSession()
      client.clear()
      navigate('/login', { replace: true })
    },
  })
  const me = useQuery({ queryKey:['me'], queryFn:async () => (await api.get<Profile>('/me')).data })
  const preferences = useQuery({ queryKey:['prefs'], queryFn:async () => (await api.get<Preferences>('/preferences/notifications')).data })
  const devices = useQuery({ queryKey:['devices'], queryFn:async () => (await api.get<Device[]>('/devices')).data })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [device, setDevice] = useState({name:'',platform:'Android'})
  const [profileSaved, setProfileSaved] = useState(false)
  const [profileErr, setProfileErr] = useState('')
  const [avatarSaved, setAvatarSaved] = useState(false)
  const [avatarErr, setAvatarErr] = useState('')
  const [localAvatarPreview, setLocalAvatarPreview] = useState('')
  const [enroll5Open, setEnroll5Open] = useState(false)
  const [trustModalOpen, setTrustModalOpen] = useState(false)
  const [bioMsg, setBioMsg] = useState('')
  const [bioBusy, setBioBusy] = useState(false)
  const [bioLocal, setBioLocal] = useState<{ supported: boolean; hasLocalCredential: boolean; mode: string }>({
    supported: false,
    hasLocalCredential: false,
    mode: 'none',
  })
  const bioStatusQuery = useQuery({
    queryKey: ['biometric-status'],
    queryFn: async () => (await api.get<{ enrolled_devices: number; biometric_lock_enabled: boolean }>('/auth/biometric/status')).data,
  })
  const guardQuery = useQuery({
    queryKey: ['guard'],
    queryFn: async () => (await api.get<{ configured?: boolean; enrolled_angles_count?: number; biometric_lock_enabled?: boolean }>('/guard')).data,
  })
  useEffect(() => {
    void getLocalBiometricState().then(setBioLocal)
  }, [])
  useEffect(() => { if (me.data) setProfile(me.data) }, [me.data])
  const profileSave = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('Profile not loaded yet.')
      const dual = await verifyDualLockIfActive(guardQuery.data?.biometric_lock_enabled, 'Verify Biometrics to update Primary Holder Profile')
      if (!dual.allowed) throw new Error(dual.error || 'Fingerprint required.')
      return api.put('/me', {
        full_name: (profile.full_name || '').trim(),
        phone: (profile.phone || '').trim(),
        location_label: (profile.location_label || '').trim(),
        emergency_mode: Boolean(profile.emergency_mode),
      })
    },
    onSuccess: () => {
      setProfileErr('')
      setProfileSaved(true)
      void client.invalidateQueries({ queryKey: ['me'] })
      window.setTimeout(() => setProfileSaved(false), 3500)
    },
    onError: (err) => {
      setProfileSaved(false)
      if (isNewDeviceOtpRequiredError(err)) {
        setTrustModalOpen(true)
        return
      }
      setProfileErr(err instanceof Error && !('response' in err) ? err.message : apiError(err, 'Could not save profile.'))
    },
  })
  const preferenceSave = useMutation({ mutationFn:(next:Preferences) => api.put('/preferences/notifications', next), onSuccess:() => client.invalidateQueries({queryKey:['prefs']}) })
  const deviceAdd = useMutation({ mutationFn:() => api.post('/devices', device), onSuccess:() => { client.invalidateQueries({queryKey:['devices']}); setDevice({name:'',platform:'Android'}) } })
  const deviceRemove = useMutation({ mutationFn:(id:number) => api.delete(`/devices/${id}`), onSuccess:() => client.invalidateQueries({queryKey:['devices']}) })
  const avatarUpload = useMutation({
    mutationFn: async ({ file, pin }: { file: File; pin?: string }) => {
      setAvatarErr('')
      const preview = URL.createObjectURL(file)
      setLocalAvatarPreview(preview)
      const dual = await verifyDualLockIfActive(guardQuery.data?.biometric_lock_enabled, 'Verify Biometrics to replace Primary Biometric Photo')
      if (!dual.allowed) throw new Error(dual.error || 'Fingerprint required.')
      const activePin = (pin || sessionStorage.getItem('zolguard_session_pin') || '').trim()
      if (guardQuery.data?.configured && !activePin) {
        throw new Error('Enter your active Master Security PIN to authorize saving your Primary Face.')
      }
      const form = new FormData(); form.append('file', file)
      const headers: Record<string, string> = {}
      if (activePin) headers['x-master-pin'] = activePin
      const { data } = await api.post<{ avatar_path: string; enrolled_angles_count: number }>('/me/avatar', form, { headers })
      if (activePin) sessionStorage.setItem('zolguard_session_pin', activePin)
      return data
    },
    onSuccess:(data) => {
      setAvatarErr('')
      setProfileErr('')
      clearSecureMediaCache()
      if (data?.avatar_path) {
        setProfile((prev) => (prev ? { ...prev, avatar_path: data.avatar_path, avatar_persisted: true } : prev))
      }
      setAvatarSaved(true)
      void client.invalidateQueries({queryKey:['me']})
      void client.invalidateQueries({queryKey:['guard']})
      window.setTimeout(() => setAvatarSaved(false), 6000)
    },
    onError: (err) => {
      setLocalAvatarPreview('')
      const status = (err as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403) {
        sessionStorage.removeItem('zolguard_session_pin')
      }
      if (isNewDeviceOtpRequiredError(err)) {
        setTrustModalOpen(true)
        return
      }
      const msg = err instanceof Error && !('response' in err) ? err.message : apiError(err, 'Could not upload face photo.')
      setAvatarErr(msg)
      setProfileErr(msg)
    },
  })
  if (!profile || !preferences.data) return <p className="text-slate-400">Loading your preferences...</p>
  const toggle = (key:keyof Preferences) => preferenceSave.mutate({...preferences.data, [key]:!preferences.data[key]})
  const handleEnableFingerprint = async () => {
    setBioBusy(true)
    setBioMsg('')
    const res = await enrollDeviceBiometric()
    if (res.ok) {
      setBioMsg('Hardware Fingerprint / Passkey Sign-In is now bound to this device!')
      await getLocalBiometricState().then(setBioLocal)
      void client.invalidateQueries({ queryKey: ['biometric-status'] })
    } else {
      setBioMsg(res.error || 'Could not enable Fingerprint.')
    }
    setBioBusy(false)
  }
  const handleRevokeFingerprint = async () => {
    setBioBusy(true)
    await clearLocalBiometric()
    await getLocalBiometricState().then(setBioLocal)
    void client.invalidateQueries({ queryKey: ['biometric-status'] })
    setBioMsg('Fingerprint key removed from this device.')
    setBioBusy(false)
  }
  return <div className="mx-auto max-w-5xl"><p className="text-sm font-semibold text-cyan">PERSONAL PROTECTION</p><h1 className="mt-1 text-3xl font-semibold">Settings</h1><div className="mt-7 grid gap-5 lg:grid-cols-2"><section className="glass rounded-lg p-5"><h2 className="font-semibold">Profile and recovery</h2><div className="mt-5 flex flex-wrap items-center gap-4"><AvatarCapture avatar={localAvatarPreview || (profile.avatar_persisted ? '/api/v1/me/avatar' : profile.avatar_path)} avatarPersisted={Boolean(profile.avatar_persisted || localAvatarPreview)} guardConfigured={Boolean(guardQuery.data?.configured)} uploading={avatarUpload.isPending} onCapture={async (file, pin) => { await avatarUpload.mutateAsync({ file, pin }) }}/><div className="max-w-sm space-y-2"><p className="text-xs leading-5 text-slate-400">Your Primary Biometric Profile protects Admin controls and prevents false threats in low light or side angles.</p><div className="flex flex-wrap items-center gap-2"><button type="button" onClick={() => setEnroll5Open(true)} className="inline-flex items-center gap-1.5 rounded-md bg-cyan px-3 py-1.5 text-xs font-bold text-ink"><ShieldCheck size={14}/> {(guardQuery.data?.enrolled_angles_count || 0) >= 5 ? 'Retake 5-Angle Biometric Scan' : '5-Angle High-Security Scan'}</button><span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${(guardQuery.data?.enrolled_angles_count || 0) > 0 ? 'border-lime/35 bg-lime/10 text-lime' : 'border-amber-400/35 bg-amber-500/10 text-amber-200'}`}>{(guardQuery.data?.enrolled_angles_count || 0) > 0 ? `Saved in Vault (${guardQuery.data?.enrolled_angles_count} / 8 angles)` : 'Not enrolled yet'}</span><span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${profile.avatar_persisted || localAvatarPreview ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300' : 'border-amber-400/40 bg-amber-500/15 text-amber-200'}`}>{profile.avatar_persisted || localAvatarPreview ? 'Photo Saved in Account ✓' : 'Photo Missing — Tap Capture Once'}</span></div>{avatarUpload.isPending && <p className="text-xs font-medium text-cyan">Saving HD profile photo to persistent Vault...</p>}{avatarSaved && <p className="flex items-center gap-1 text-xs font-semibold text-lime"><CheckCircle2 size={13}/> Biometric profile photo saved permanently in Vault.</p>}{avatarErr && <p className="flex items-start gap-1 text-xs text-coral"><AlertCircle size={13} className="mt-0.5 shrink-0"/> {avatarErr}</p>}</div></div><div className="mt-4 flex flex-wrap gap-2 text-xs"><span className={`rounded-full border px-2.5 py-0.5 font-medium ${profile.email_verified ? 'border-lime/40 bg-lime/10 text-lime' : 'border-amber-400/40 bg-amber-500/10 text-amber-200'}`}>Email: {profile.email_verified ? 'Verified' : 'Unverified'}</span><span className={`rounded-full border px-2.5 py-0.5 font-medium ${profile.phone_verified ? 'border-lime/40 bg-lime/10 text-lime' : 'border-cyan/40 bg-cyan/10 text-cyan'}`}>Phone Link: {profile.phone_verified ? `Verified (${profile.verified_phone || profile.phone})` : 'Pending verification'}</span></div><div className="mt-4 grid gap-3"><input value={profile.full_name} onChange={e => setProfile({...profile,full_name:e.target.value})} placeholder="Name"/><input value={profile.phone} onChange={e => setProfile({...profile,phone:e.target.value})} placeholder="Phone number"/><input value={profile.location_label} onChange={e => setProfile({...profile,location_label:e.target.value})} placeholder="Home or recovery location label"/></div><label className="mt-4 flex items-center justify-between rounded-md bg-white/[.04] p-3 text-sm"><span>Emergency mode<small className="block text-slate-400">Prioritize contact and threat notices</small></span><input className="h-4 w-4" type="checkbox" checked={profile.emergency_mode} onChange={e => setProfile({...profile,emergency_mode:e.target.checked})}/></label><button onClick={() => profileSave.mutate()} disabled={profileSave.isPending} className={`mt-4 flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold text-ink disabled:opacity-60 ${profileSaved ? 'bg-lime' : 'bg-cyan'}`}>{profileSaved ? <><CheckCircle2 size={16}/> Saved profile</> : profileSave.isPending ? 'Saving...' : <><Save size={16}/> Save profile</>}</button>{profileSaved && <p className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-lime"><CheckCircle2 size={14}/> Profile changes saved to your account.</p>}{profileErr && <p className="mt-2.5 text-xs text-coral">{profileErr}</p>}{avatarSaved && <p className="mt-2 text-xs text-lime">Profile photo updated.</p>}</section><section className="glass rounded-lg p-5"><h2 className="font-semibold">Notification choices</h2><div className="mt-4 space-y-2">{([['push_enabled','Browser alerts'],['email_enabled','Email alerts'],['sms_enabled','SMS escalation'],['weekly_summary','Weekly security summary'],['lockdown_on_security_error','Lock device & sound buzz alarm on security error']] as [keyof Preferences,string][]).map(([key,label]) => <label key={key} className="flex items-center justify-between rounded-md bg-white/[.04] p-3 text-sm"><span>{label}</span><input className="h-4 w-4" type="checkbox" checked={preferences.data[key]} onChange={() => toggle(key)}/></label>)}</div></section></div><section className="glass mt-5 rounded-lg p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Fingerprint className="text-lime" size={20}/><div><h2 className="font-semibold">Hardware Fingerprint Sign-In &amp; Dual-Lock</h2><p className="text-xs text-slate-400">Bind this device’s real fingerprint sensor (Android KeyStore / Windows Hello) for instant sign-in and Primary Holder Dual-Lock verification.</p></div></div><span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${bioLocal.hasLocalCredential ? 'bg-lime/15 text-lime' : 'bg-white/10 text-slate-400'}`}>{bioLocal.hasLocalCredential ? 'BOUND ON THIS DEVICE' : bioLocal.supported ? 'READY TO BIND' : 'SENSOR UNAVAILABLE'}</span></div><div className="mt-4 flex flex-wrap items-center gap-3">{!bioLocal.hasLocalCredential ? <button type="button" disabled={bioBusy || !bioLocal.supported} onClick={() => void handleEnableFingerprint()} className="inline-flex items-center gap-2 rounded-md bg-lime px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"><Fingerprint size={15}/> {bioBusy ? 'Waiting for Fingerprint...' : 'Enable Fingerprint Sign-In'}</button> : <button type="button" disabled={bioBusy} onClick={() => void handleRevokeFingerprint()} className="inline-flex items-center gap-2 rounded-md border border-coral/40 bg-coral/10 px-4 py-2 text-xs font-semibold text-coral"><Trash2 size={14}/> Disable Fingerprint on This Device</button>}<span className="text-xs text-slate-400">Linked devices: <strong className="text-white">{bioStatusQuery.data?.enrolled_devices ?? 0}</strong></span></div>{bioMsg && <p className="mt-2.5 text-xs text-cyan">{bioMsg}</p>}</section><section className="glass mt-5 rounded-lg p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><KeyRound className="text-cyan" size={18}/><h2 className="font-semibold">Password &amp; Sessions</h2></div><button onClick={() => logoutAll.mutate()} className="flex items-center gap-1.5 rounded-md border border-coral/40 px-3 py-1.5 text-xs text-coral hover:bg-coral/10"><LogOut size={14}/> Sign out all devices</button></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><input type="password" placeholder="Current password" value={pwForm.current_password} onChange={e => setPwForm({...pwForm, current_password: e.target.value})}/><input type="password" placeholder="New strong password" value={pwForm.new_password} onChange={e => setPwForm({...pwForm, new_password: e.target.value})}/><button disabled={!pwForm.current_password || pwForm.new_password.length < 8 || changePw.isPending} onClick={() => changePw.mutate()} className="rounded-md bg-cyan px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50">{changePw.isPending ? 'Updating...' : 'Update password'}</button></div>{pwStatus && <p className={`mt-3 text-xs ${pwStatus.ok ? 'text-lime' : 'text-coral'}`}>{pwStatus.text}</p>}</section><section className="glass mt-5 rounded-lg p-5"><div className="flex items-center justify-between"><div><h2 className="font-semibold">Your devices</h2><p className="text-sm text-slate-400">Add or remove devices in your security workspace.</p></div><Shield className="text-lime"/></div><div className="mt-4 flex flex-wrap gap-2"><input className="max-w-xs" placeholder="Device name" value={device.name} onChange={e => setDevice({...device,name:e.target.value})}/><select value={device.platform} onChange={e => setDevice({...device,platform:e.target.value})} className="rounded-md border border-white/15 bg-ink px-3 text-sm"><option>Android</option><option>iOS</option><option>Windows</option><option>macOS</option><option>Linux</option></select><button disabled={!device.name} onClick={() => deviceAdd.mutate()} className="flex items-center gap-1 rounded-md bg-lime px-3 py-2 text-sm font-semibold text-ink"><Plus size={16}/> Add device</button></div><div className="mt-4 grid gap-2 md:grid-cols-2">{devices.data?.map(item => <div key={item.id} className="flex items-center justify-between rounded-md bg-white/[.04] p-3"><div><p className="font-medium">{item.name}</p><p className="text-xs text-slate-400">{item.platform} · {item.status}</p></div><button aria-label={`Remove ${item.name}`} onClick={() => deviceRemove.mutate(item.id)} className="p-2 text-coral"><Trash2 size={17}/></button></div>)}</div></section>
  <OwnerFaceEnrollModal open={enroll5Open} guardConfigured={Boolean(guardQuery.data?.configured)} onClose={() => setEnroll5Open(false)} onCompleted={(res) => { clearSecureMediaCache(); if (res?.owner_face_path) { setProfile((prev) => (prev ? { ...prev, avatar_path: res.owner_face_path, avatar_persisted: true } : prev)) } setAvatarErr(''); setAvatarSaved(true); void client.invalidateQueries({ queryKey: ['me'] }); void client.invalidateQueries({ queryKey: ['guard'] }); window.setTimeout(() => setAvatarSaved(false), 6000) }} />
  <TrustDeviceOtpModal open={trustModalOpen} onClose={() => setTrustModalOpen(false)} onTrusted={() => setProfileErr('Device verified! Retry saving your profile or face photo now.')} />
  <section className="glass mt-5 rounded-lg p-5">
    <p className="text-xs font-semibold uppercase tracking-widest text-cyan">COMPLETE USER MANUAL</p>
    <h2 className="mt-1 text-lg font-semibold text-white">App Guide: How Every ZolGuard Tab Works</h2>
    <p className="mt-1 text-xs text-slate-400">Point-by-point guide to every screen and security capability inside ZolGuard.</p>
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {[
        ['1. Overview', 'Your live security dashboard showing your real Security Score, battery & network chart, registered devices, and recent security inbox alerts — synced live across phone and laptop.'],
        ['2. Guard (Device Guard)', 'Set your Master Security PIN, Primary Biometric Profile, and silent Duress Trap PIN. Configure auto-photo, auto-video, siren alarm after invalid PINs, Perimeter Lock, Auto-GPS on Intruder, 24/7 Always-On Android Protection, Temporary Guest Pass, and Authorized Guests (Grant, Edit, Pin GPS Venue, Revoke, Restore, or Delete).'],
        ['3. Evidence & Map', 'View and download intruder photos & videos, capture manual Live Photo or 5-second Video proof on demand, inspect your Live GPS Safe Anchor on the map, and monitor Authorized Guest Map Status (revoking access immediately revokes map access too).'],
        ['4. Live (Live Protection)', 'Connect your browser/device for live telemetry, manage Saved Location Boundaries & Venues with live Inside/Outside distance badges (Edit, Pause/Resume, or Delete), and generate an AI Live Security Briefing.'],
        ['5. Safety (Safety Center)', 'One-tap SOS Emergency Panic Button, Permissions Hub (Camera, GPS, Notifications), manual Safety Check-Ins, and a searchable activity log with date/time filters and CSV export.'],
        ['6. Threats (Threat Inbox)', 'All security alerts organized into clear categories (Intruder & PIN, Access Grant & Face, Location & Boundary, Safety Checks, Device Telemetry) with date/time search and Mark Reviewed controls.'],
        ['7. Contacts (Safety Circle)', 'Save trusted emergency contacts with phone numbers, relationships, and face photos so they are notified during emergencies or duress alerts.'],
        ['8. Assistant (AI Security Assistant)', 'Chat directly with ZolGuard AI to understand threats, ask security questions, or get step-by-step guidance based on your real account status.'],
        ['9. Updates (Software & App Updates)', 'Check for the latest 24/7 cloud Android APK, read plain-English release highlights of what changed, install updates wirelessly in-place without USB, and share the permanent APK link with others.'],
        ['10. Settings', 'Manage your Primary Biometric avatar photo, notification and auto-lockdown preferences, password & sign-out-all-devices security, registered devices, and this App Guide.'],
      ].map(([title, desc]) => (
        <div key={title} className="rounded-lg border border-white/10 bg-black/30 p-3.5">
          <h3 className="text-sm font-semibold text-lime">{title}</h3>
          <p className="mt-1 text-xs leading-5 text-slate-300">{desc}</p>
        </div>
      ))}
    </div>
  </section>
  </div>
}

function AvatarCapture({
  avatar,
  avatarPersisted,
  guardConfigured,
  uploading,
  onCapture,
}: {
  avatar: string
  avatarPersisted: boolean
  guardConfigured: boolean
  uploading: boolean
  onCapture: (file: File, pin?: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [pinInput, setPinInput] = useState('')
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)

  const stopCamera = () => {
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = false
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    setReady(false)
  }

  const close = () => {
    stopCamera()
    setSaving(false)
    setPinInput('')
    setError('')
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const prevHtml = document.documentElement.style.overflow
    const prevBody = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    let cancelled = false
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = true

    async function startCamera() {
      setError('')
      setReady(false)
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera access is not supported in this browser or WebView.')
        return
      }
      await new Promise((r) => window.setTimeout(r, 120))
      if (cancelled) return

      try {
        let nextStream: MediaStream
        try {
          nextStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          })
        } catch {
          nextStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
        }
        if (cancelled) {
          nextStream.getTracks().forEach(track => track.stop())
          return
        }
        stream.current = nextStream
        if (video.current) {
          video.current.srcObject = nextStream
          await video.current.play().catch(() => {})
        }
      } catch {
        if (!cancelled) setError('Camera permission was denied or the selected camera is unavailable.')
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      document.documentElement.style.overflow = prevHtml
      document.body.style.overflow = prevBody
      stopCamera()
    }
  }, [open, facing])

  const sessionPin = typeof window !== 'undefined' ? sessionStorage.getItem('zolguard_session_pin') || '' : ''
  const needsPin = guardConfigured && !sessionPin

  const capture = () => {
    if (!video.current || !ready || video.current.videoWidth === 0 || video.current.videoHeight === 0) {
      setError('Camera is still starting. Wait until the preview appears, then capture again.')
      return
    }
    const activePin = (pinInput.trim() || sessionPin).trim()
    if (guardConfigured && activePin.length < 4) {
      setError('Enter your active 4–8 digit Master Security PIN below to authorize saving your profile photo.')
      return
    }
    const vw = video.current.videoWidth
    const vh = video.current.videoHeight
    const maxDim = 1280
    const scale = Math.min(1, maxDim / Math.max(vw, vh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(vw * scale))
    canvas.height = Math.max(1, Math.round(vh * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      setError('Could not initialize HD capture canvas.')
      return
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(video.current, 0, 0, canvas.width, canvas.height)
    const finish = async (blob: Blob) => {
      setSaving(true)
      setError('')
      try {
        await onCapture(new File([blob], 'profile-photo.jpg', { type: 'image/jpeg' }), activePin || undefined)
        close()
      } catch (err) {
        const msg =
          err instanceof Error && !('response' in err)
            ? err.message
            : apiError(err, 'Could not save photo. Verify your Master Security PIN and retry.')
        setError(msg)
        setSaving(false)
      }
    }
    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 0) {
          void finish(blob)
          return
        }
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.94)
          const b64 = dataUrl.split(',')[1] || ''
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          void finish(new Blob([bytes], { type: 'image/jpeg' }))
        } catch {
          setError('Could not encode captured photo. Please retry.')
        }
      },
      'image/jpeg',
      0.94,
    )
  }

  const fallbackBadge = (
    <div className="grid h-16 w-16 place-items-center rounded-full border border-cyan/40 bg-cyan/15 text-sm font-bold text-cyan">
      ME
    </div>
  )

  return (
    <div>
      {avatar ? (
        <SecureImage
          src={avatar}
          alt="Primary Biometric Profile"
          className="h-16 w-16 rounded-full border-2 border-lime/60 object-cover"
          fallback={fallbackBadge}
        />
      ) : (
        fallbackBadge
      )}
      <button
        type="button"
        disabled={uploading}
        onClick={open ? close : () => setOpen(true)}
        className="mt-2 flex items-center gap-1 text-xs font-medium text-cyan disabled:opacity-50"
      >
        {open ? (
          <><X size={14} /> Close</>
        ) : avatarPersisted ? (
          <><Camera size={14} /> Retake photo</>
        ) : (
          <><Camera size={14} /> Capture photo</>
        )}
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto overscroll-contain bg-black/85 p-3 backdrop-blur-sm sm:items-center sm:p-5">
            <div className="glass my-auto w-full max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-lg p-4 shadow-2xl space-y-3 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Capture HD Primary Profile Photo</h3>
                <button type="button" onClick={close} className="rounded p-1 text-slate-400 hover:bg-white/10">
                  <X size={16} />
                </button>
              </div>
              {needsPin && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-amber-200">
                    Active Master Security PIN (required to save)
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 4–8 digit Master PIN"
                    className="w-full text-sm tracking-widest"
                  />
                </div>
              )}
              <video
                ref={video}
                autoPlay
                muted
                playsInline
                onLoadedMetadata={() => setReady(true)}
                onCanPlay={() => setReady(true)}
                className="aspect-video max-h-[34dvh] w-full rounded-md bg-black object-cover sm:max-h-[42dvh]"
              />
              {!ready && !error && <p className="text-xs text-slate-400">Starting HD camera...</p>}
              {error && (
                <div className="flex items-start gap-2 rounded-md border border-coral/35 bg-coral/10 p-3 text-xs text-coral">
                  <AlertCircle size={16} className="mt-0.5 shrink-0" />
                  <p>{error}</p>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan/40 bg-cyan/10 px-3 py-2 text-xs text-cyan"
                >
                  <RefreshCw size={13} /> Switch ({facing === 'user' ? 'Front' : 'Back'})
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={close} className="rounded-md border border-white/15 px-3 py-2 text-xs">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={capture}
                    disabled={!ready || saving}
                    className="rounded-md bg-cyan px-3.5 py-2 text-xs font-bold text-ink disabled:opacity-60"
                  >
                    {saving ? 'Saving to Vault...' : 'Save HD Photo'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
