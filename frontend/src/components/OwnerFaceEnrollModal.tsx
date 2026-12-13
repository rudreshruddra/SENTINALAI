import { AlertCircle, Camera, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiError } from '../lib/api'
import { TrustDeviceOtpModal, isNewDeviceOtpRequiredError } from './TrustDeviceOtpModal'

const STEPS = [
  { key: 'front', title: '1 / 5 · Front Straight', prompt: 'Look directly at the camera in normal light.' },
  { key: 'left', title: '2 / 5 · Slight Left Turn', prompt: 'Turn your head slightly (~15–25°) to the left.' },
  { key: 'right', title: '3 / 5 · Slight Right Turn', prompt: 'Turn your head slightly (~15–25°) to the right.' },
  { key: 'tilt', title: '4 / 5 · Chin Up / Glasses Check', prompt: 'Tilt your chin slightly up (or wear your glasses if applicable).' },
  { key: 'live', title: '5 / 5 · Live Motion Liveness Check', prompt: 'Blink once or nod slightly while clicking Capture to block printed-photo spoofing.' },
] as const

export function OwnerFaceEnrollModal({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean
  onClose: () => void
  onCompleted: (info: { owner_face_path: string; enrolled_angles_count: number }) => void
}) {
  const [stepIdx, setStepIdx] = useState(0)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [trustModalOpen, setTrustModalOpen] = useState(false)
  const [captured, setCaptured] = useState<{ blob: Blob; previewUrl: string }[]>([])
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setReady(false)
  }

  useEffect(() => {
    if (!open) {
      stopStream()
      setStepIdx(0)
      setError('')
      setBusy(false)
      captured.forEach((c) => URL.revokeObjectURL(c.previewUrl))
      setCaptured([])
      return
    }
    let cancelled = false
    setReady(false)
    setError('')
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: facing, width: { ideal: 960 }, height: { ideal: 720 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = s
        if (videoRef.current) videoRef.current.srcObject = s
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Camera permission is blocked. Allow camera access in browser/Android settings.'
            : 'Camera unavailable or in use by another app.')
        }
      })
    return () => {
      cancelled = true
      stopStream()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facing])

  const grabFrame = (): Promise<Blob | null> => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return Promise.resolve(null)
    const canvas = document.createElement('canvas')
    canvas.width = v.videoWidth
    canvas.height = v.videoHeight
    canvas.getContext('2d')?.drawImage(v, 0, 0, canvas.width, canvas.height)
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9))
  }

  const captureStep = async () => {
    setError('')
    const blob = await grabFrame()
    if (!blob) return setError('Camera frame not ready yet.')

    if (stepIdx < STEPS.length - 1) {
      const previewUrl = URL.createObjectURL(blob)
      setCaptured((prev) => [...prev, { blob, previewUrl }])
      setStepIdx((i) => i + 1)
      return
    }

    // Step 5 (Final): take a second rapid frame 450ms later for anti-spoof liveness verification
    setBusy(true)
    try {
      await new Promise((r) => window.setTimeout(r, 450))
      const liveBlob = await grabFrame()
      const allBlobs = [...captured.map((c) => c.blob), blob]
      const form = new FormData()
      allBlobs.forEach((b, idx) => form.append('files', new File([b], `angle-${idx + 1}.jpg`, { type: 'image/jpeg' })))
      if (liveBlob) {
        form.append('liveness_frame', new File([liveBlob], 'liveness.jpg', { type: 'image/jpeg' }))
      }
      const { data } = await api.post<{ owner_face_path: string; enrolled_angles_count: number }>('/guard/owner-face/enroll-pack', form)
      onCompleted(data)
      onClose()
    } catch (err) {
      if (isNewDeviceOtpRequiredError(err)) {
        setTrustModalOpen(true)
      } else {
        setError(apiError(err, 'Could not save 5-angle Primary Biometric Profile. Ensure live movement and retry step 5.'))
      }
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null
  const current = STEPS[stepIdx]

  return createPortal(
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="glass w-full max-w-lg rounded-2xl border border-cyan/35 p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan">
              <ShieldCheck size={15} /> High-Security 5-Angle Biometric Enrollment
            </p>
            <h3 className="mt-1 text-lg font-semibold text-white">{current.title}</h3>
            <p className="text-xs text-slate-300">{current.prompt}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X size={18} />
          </button>
        </div>

        {/* Step indicators */}
        <div className="grid grid-cols-5 gap-1.5">
          {STEPS.map((s, idx) => (
            <div
              key={s.key}
              className={`h-1.5 rounded-full ${
                idx < stepIdx ? 'bg-lime' : idx === stepIdx ? 'bg-cyan' : 'bg-white/15'
              }`}
            />
          ))}
        </div>

        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          onLoadedMetadata={() => setReady(true)}
          className="aspect-video w-full rounded-lg bg-black object-cover ring-1 ring-white/15"
        />

        {captured.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {captured.map((c, idx) => (
              <div key={idx} className="relative shrink-0">
                <img src={c.previewUrl} alt={`Angle ${idx + 1}`} className="h-12 w-12 rounded-md object-cover ring-1 ring-lime/50" />
                <CheckCircle2 size={13} className="absolute -right-1 -top-1 rounded-full bg-black text-lime" />
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-2.5 text-xs text-coral">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan/40 bg-cyan/10 px-3 py-2 text-xs text-cyan"
          >
            <RefreshCw size={13} /> Switch ({facing === 'user' ? 'Front' : 'Back'})
          </button>
          <div className="flex gap-2">
            {captured.length > 0 && !busy && (
              <button
                type="button"
                onClick={() => {
                  captured.forEach((c) => URL.revokeObjectURL(c.previewUrl))
                  setCaptured([])
                  setStepIdx(0)
                  setError('')
                }}
                className="rounded-md border border-white/15 px-3 py-2 text-xs text-slate-300"
              >
                Restart
              </button>
            )}
            <button
              type="button"
              disabled={!ready || busy}
              onClick={() => void captureStep()}
              className="inline-flex items-center gap-1.5 rounded-md bg-cyan px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"
            >
              <Camera size={14} />
              {busy
                ? 'Verifying Liveness & Saving...'
                : stepIdx < STEPS.length - 1
                  ? `Capture Angle ${stepIdx + 1}`
                  : 'Complete Liveness & Save Profile'}
            </button>
          </div>
        </div>
      </div>
      <TrustDeviceOtpModal
        open={trustModalOpen}
        onClose={() => setTrustModalOpen(false)}
        onTrusted={() => setError('Device verified! Tap Complete Liveness & Save Profile again.')}
      />
    </div>,
    document.body,
  )
}
