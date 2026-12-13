import { Camera, Clock, MapPin, ShieldCheck, UserPlus, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiError } from '../lib/api'

export type HandoffSession = {
  actor: string
  grantId: number
  logId: number
  expiresAt: string
}

async function readQuickGps(): Promise<{ lat: number | null; lon: number | null; acc: number }> {
  if (!('geolocation' in navigator)) return { lat: null, lon: null, acc: 0 }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ lat: null, lon: null, acc: 0 }), 3000)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer)
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          acc: Math.round(pos.coords.accuracy || 0),
        })
      },
      () => {
        clearTimeout(timer)
        resolve({ lat: null, lon: null, acc: 0 })
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 2700 },
    )
  })
}

async function snapQuickFace(logId: number): Promise<{ ok: boolean; reason?: string }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: 'Front camera is unavailable to verify guest face.' }
  }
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
    await video.play()
    await new Promise((r) => setTimeout(r, 350))
    if (!video.videoWidth || !video.videoHeight) {
      return { ok: false, reason: 'Camera feed could not read a clear face.' }
    }
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85))
    if (!blob || blob.size === 0) {
      return { ok: false, reason: 'Captured face image was empty.' }
    }
    const fd = new FormData()
    fd.append('file', new File([blob], 'quick-handoff-face.jpg', { type: 'image/jpeg' }))
    const { data } = await api.post<{ face_verified?: boolean; unreadable?: boolean; mismatch?: boolean; reason?: string }>(
      `/guard/logs/${logId}/face`,
      fd,
    )
    if (!data.face_verified || data.unreadable || data.mismatch) {
      return { ok: false, reason: data.reason || 'Guest face could not be read properly.' }
    }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'Camera permission denied or face could not be read.' }
  } finally {
    stream?.getTracks().forEach((t) => t.stop())
  }
}

export function QuickHandoffModal({
  open,
  onClose,
  onStarted,
  onFaceFailedLock,
}: {
  open: boolean
  onClose: () => void
  onStarted: (session: HandoffSession) => void
  onFaceFailedLock?: (reason: string) => void
}) {
  const [minutes, setMinutes] = useState(15)
  const [rangeMeters, setRangeMeters] = useState(150)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!open) return null

  const start = async () => {
    setError('')
    setBusy(true)
    try {
      const gps = await readQuickGps()
      const deviceLabel = `${navigator.platform || 'Device'} (${navigator.userAgent.includes('Android') ? 'Android' : 'Web'})`
      const { data } = await api.post<{
        grant_id: number
        log_id: number
        actor: string
        expires_at: string
      }>('/guard/quick-handoff', {
        duration_minutes: minutes,
        range_meters: rangeMeters,
        device_label: deviceLabel,
        latitude: gps.lat,
        longitude: gps.lon,
        accuracy_meters: gps.acc,
      })
      const faceCheck = await snapQuickFace(data.log_id)
      if (!faceCheck.ok) {
        await api.post(`/guard/quick-handoff/${data.grant_id}/end`).catch(() => {})
        onClose()
        onFaceFailedLock?.(
          `GUEST FACE NOT READ PROPERLY: ${faceCheck.reason || 'Camera obscured or unclear.'} Mobile locked immediately.`,
        )
        return
      }
      onStarted({
        actor: data.actor,
        grantId: data.grant_id,
        logId: data.log_id,
        expiresAt: data.expires_at,
      })
      onClose()
    } catch (err) {
      setError(apiError(err, 'Could not initialize Temporary Guest Pass.'))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[9998] grid place-items-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="glass w-full max-w-md rounded-2xl p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-lime/15 text-lime">
              <UserPlus size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Temporary Guest Pass</h2>
              <p className="text-xs text-slate-400">Hand over your device safely under policy guard — zero typing required.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:text-white" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Clock size={13} className="text-cyan" /> Auto-Expire Timer
            </p>
            <div className="grid grid-cols-4 gap-2">
              {[5, 15, 30, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinutes(m)}
                  className={`rounded-lg py-2 text-xs font-semibold ${
                    minutes === m ? 'bg-cyan text-ink' : 'border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {m === 60 ? '1 hr' : `${m} min`}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <MapPin size={13} className="text-lime" /> Anti-Walk-Away Range
            </p>
            <div className="grid grid-cols-4 gap-2">
              {[50, 150, 300, 500].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRangeMeters(r)}
                  className={`rounded-lg py-2 text-xs font-semibold ${
                    rangeMeters === r ? 'bg-lime text-ink' : 'border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {r}m
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-black/35 p-3.5 text-xs text-slate-300 space-y-1.5">
          <p className="flex items-center gap-2"><Camera size={14} className="shrink-0 text-cyan" /> Auto-captures live face photo &amp; logs every screen opened</p>
          <p className="flex items-center gap-2"><MapPin size={14} className="shrink-0 text-lime" /> Locks to your current GPS — auto-locks + alarm if moved away</p>
          <p className="flex items-center gap-2"><ShieldCheck size={14} className="shrink-0 text-coral" /> Restricts Guard, Evidence &amp; Settings until Master PIN unlocks</p>
        </div>

        {error && <p className="rounded-lg border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">{error}</p>}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className="flex-1 rounded-xl bg-lime px-4 py-3 text-sm font-bold text-ink hover:opacity-90 disabled:opacity-50"
          >
            {busy ? 'Activating Guest Pass...' : `Issue Guest Pass (${minutes === 60 ? '1 hr' : `${minutes} min`})`}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/15 px-4 py-3 text-sm text-slate-300 hover:bg-white/5"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
