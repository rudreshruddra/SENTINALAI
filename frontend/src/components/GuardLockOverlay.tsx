import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Camera, Delete, Fingerprint, Lock, ShieldAlert, Video, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isAlarmActive, notifyDevice, startAlarm, stopAlarm } from '../lib/alarm'
import { api, apiError } from '../lib/api'
import { loadPersistentShieldPrefs } from '../lib/backgroundShield'
import { authenticateWithDeviceBiometric, getDeviceLabel, getLocalBiometricState } from '../lib/biometric'
import { analyzeVideoLandmarks } from '../lib/faceLandmarks'

type UnlockResponse = {
  result: 'owner' | 'granted' | 'denied' | 'duress'
  attempts: number
  actor?: string
  log_id?: number
  previous_failures?: number
  actions: { photo?: boolean; video?: boolean; alarm?: boolean; video_seconds?: number; silent_duress?: boolean }
}

async function readQuickLocation(): Promise<{ lat: string; lon: string; accuracy: number }> {
  if (!('geolocation' in navigator)) return { lat: '', lon: '', accuracy: 0 }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ lat: '', lon: '', accuracy: 0 }), 3500)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer)
        resolve({
          lat: String(pos.coords.latitude),
          lon: String(pos.coords.longitude),
          accuracy: Math.round(pos.coords.accuracy || 0),
        })
      },
      () => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            clearTimeout(timer)
            resolve({
              lat: String(pos.coords.latitude),
              lon: String(pos.coords.longitude),
              accuracy: Math.round(pos.coords.accuracy || 0),
            })
          },
          () => {
            clearTimeout(timer)
            resolve({ lat: '', lon: '', accuracy: 0 })
          },
          { enableHighAccuracy: false, maximumAge: 120000, timeout: 2000 },
        )
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 2200 },
    )
  })
}

async function autoTrackIntruderLocation(): Promise<{ lat: string; lon: string; accuracy: number }> {
  const prefs = loadPersistentShieldPrefs()
  const loc = await readQuickLocation()
  if (prefs.autoGpsOnIntruder && loc.lat && loc.lon) {
    void api
      .post('/location/update', {
        latitude: Number(loc.lat),
        longitude: Number(loc.lon),
        accuracy_meters: loc.accuracy || 50,
      })
      .catch(() => {})
  }
  return loc
}

export function GuardLockOverlay({
  open,
  lockReason = '',
  onUnlocked,
  onUnlockAndHandoff,
  onCancel,
  cancelLabel = 'Cancel',
}: {
  open: boolean
  lockReason?: string
  onUnlocked: (info: { actor: string; result: 'owner' | 'granted'; logId?: number; previousFailures?: number }) => void
  onUnlockAndHandoff?: () => void
  onCancel?: () => void
  cancelLabel?: string
}) {
  const client = useQueryClient()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [capturing, setCapturing] = useState<'photo' | 'video' | null>(null)
  const [error, setError] = useState('')
  const [attempts, setAttempts] = useState(0)
  const [alarmOn, setAlarmOn] = useState(false)
  const [camActive, setCamActive] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const [dualLockRequired, setDualLockRequired] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    if (open) {
      void getLocalBiometricState().then((st) => setBioAvailable(st.hasLocalCredential))
      const cachedGuard = client.getQueryData<{ biometric_lock_enabled?: boolean }>(['guard'])
      if (cachedGuard) {
        setDualLockRequired(Boolean(cachedGuard.biometric_lock_enabled))
      } else {
        void api.get<{ biometric_lock_enabled?: boolean }>('/guard')
          .then(({ data }) => setDualLockRequired(Boolean(data.biometric_lock_enabled)))
          .catch(() => {})
      }
    }
  }, [open, client])

  const unlockWithFingerprint = async () => {
    setError('')
    setBusy(true)
    try {
      const bio = await authenticateWithDeviceBiometric('Unlock ZolGuard Security', 'Touch your fingerprint sensor to verify Primary Holder identity')
      if (bio.fallback) {
        setError('')
        return
      }
      if (bio.invalidated) {
        setBioAvailable(false)
        setError(bio.error || 'Device fingerprints changed — unlock with your Master Security PIN below.')
        return
      }
      if (!bio.ok || !bio.biometricToken) {
        if (!bio.cancelled) setError(bio.error || 'Fingerprint cancelled.')
        return
      }
      const { data } = await api.post<{ result: 'owner'; actor: string; log_id?: number }>('/guard/unlock-biometric', {
        device_id: bio.deviceId,
        biometric_token: bio.biometricToken,
        device_label: getDeviceLabel(),
      })
      stopAlarm()
      setAlarmOn(false)
      setAttempts(0)
      onUnlocked({ actor: data.actor || 'Primary Holder (Biometric)', result: 'owner', logId: data.log_id })
    } catch (err) {
      setError(apiError(err, 'Biometric unlock failed — enter Master Security PIN.'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!open) {
      setPin('')
      setError('')
      setCapturing(null)
      setCamActive(false)
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
      if (isAlarmActive()) {
        stopAlarm()
        setAlarmOn(false)
      }
      return
    }
    let cancelled = false
    if (navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
        .then(async (stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop())
            return
          }
          streamRef.current = stream
          setCamActive(true)
          if (videoRef.current) {
            videoRef.current.srcObject = stream
            await videoRef.current.play().catch(() => {})
          }
        })
        .catch(() => setCamActive(false))
    }
    return () => {
      cancelled = true
    }
  }, [open])

  const acquireStream = useCallback(async () => {
    if (streamRef.current && streamRef.current.active) {
      if (videoRef.current && !videoRef.current.srcObject) {
        videoRef.current.srcObject = streamRef.current
        await videoRef.current.play().catch(() => {})
      }
      return { stream: streamRef.current, temporary: false }
    }
    if (!navigator.mediaDevices?.getUserMedia) return null
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
    if (videoRef.current) {
      videoRef.current.srcObject = stream
      await videoRef.current.play().catch(() => {})
    }
    await new Promise((r) => setTimeout(r, 350))
    return { stream, temporary: true }
  }, [])

  const captureEvidence = useCallback(async (kind: 'photo' | 'video', seconds: number, attemptCount: number, alarm: boolean) => {
    const deviceLabel = `${navigator.platform || 'Device'} (${navigator.userAgent.includes('Android') ? 'Android' : 'Web'})`
    const loc = await autoTrackIntruderLocation()
    if (!navigator.mediaDevices?.getUserMedia) {
      await api.post('/guard/incidents/note', { attempts: attemptCount, device_label: deviceLabel, reason: 'Camera API unavailable', alarm, latitude: loc.lat, longitude: loc.lon }).catch(() => {})
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
      return
    }
    setCapturing(kind)
    let acquired: { stream: MediaStream; temporary: boolean } | null = null
    let uploaded = false
    try {
      acquired = await acquireStream()
      if (!acquired) throw new Error('Camera unavailable')
      const stream = acquired.stream
      const video = videoRef.current
      let blob: Blob | null = null
      let filename = kind === 'photo' ? 'intruder.jpg' : 'intruder.webm'

      let effectiveKind = kind
      if (kind === 'video' && typeof MediaRecorder !== 'undefined') {
        for (let i = 0; i < 10 && (!video || !video.videoWidth || video.readyState < 2); i++) {
          await new Promise((r) => setTimeout(r, 60))
        }
        const mime = MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
            ? 'video/webm;codecs=vp8'
            : MediaRecorder.isTypeSupported('video/webm')
              ? 'video/webm'
              : ''
        try {
          const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
          const chunks: BlobPart[] = []
          recorder.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data) }
          const finished = new Promise<Blob>((resolve) => {
            recorder.onstop = () => resolve(new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] }))
          })
          recorder.start(400)
          await new Promise((r) => setTimeout(r, Math.max(3, Math.min(seconds, 15)) * 1000))
          if (recorder.state !== 'inactive') recorder.stop()
          blob = await finished
          if (blob.type.includes('mp4')) filename = 'intruder.mp4'
        } catch {
          blob = null
        }
      }

      // If video recording was unsupported or 0 bytes on WebView, guarantee photo proof fallback
      if (!blob || blob.size === 0) {
        effectiveKind = 'photo'
        filename = 'intruder.jpg'
        for (let i = 0; i < 10 && (!video || !video.videoWidth || video.readyState < 2); i++) {
          await new Promise((r) => setTimeout(r, 60))
        }
        const canvas = document.createElement('canvas')
        canvas.width = video?.videoWidth || 640
        canvas.height = video?.videoHeight || 480
        if (video && video.videoWidth > 0) {
          canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
          blob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((b) => {
              if (b && b.size > 0) return resolve(b)
              try {
                const b64 = canvas.toDataURL('image/jpeg', 0.86).split(',')[1] || ''
                if (!b64) return resolve(null)
                const bin = atob(b64)
                const arr = new Uint8Array(bin.length)
                for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j)
                resolve(new Blob([arr], { type: 'image/jpeg' }))
              } catch {
                resolve(null)
              }
            }, 'image/jpeg', 0.86)
          })
        }
      }

      if (blob && blob.size > 0) {
        const form = new FormData()
        form.append('file', new File([blob], filename, { type: blob.type || (effectiveKind === 'photo' ? 'image/jpeg' : 'video/webm') }))
        form.append('kind', effectiveKind)
        form.append('attempts', String(attemptCount))
        form.append('device_label', deviceLabel)
        form.append('latitude', loc.lat)
        form.append('longitude', loc.lon)
        form.append('alarm', String(alarm))
        await api.post('/guard/incidents', form)
        uploaded = true
      }
    } catch {
      // Camera permission denied or hardware busy
    } finally {
      if (acquired?.temporary) {
        acquired.stream.getTracks().forEach((t) => t.stop())
        if (videoRef.current) videoRef.current.srcObject = null
      }
      setCapturing(null)
    }
    if (!uploaded) {
      await api.post('/guard/incidents/note', { attempts: attemptCount, device_label: deviceLabel, reason: 'Camera permission denied or no camera', alarm, latitude: loc.lat, longitude: loc.lon }).catch(() => {})
    }
    void client.invalidateQueries({ queryKey: ['guard-incidents'] })
    void client.invalidateQueries({ queryKey: ['guard-map-status'] })
    void client.invalidateQueries({ queryKey: ['alerts'] })
  }, [acquireStream, client])

  const captureUnlockFace = useCallback(async (logId: number, outcome: 'owner' | 'granted' = 'granted'): Promise<{ ok: boolean; mismatch?: boolean; spoof?: boolean; unreadable?: boolean; stealth?: boolean; reason?: string }> => {
    try {
      const acquired = await acquireStream()
      if (!acquired) return { ok: false, unreadable: true, reason: 'Front camera is unavailable or permission was denied.' }
      const video = videoRef.current
      if (!video || !video.videoWidth || !video.videoHeight) {
        await new Promise((r) => setTimeout(r, 350))
      }
      if (!video || !video.videoWidth || !video.videoHeight) {
        if (acquired.temporary) acquired.stream.getTracks().forEach((t) => t.stop())
        return { ok: false, unreadable: true, reason: 'Camera feed is not ready to read a face.' }
      }
      const grab = () => {
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        return new Promise<Blob | null>((resolve) => {
          canvas.toBlob((b) => {
            if (b && b.size > 0) return resolve(b)
            try {
              const b64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1] || ''
              if (!b64) return resolve(null)
              const bin = atob(b64)
              const arr = new Uint8Array(bin.length)
              for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j)
              resolve(new Blob([arr], { type: 'image/jpeg' }))
            } catch {
              resolve(null)
            }
          }, 'image/jpeg', 0.85)
        })
      }
      const lmSnap = await analyzeVideoLandmarks(video)
      const blob = await grab()
      await new Promise((r) => setTimeout(r, 420))
      const liveBlob = await grab()
      if (acquired.temporary) {
        acquired.stream.getTracks().forEach((t) => t.stop())
      }
      if (blob && blob.size > 0) {
        const real3dDepth = Boolean(lmSnap?.detected && lmSnap.depthRelief >= 0.005)
        if (outcome === 'granted' && !real3dDepth && liveBlob && liveBlob.size > 0) {
          const liveForm = new FormData()
          liveForm.append('frame_a', new File([blob], 'unlock-a.jpg', { type: 'image/jpeg' }))
          liveForm.append('frame_b', new File([liveBlob], 'unlock-b.jpg', { type: 'image/jpeg' }))
          const liveRes = await api.post<{ live: boolean; message?: string }>('/guard/liveness-check', liveForm).catch(() => null)
          if (liveRes && liveRes.data && liveRes.data.live === false) {
            const locSpoof = await readQuickLocation()
            const spoofForm = new FormData()
            spoofForm.append('file', new File([blob], 'spoof-attempt.jpg', { type: 'image/jpeg' }))
            spoofForm.append('kind', 'photo')
            spoofForm.append('attempts', '1')
            spoofForm.append('device_label', `Spoof Blocked · ${navigator.userAgent.includes('Android') ? 'Android mobile' : navigator.platform || 'Device'}`)
            spoofForm.append('latitude', locSpoof.lat)
            spoofForm.append('longitude', locSpoof.lon)
            spoofForm.append('alarm', 'true')
            await api.post('/guard/incidents', spoofForm).catch(() => {})
            return {
              ok: false,
              mismatch: true,
              spoof: true,
              reason: liveRes.data.message || 'Static printed photo or screen spoof detected during unlock.',
            }
          }
        }
        const loc = await readQuickLocation()
        const form = new FormData()
        form.append('file', new File([blob], 'unlock-face.jpg', { type: 'image/jpeg' }))
        if (loc.lat && loc.lon) {
          form.append('latitude', loc.lat)
          form.append('longitude', loc.lon)
        }
        if (lmSnap?.detected && lmSnap.geometryVec.length >= 12) {
          form.append('landmarks_json', JSON.stringify(lmSnap.geometryVec))
        }
        const { data } = await api.post<{ face_verified?: boolean; mismatch?: boolean; owner_mismatch?: boolean; unreadable?: boolean; stealth?: boolean; reason?: string }>(`/guard/logs/${logId}/face`, form)
        return { ok: Boolean(data.face_verified), mismatch: data.mismatch, unreadable: data.unreadable, stealth: Boolean(data.stealth), reason: data.reason }
      }
      return { ok: false, unreadable: true, reason: 'Captured camera snapshot was empty.' }
    } catch {
      return { ok: false, unreadable: true, reason: 'Could not read live face from front camera.' }
    } finally {
      void client.invalidateQueries({ queryKey: ['guard-logs'] })
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
    }
  }, [acquireStream, client])

  const sendSilentDuressBeacon = useCallback(async () => {
    const deviceLabel = navigator.userAgent.includes('Android') ? 'Android mobile' : navigator.platform || 'Web session'
    const loc = await readQuickLocation()
    const form = new FormData()
    form.append('latitude', loc.lat)
    form.append('longitude', loc.lon)
    form.append('device_label', deviceLabel)
    try {
      const acquired = await acquireStream()
      if (acquired && videoRef.current) {
        for (let i = 0; i < 10 && (!videoRef.current.videoWidth || videoRef.current.readyState < 2); i++) {
          await new Promise((r) => setTimeout(r, 50))
        }
        if (videoRef.current.videoWidth > 0) {
          const canvas = document.createElement('canvas')
          canvas.width = videoRef.current.videoWidth
          canvas.height = videoRef.current.videoHeight
          canvas.getContext('2d')?.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height)
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85))
          if (blob && blob.size > 0) {
            form.append('file', new File([blob], 'duress.jpg', { type: 'image/jpeg' }))
          }
        }
        if (acquired.temporary) acquired.stream.getTracks().forEach((t) => t.stop())
      }
    } catch { /* ignore camera error */ }
    void api.post('/guard/duress-beacon', form).catch(() => {})
  }, [acquireStream])

  const submitPin = async (entered: string, startHandoff = false) => {
    if (!entered || busy) return
    setBusy(true)
    setError('')
    try {
      const deviceLabel = navigator.userAgent.includes('Android') ? 'Android mobile' : navigator.platform || 'Web session'
      const { data } = await api.post<UnlockResponse>('/guard/unlock', { pin: entered, device_label: deviceLabel })
      setPin('')
      if (data.result === 'duress') {
        await sendSilentDuressBeacon()
        stopAlarm()
        setAlarmOn(false)
        setAttempts(0)
        onUnlocked({ actor: 'Owner', result: 'owner', logId: data.log_id })
      } else if (data.result === 'owner' || data.result === 'granted') {
        if (data.result === 'owner' && dualLockRequired && bioAvailable) {
          const bio = await authenticateWithDeviceBiometric(
            'Dual-Lock Fingerprint Required',
            'Owner PIN accepted — touch your fingerprint sensor to complete unlock',
          )
          if (!bio.ok || !bio.biometricToken) {
            setError(bio.error || 'Dual-Lock requires your live Fingerprint after Owner PIN.')
            setBusy(false)
            return
          }
          await api.post('/auth/biometric/verify-action', {
            device_id: bio.deviceId,
            biometric_token: bio.biometricToken,
          })
        }
        if (data.log_id) {
          const check = await captureUnlockFace(data.log_id, data.result === 'owner' ? 'owner' : 'granted')
          if (check.spoof || (data.result === 'granted' && (!check.ok || check.unreadable || check.mismatch))) {
            const useStealth = Boolean(check.stealth && !check.spoof)
            if (!useStealth) {
              startAlarm()
              setAlarmOn(true)
            }
            setError(
              check.spoof
                ? `ANTI-SPOOF LOCKED: ${check.reason || 'Printed photo / flat screen detected!'}`
                : check.unreadable
                  ? `DEVICE LOCKED: Face was not read properly (${check.reason || 'camera covered or unclear'}). Mobile locked immediately.`
                  : useStealth
                    ? `SECURITY LOCKED: ${check.reason || 'Live face does not match authorized guest.'} (Stealth photo saved silently.)`
                    : `SECURITY ERROR: ${check.reason || 'Live face does not match the authorised person!'} Device locked & buzz alarm active.`,
            )
            void notifyDevice(
              check.spoof ? 'ZolGuard Spoof Alert' : 'ZolGuard Guest Verification Lock',
              check.reason || 'Live face verification failed — device secured immediately.',
            )
            setBusy(false)
            return
          }
        }
        stopAlarm()
        setAlarmOn(false)
        setAttempts(0)
        if (data.result === 'owner') {
          sessionStorage.setItem('zolguard_session_pin', entered)
        } else {
          sessionStorage.removeItem('zolguard_session_pin')
        }
        onUnlocked({
          actor: data.actor ?? 'Owner',
          result: data.result,
          logId: data.log_id,
          previousFailures: data.previous_failures,
        })
        if (startHandoff && data.result === 'owner' && onUnlockAndHandoff) {
          onUnlockAndHandoff()
        }
      } else if (data.result === 'denied') {
        setAttempts(data.attempts)
        setError(`ACCESS DENIED: Incorrect PIN (attempt ${data.attempts}). Unauthorised access is being recorded.`)
        void client.invalidateQueries({ queryKey: ['guard-logs'] })
        if (data.actions?.alarm) {
          startAlarm()
          setAlarmOn(true)
          void notifyDevice('ZolGuard Intruder Alarm', `${data.attempts} unauthorized unlock attempts detected on your device.`)
        }
        if (data.actions?.video) {
          void notifyDevice('ZolGuard Video Capture', `Recording intruder video after ${data.attempts} failed attempts.`)
          void captureEvidence('video', data.actions.video_seconds ?? 6, data.attempts, Boolean(data.actions.alarm))
        } else if (data.actions?.photo) {
          void notifyDevice('ZolGuard Intruder Photo', `Captured intruder photo after ${data.attempts} failed attempts.`)
          void captureEvidence('photo', 0, data.attempts, Boolean(data.actions.alarm))
        }
      } else {
        setError('Access denied: unrecognised unlock response.')
      }
    } catch (err) {
      setError(apiError(err, 'Could not verify PIN.'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  const pressDigit = (d: string) => {
    if (pin.length < 8) setPin((p) => p + d)
  }

  return (
    <div data-lock-overlay="true" className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center p-5 backdrop-blur-2xl ${alarmOn ? 'alert-ember/95 bg-[#2a0400]/95' : 'bg-ink/95'}`}>
      {/* Hidden front-camera capture element */}
      <video ref={videoRef} muted playsInline className="pointer-events-none fixed h-px w-px opacity-0" />

      <div className="glass w-full max-w-sm rounded-2xl p-6 text-center shadow-glow">
        <div className={`mx-auto grid h-14 w-14 place-items-center rounded-2xl ${alarmOn ? 'animate-pulse bg-coral text-white' : 'bg-cyan/15 text-cyan'}`}>
          {alarmOn ? <ShieldAlert size={28} /> : <Lock size={26} />}
        </div>
        <h2 className="mt-4 text-2xl font-semibold">ZolGuard Security Lock</h2>
        <p className="mt-1.5 text-xs leading-5 text-slate-400">
          Enter your Master Security PIN or an Authorized Guest PIN. Repeated invalid attempts capture evidence and trigger a security alarm.
        </p>
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[.04] px-2.5 py-1 text-[10px] text-slate-300">
          <span className={`h-2 w-2 rounded-full ${camActive ? 'animate-pulse bg-lime' : 'bg-slate-500'}`} />
          {camActive ? 'Live camera security active' : 'Camera standby'}
        </div>

        {lockReason && (
          <div className="mt-3 rounded-md border border-coral bg-coral/20 px-3 py-2 text-xs font-semibold text-white">
            {lockReason}
          </div>
        )}

        {alarmOn && (
          <div className="mt-4 flex items-center justify-between rounded-md border border-coral bg-coral/20 px-3 py-2 text-xs font-semibold text-white">
            <span className="flex items-center gap-2"><Volume2 size={16} className="animate-bounce" /> INTRUDER ALARM ACTIVE</span>
            <span className="text-[10px] text-amber-200">Enter valid PIN to silence</span>
          </div>
        )}

        {capturing && (
          <div className="mt-3 flex items-center justify-center gap-2 rounded-md border border-lime/40 bg-lime/10 px-3 py-1.5 text-xs text-lime">
            {capturing === 'video' ? <Video size={14} /> : <Camera size={14} />}
            {capturing === 'video' ? 'Recording intruder video evidence...' : 'Capturing intruder snapshot...'}
          </div>
        )}

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-2.5 text-left text-xs text-coral">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* PIN dots */}
        <div className="mt-5 flex h-12 items-center justify-center gap-2.5 rounded-lg border border-white/15 bg-black/40 px-4">
          {pin.length === 0 ? (
            <span className="text-xs tracking-widest text-slate-500">ENTER 4–8 DIGIT PIN</span>
          ) : (
            Array.from({ length: pin.length }).map((_, idx) => (
              <span key={idx} className="h-3 w-3 rounded-full bg-cyan shadow-glow" />
            ))
          )}
        </div>

        {/* Numeric Keypad */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => pressDigit(digit)}
              className="h-12 rounded-lg border border-white/10 bg-white/[.05] text-lg font-semibold hover:bg-white/10 active:scale-95"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin('')}
            className="h-12 rounded-lg border border-white/10 bg-white/[.03] text-xs font-medium text-slate-400 hover:text-white"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => pressDigit('0')}
            className="h-12 rounded-lg border border-white/10 bg-white/[.05] text-lg font-semibold hover:bg-white/10 active:scale-95"
          >
            0
          </button>
          <button
            type="button"
            aria-label="Backspace"
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="grid h-12 place-items-center rounded-lg border border-white/10 bg-white/[.03] text-slate-300 hover:text-white"
          >
            <Delete size={18} />
          </button>
        </div>

        <button
          type="button"
          disabled={pin.length < 4 || busy}
          onClick={() => void submitPin(pin, false)}
          className="mt-4 w-full rounded-lg bg-cyan py-3 font-semibold text-ink shadow-glow disabled:opacity-50"
        >
          {busy ? 'Checking PIN...' : 'Unlock Device'}
        </button>

        {bioAvailable && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void unlockWithFingerprint()}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-lime/45 bg-lime/15 py-2.5 text-xs font-bold text-lime hover:bg-lime/25 disabled:opacity-50"
          >
            <Fingerprint size={16} /> Unlock with Fingerprint
          </button>
        )}

        {onUnlockAndHandoff && (
          <button
            type="button"
            disabled={pin.length < 4 || busy}
            onClick={() => void submitPin(pin, true)}
            className="mt-2 w-full rounded-lg border border-lime/40 bg-lime/10 py-2.5 text-xs font-semibold text-lime hover:bg-lime/20 disabled:opacity-50"
          >
            Master PIN → Unlock &amp; Issue Guest Pass
          </button>
        )}

        {onCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              stopAlarm()
              setAlarmOn(false)
              setPin('')
              setError('')
              onCancel()
            }}
            className="mt-2 w-full rounded-lg border border-white/15 bg-white/[.04] py-2 text-xs font-medium text-slate-300 hover:bg-white/10"
          >
            {cancelLabel}
          </button>
        )}

        {attempts > 0 && !alarmOn && (
          <p className="mt-3 text-[11px] text-slate-500">Failed attempts this session: {attempts}</p>
        )}
        {lockReason && (
          <div className="mt-3 rounded-md border border-coral bg-coral/20 px-3 py-2 text-xs font-semibold text-white">
            {lockReason}
          </div>
        )}

        {alarmOn && (
          <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-slate-400">
            <VolumeX size={13} /> Master PIN or an authorized Guest PIN stops the alarm immediately.
          </p>
        )}
      </div>
    </div>
  )
}
