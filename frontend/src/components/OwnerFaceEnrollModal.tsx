import { AlertCircle, Camera, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiError } from '../lib/api'
import { TrustDeviceOtpModal, isNewDeviceOtpRequiredError } from './TrustDeviceOtpModal'

const TRANSPARENT_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

function sampleLuma48(video: HTMLVideoElement): Float32Array | null {
  if (!video.videoWidth || !video.videoHeight) return null
  const c = document.createElement('canvas')
  c.width = 48
  c.height = 48
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, 48, 48)
  const data = ctx.getImageData(0, 0, 48, 48).data
  const out = new Float32Array(48 * 48)
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255
  }
  return out
}

function lumaMeanDiff(a: Float32Array | null, b: Float32Array | null): number {
  if (!a || !b || a.length !== b.length) return 0
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

const STEPS = [
  { key: 'front', title: '1 / 5 · Front Straight', prompt: 'Look directly at the camera inside the oval frame in clear light.' },
  { key: 'left', title: '2 / 5 · Slight Left Turn', prompt: 'Gently turn your head ~15–25° to the left until the pose badge turns green.' },
  { key: 'right', title: '3 / 5 · Slight Right Turn', prompt: 'Gently turn your head ~15–25° to the right until the pose badge turns green.' },
  { key: 'tilt', title: '4 / 5 · Chin Up / Angle Shift', prompt: 'Tilt your chin slightly upward (or adjust lighting angle) for low-angle resilience.' },
  { key: 'live', title: '5 / 5 · Live Motion Liveness Check', prompt: 'Tap Complete below, then blink or nod once gently over 1 second.' },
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
  const [statusHint, setStatusHint] = useState('')
  const [poseReady, setPoseReady] = useState(false)
  const [poseDiffPct, setPoseDiffPct] = useState(0)
  const [trustModalOpen, setTrustModalOpen] = useState(false)
  const [captured, setCaptured] = useState<{ blob: Blob; previewUrl: string; luma: Float32Array | null }[]>([])
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const baseLumaRef = useRef<Float32Array | null>(null)
  const nudgeCountRef = useRef<number>(0)

  const stopStream = () => {
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = false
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
      setStatusHint('')
      setPoseReady(false)
      setPoseDiffPct(0)
      setBusy(false)
      baseLumaRef.current = null
      nudgeCountRef.current = 0
      captured.forEach((c) => URL.revokeObjectURL(c.previewUrl))
      setCaptured([])
      return
    }
    let cancelled = false
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = true
    let readyPoll: number | null = null
    setReady(false)
    setError('')

    const startCam = async () => {
      await new Promise((r) => window.setTimeout(r, 120))
      if (cancelled || !navigator.mediaDevices?.getUserMedia) return
      const grabStream = async () => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facing }, width: { ideal: 960 }, height: { ideal: 720 } },
            audio: false,
          })
        } catch {
          return await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
        }
      }
      try {
        let s: MediaStream
        try {
          s = await grabStream()
        } catch {
          await new Promise((r) => window.setTimeout(r, 350))
          if (cancelled) return
          s = await grabStream()
        }
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = s
        if (videoRef.current) {
          videoRef.current.srcObject = s
          await videoRef.current.play().catch(() => {})
          readyPoll = window.setInterval(() => {
            const v = videoRef.current
            if (!cancelled && v && v.videoWidth > 0 && v.readyState >= 2) {
              setReady(true)
              if (readyPoll !== null) {
                clearInterval(readyPoll)
                readyPoll = null
              }
            }
          }, 150)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Camera permission is blocked. Allow camera access in browser/Android settings.'
            : 'Camera unavailable or in use by another app.')
        }
      }
    }
    void startCam()
    return () => {
      cancelled = true
      if (readyPoll !== null) clearInterval(readyPoll)
      stopStream()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facing])

  // Real-time pose variation & brightness monitor so each step records a distinct angle cleanly
  useEffect(() => {
    if (!open || !ready) return
    const id = window.setInterval(() => {
      const v = videoRef.current
      if (!v || !v.videoWidth) return
      const cur = sampleLuma48(v)
      if (!cur) return
      let brightSum = 0
      for (let i = 0; i < cur.length; i++) brightSum += cur[i]
      const avgBright = brightSum / cur.length
      if (avgBright < 0.06) {
        setPoseReady(false)
        setPoseDiffPct(0)
        setStatusHint('Too dark or camera lens covered — uncover lens / add light')
        return
      }
      if (stepIdx === 0 || !baseLumaRef.current) {
        setPoseReady(true)
        setPoseDiffPct(100)
        setStatusHint('Centered face ready — tap Capture Angle 1')
        return
      }
      const diff = lumaMeanDiff(cur, baseLumaRef.current)
      const pct = Math.min(100, Math.round((diff / 0.04) * 100))
      setPoseDiffPct(pct)
      if (stepIdx >= 1 && stepIdx <= 3) {
        if (diff >= 0.025) {
          setPoseReady(true)
          setStatusHint('Angle shift detected ✓ — tap Capture')
        } else {
          setPoseReady(false)
          setStatusHint(
            stepIdx === 1
              ? 'Turn your head ~15–25° LEFT from center'
              : stepIdx === 2
                ? 'Turn your head ~15–25° RIGHT from center'
                : 'Tilt chin slightly UP for angle 4',
          )
        }
      } else {
        setPoseReady(true)
        setStatusHint('Tap Complete below, then blink or nod slightly')
      }
    }, 220)
    return () => clearInterval(id)
  }, [open, ready, stepIdx])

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
    const v = videoRef.current
    const lumaNow = v ? sampleLuma48(v) : null
    const blob = await grabFrame()
    if (!blob) return setError('Camera frame not ready yet.')

    if (stepIdx === 0) {
      baseLumaRef.current = lumaNow
    } else if (stepIdx >= 1 && stepIdx <= 3 && !poseReady && nudgeCountRef.current < 1) {
      nudgeCountRef.current += 1
      setError('Hold a slightly more distinct head turn (~15–25°) so every saved angle protects you better — or tap Capture again to proceed.')
      return
    }

    if (stepIdx < STEPS.length - 1) {
      nudgeCountRef.current = 0
      const previewUrl = URL.createObjectURL(blob)
      setCaptured((prev) => [...prev, { blob, previewUrl, luma: lumaNow }])
      setStepIdx((i) => i + 1)
      return
    }

    // Step 5 (Final): multi-frame 1-second live burst to pick peak natural blink/head motion
    setBusy(true)
    setStatusHint('Blink once or nod gently right now...')
    try {
      const burst: { blob: Blob; luma: Float32Array | null }[] = [{ blob, luma: lumaNow }]
      for (const delayMs of [380, 420]) {
        await new Promise((r) => window.setTimeout(r, delayMs))
        const nextLuma = videoRef.current ? sampleLuma48(videoRef.current) : null
        const nextBlob = await grabFrame()
        if (nextBlob) burst.push({ blob: nextBlob, luma: nextLuma })
      }
      let frameA = burst[0].blob
      let frameB = burst[burst.length - 1].blob
      let bestMotion = -1
      for (let i = 0; i < burst.length; i++) {
        for (let j = i + 1; j < burst.length; j++) {
          const d = lumaMeanDiff(burst[i].luma, burst[j].luma)
          if (d > bestMotion) {
            bestMotion = d
            frameA = burst[i].blob
            frameB = burst[j].blob
          }
        }
      }
      const allBlobs = [...captured.map((c) => c.blob), frameA]
      const form = new FormData()
      allBlobs.forEach((b, idx) => form.append('files', new File([b], `angle-${idx + 1}.jpg`, { type: 'image/jpeg' })))
      if (frameB) {
        form.append('liveness_frame', new File([frameB], 'liveness.jpg', { type: 'image/jpeg' }))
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

        <div className="relative overflow-hidden rounded-lg bg-[#0b0f14] ring-1 ring-white/15">
          <video
            ref={videoRef}
            poster={TRANSPARENT_POSTER}
            autoPlay
            muted
            playsInline
            controls={false}
            onLoadedMetadata={() => {
              if (videoRef.current && videoRef.current.videoWidth > 0) setReady(true)
            }}
            onLoadedData={() => setReady(true)}
            onCanPlay={() => setReady(true)}
            onPlaying={() => setReady(true)}
            className="aspect-video w-full bg-[#0b0f14] object-cover"
          />
          {!ready && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0b0f14] text-xs text-slate-300">
              <RefreshCw size={22} className="animate-spin text-cyan" />
              <span>Initializing {facing === 'user' ? 'front' : 'back'} camera...</span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className={`h-36 w-28 rounded-full border-2 border-dashed transition-colors ${poseReady ? 'border-lime/80' : 'border-cyan/70'}`} />
          </div>
        </div>

        {ready && statusHint && (
          <div className={`flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-[11px] font-medium ${
            poseReady
              ? 'border-lime/40 bg-lime/10 text-lime'
              : 'border-amber-400/40 bg-amber-500/10 text-amber-200'
          }`}>
            <span>{statusHint}</span>
            {stepIdx >= 1 && stepIdx <= 3 && <span className="shrink-0 font-mono text-[10px]">Pose {poseDiffPct}%</span>}
          </div>
        )}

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
                  baseLumaRef.current = null
                  nudgeCountRef.current = 0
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
