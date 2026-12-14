import { AlertCircle, Camera, RefreshCw, UserCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SecureImage } from './SecureImage'

const TRANSPARENT_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

export function FaceCapture({
  previewUrl,
  onCapture,
  label = 'Assign live face',
  requireMasterPin = false,
}: {
  previewUrl: string | null
  onCapture: (file: File, preview: string, pin?: string) => void | Promise<void>
  label?: string
  requireMasterPin?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pinInput, setPinInput] = useState('')
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)

  const stopCamera = () => {
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = false
    stream.current?.getTracks().forEach((t) => t.stop())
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
    let readyPoll: number | null = null

    async function acquireStream(): Promise<MediaStream> {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
      } catch {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      }
    }

    async function start() {
      setError('')
      setReady(false)
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Live camera is not supported in this browser or WebView.')
        return
      }
      // Give Android WebView 120ms to release any background camera session cleanly
      await new Promise((r) => window.setTimeout(r, 120))
      if (cancelled) return
      try {
        let nextStream: MediaStream
        try {
          nextStream = await acquireStream()
        } catch {
          await new Promise((r) => window.setTimeout(r, 350))
          if (cancelled) return
          nextStream = await acquireStream()
        }
        if (cancelled) {
          nextStream.getTracks().forEach((t) => t.stop())
          return
        }
        stream.current = nextStream
        if (video.current) {
          video.current.srcObject = nextStream
          await video.current.play().catch(() => {})
          readyPoll = window.setInterval(() => {
            const v = video.current
            if (!cancelled && v && v.videoWidth > 0 && v.readyState >= 2) {
              setReady(true)
              if (readyPoll !== null) {
                clearInterval(readyPoll)
                readyPoll = null
              }
            }
          }, 150)
        }
      } catch {
        if (!cancelled) setError(`Camera permission was denied or ${facing === 'user' ? 'front' : 'back'} camera is temporarily busy. Tap Switch or Retry.`)
      }
    }
    void start()
    return () => {
      cancelled = true
      document.documentElement.style.overflow = prevHtml
      document.body.style.overflow = prevBody
      if (readyPoll !== null) clearInterval(readyPoll)
      stopCamera()
    }
  }, [open, facing])

  const sessionPin = typeof window !== 'undefined' ? sessionStorage.getItem('zolguard_session_pin') || '' : ''
  const needsPin = requireMasterPin && !sessionPin

  const capture = () => {
    if (!video.current || !ready || video.current.videoWidth === 0 || saving) {
      setError('Camera is still starting. Wait a moment and tap Capture Face again.')
      return
    }
    const activePin = (pinInput.trim() || sessionPin).trim()
    if (requireMasterPin && activePin.length < 4) {
      setError('Enter your active 4–8 digit Master Security PIN above to authorize saving.')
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
      setError('Could not initialize camera canvas. Please retry.')
      return
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(video.current, 0, 0, canvas.width, canvas.height)

    const finalize = async (blob: Blob) => {
      const file = new File([blob], 'live-face.jpg', { type: 'image/jpeg' })
      const url = URL.createObjectURL(file)
      setSaving(true)
      setError('')
      try {
        await Promise.resolve(onCapture(file, url, activePin || undefined))
        close()
      } catch (err) {
        URL.revokeObjectURL(url)
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not save face photo. Verify your Master Security PIN and try again.'
        setError(msg)
        setSaving(false)
      }
    }

    canvas.toBlob(
      (blob) => {
        if (blob && blob.size > 0) {
          void finalize(blob)
          return
        }
        // Android WebView fallback via dataURL when toBlob returns null/empty
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.94)
          const b64 = dataUrl.split(',')[1] || ''
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          void finalize(new Blob([bytes], { type: 'image/jpeg' }))
        } catch {
          setError('Could not encode captured photo. Please try again.')
        }
      },
      'image/jpeg',
      0.94,
    )
  }

  return (
    <div className="flex items-center gap-3">
      {previewUrl ? (
        <SecureImage
          src={previewUrl}
          alt="Captured face"
          className="h-12 w-12 shrink-0 rounded-full border-2 border-lime object-cover"
          fallback={
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-dashed border-cyan/50 bg-cyan/10 text-cyan">
              <Camera size={18} />
            </div>
          }
        />
      ) : (
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-dashed border-cyan/50 bg-cyan/10 text-cyan">
          <Camera size={18} />
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold ${
          previewUrl ? 'border border-lime/50 bg-lime/10 text-lime' : 'border border-cyan/50 bg-cyan/10 text-cyan'
        }`}
      >
        {previewUrl ? <><RefreshCw size={14} /> Retake live face</> : <><Camera size={14} /> {label}</>}
      </button>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto overscroll-contain bg-black/85 p-3 backdrop-blur-sm sm:items-center sm:p-4">
            <div className="glass my-auto w-full max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-xl p-4 shadow-2xl sm:p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <UserCheck size={18} className="text-cyan" />
                  <h3 className="font-semibold">Live Face Enrollment</h3>
                </div>
                <button type="button" onClick={close} className="rounded p-1 text-slate-400 hover:text-white">
                  <X size={18} />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Look directly into the camera, enter your Master PIN if prompted, then tap Capture Face.
              </p>
              {needsPin && (
                <div className="mt-3">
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
              <div className="relative mt-3 overflow-hidden rounded-lg bg-[#0b0f14]">
                <video
                  ref={video}
                  poster={TRANSPARENT_POSTER}
                  autoPlay
                  muted
                  playsInline
                  controls={false}
                  onLoadedMetadata={() => {
                    if (video.current && video.current.videoWidth > 0) setReady(true)
                  }}
                  onLoadedData={() => setReady(true)}
                  onCanPlay={() => setReady(true)}
                  onPlaying={() => setReady(true)}
                  className="aspect-square max-h-[36dvh] w-full bg-[#0b0f14] object-cover sm:max-h-[45dvh]"
                />
                {!ready && !error && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0b0f14] text-xs text-slate-300">
                    <RefreshCw size={24} className="animate-spin text-cyan" />
                    <span>Initializing {facing === 'user' ? 'front' : 'back'} camera...</span>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="h-44 w-44 rounded-full border-2 border-dashed border-cyan/70" />
                </div>
              </div>
              {!ready && !error && <p className="mt-3 text-xs text-slate-400">Warming up live feed...</p>}
              {error && (
                <div className="mt-3 flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-3 text-xs text-coral">
                  <AlertCircle size={15} className="mt-0.5 shrink-0" />
                  <p>{error}</p>
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                  className="inline-flex items-center gap-1.5 rounded-md border border-cyan/40 bg-cyan/10 px-3 py-2 text-xs font-medium text-cyan hover:bg-cyan/20"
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
                    className="rounded-md bg-cyan px-4 py-2 text-xs font-semibold text-ink disabled:opacity-50"
                  >
                    {saving ? 'Saving to Vault...' : 'Capture Face'}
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
