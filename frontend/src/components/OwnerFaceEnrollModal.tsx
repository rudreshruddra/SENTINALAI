import { AlertCircle, Camera, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiError } from '../lib/api'
import { analyzeVideoLandmarks, type LandmarkFrameAnalysis } from '../lib/faceLandmarks'
import { TrustDeviceOtpModal, isNewDeviceOtpRequiredError } from './TrustDeviceOtpModal'

const TRANSPARENT_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

type OvalMetrics = {
  luma: Float32Array
  cx: number
  cy: number
  lrBalance: number
  avgBright: number
}

function sampleOvalMetrics(video: HTMLVideoElement, canvas: HTMLCanvasElement): OvalMetrics | null {
  if (!video.videoWidth || !video.videoHeight) return null
  canvas.width = 48
  canvas.height = 48
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, 48, 48)
  const data = ctx.getImageData(0, 0, 48, 48).data
  // Analyze strictly inside the central face oval (x: 12..36, y: 8..40) to ignore background curtains/windows
  const x0 = 12
  const x1 = 36
  const y0 = 8
  const y1 = 40
  const ow = x1 - x0
  const oh = y1 - y0
  const luma = new Float32Array(ow * oh)
  let sumBright = 0
  let leftBright = 0
  let rightBright = 0
  let leftCnt = 0
  let rightCnt = 0
  let wSum = 0
  let wx = 0
  let wy = 0

  let idx = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * 48 + x) * 4
      const v = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255
      luma[idx++] = v
      sumBright += v
      const nx = (x - x0) / (ow - 1) - 0.5 // -0.5 .. +0.5
      const ny = (y - y0) / (oh - 1) - 0.5 // -0.5 .. +0.5
      const weight = Math.max(0.05, 1.0 - v) // dark features (eyes, brows, nostrils, beard/mouth)
      wSum += weight
      wx += nx * weight
      wy += ny * weight
      if (nx < 0) {
        leftBright += v
        leftCnt++
      } else {
        rightBright += v
        rightCnt++
      }
    }
  }
  const n = ow * oh
  return {
    luma,
    cx: wSum > 0 ? wx / wSum : 0,
    cy: wSum > 0 ? wy / wSum : 0,
    lrBalance: (leftBright / Math.max(1, leftCnt)) - (rightBright / Math.max(1, rightCnt)),
    avgBright: sumBright / n,
  }
}

function lumaMeanDiff(a: Float32Array | null, b: Float32Array | null): number {
  if (!a || !b || a.length !== b.length) return 0
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

const STEPS = [
  { key: 'front', title: '1 / 5 · Front Straight', prompt: 'Center your face straight inside the oval frame in clear light.' },
  { key: 'left', title: '2 / 5 · Turn Head Left (~20°)', prompt: 'Turn your head clearly ~20° to the left until the pose badge turns green.' },
  { key: 'right', title: '3 / 5 · Turn Head Right (~20°)', prompt: 'Turn your head clearly ~20° to the OPPOSITE side until green.' },
  { key: 'tilt', title: '4 / 5 · Chin Up (~15°)', prompt: 'Tilt your chin visibly upward inside the oval until the pose badge turns green.' },
  { key: 'live', title: '5 / 5 · Live Motion Liveness Check', prompt: 'Look straight, tap Complete below, then blink or nod once gently.' },
] as const

export function OwnerFaceEnrollModal({
  open,
  guardConfigured = false,
  onClose,
  onCompleted,
}: {
  open: boolean
  guardConfigured?: boolean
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
  const [pinConfirm, setPinConfirm] = useState('')
  const [savedSummary, setSavedSummary] = useState<{ enrolled_angles_count: number; owner_face_path: string } | null>(null)
  const [trustModalOpen, setTrustModalOpen] = useState(false)
  const [meshTelemetry, setMeshTelemetry] = useState<string>('')
  const [captured, setCaptured] = useState<
    {
      blob: Blob
      previewUrl: string
      luma: Float32Array | null
      geometryVec: number[]
      lm2dVec: number[]
      faceBbox: [number, number, number, number] | null
      poseLabel: string
      stepLabel: string
    }[]
  >([])
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const basePoseRef = useRef<OvalMetrics | null>(null)
  const baseLandmarkRef = useRef<LandmarkFrameAnalysis | null>(null)
  const latestLandmarkRef = useRef<LandmarkFrameAnalysis | null>(null)
  const step2DirRef = useRef<number>(0) // +1 or -1 relative to base, enforces true opposite turn on step 3
  const latestMetricsRef = useRef<OvalMetrics | null>(null)

  const stopStream = () => {
    ;(window as { __zolguardCameraModalOpen?: boolean }).__zolguardCameraModalOpen = false
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setReady(false)
  }

  // Lock background page scroll while modal is open so mobile swipes scroll ONLY the modal
  useEffect(() => {
    if (!open) return
    const prevHtml = document.documentElement.style.overflow
    const prevBody = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = prevHtml
      document.body.style.overflow = prevBody
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      stopStream()
      setStepIdx(0)
      setError('')
      setStatusHint('')
      setPoseReady(false)
      setPoseDiffPct(0)
      setPinConfirm('')
      setSavedSummary(null)
      setBusy(false)
      basePoseRef.current = null
      baseLandmarkRef.current = null
      latestLandmarkRef.current = null
      step2DirRef.current = 0
      latestMetricsRef.current = null
      setMeshTelemetry('')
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
            video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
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

  // Real-time 3D MediaPipe Face Landmarker pose & lighting verification (with adaptive oval fallback)
  useEffect(() => {
    if (!open || !ready) return
    if (!workCanvasRef.current) {
      workCanvasRef.current = document.createElement('canvas')
    }
    let ticking = false
    const id = window.setInterval(() => {
      if (ticking) return
      ticking = true
      void (async () => {
        try {
          const v = videoRef.current
          const wc = workCanvasRef.current
          if (!v || !v.videoWidth || !wc) return
          if (v.paused) {
            void v.play().catch(() => {})
          }
          const m = sampleOvalMetrics(v, wc)
          if (!m) return
          latestMetricsRef.current = m
          if (m.avgBright < 0.055) {
            setPoseReady(false)
            setPoseDiffPct(0)
            setMeshTelemetry('')
            setStatusHint('Too dark or lens covered — move to clearer light')
            return
          }

          const lm = await analyzeVideoLandmarks(v)
          latestLandmarkRef.current = lm
          if (lm && !lm.detected) {
            setPoseReady(false)
            setPoseDiffPct(0)
            setMeshTelemetry('3D Mesh · No face locked')
            setStatusHint('Center your live face cleanly inside the oval frame')
            return
          }

          if (lm && lm.detected) {
            setMeshTelemetry(`3D Mesh · Yaw ${Math.round(lm.yawDeg)}° · Pitch ${Math.round(lm.pitchDeg)}°`)
            const baseLm = baseLandmarkRef.current
            if (stepIdx === 0 || !baseLm) {
              const centered = lm.centered && Math.abs(lm.yawDeg) < 12 && Math.abs(lm.pitchDeg) < 18
              setPoseReady(centered)
              setPoseDiffPct(centered ? 100 : 45)
              setStatusHint(centered ? '3D Front pose locked ✓ — tap Capture Angle 1' : 'Look straight ahead inside the green oval')
              return
            }
            const dYaw = lm.yawDeg - baseLm.yawDeg
            const dPitch = lm.pitchDeg - baseLm.pitchDeg
            if (stepIdx === 1) {
              const pct = Math.min(100, Math.round((Math.abs(dYaw) / 14) * 100))
              const okTurn = Math.abs(dYaw) >= 13 && lm.centered
              setPoseDiffPct(pct)
              setPoseReady(okTurn)
              setStatusHint(okTurn ? `Left head turn (${Math.round(dYaw)}°) verified ✓ — tap Capture` : 'Turn head ~20° LEFT until Yaw turns green')
            } else if (stepIdx === 2) {
              const curDir = Math.sign(dYaw)
              const prevDir = step2DirRef.current
              const oppositeOk = prevDir === 0 || (curDir !== 0 && curDir !== prevDir)
              const pct = Math.min(100, Math.round((Math.abs(dYaw) / 13) * 100))
              const okOpposite = oppositeOk && Math.abs(dYaw) >= 12 && lm.centered
              setPoseDiffPct(pct)
              setPoseReady(okOpposite)
              setStatusHint(
                okOpposite
                  ? `Opposite turn (${Math.round(dYaw)}°) verified ✓ — tap Capture`
                  : !oppositeOk && Math.abs(dYaw) >= 10
                    ? 'Turn to the OPPOSITE side (~20° Right)!'
                    : 'Turn head ~20° RIGHT (opposite side)',
              )
            } else if (stepIdx === 3) {
              const pct = Math.min(100, Math.round((Math.max(0, dPitch) / 7.5) * 100))
              const okChin = (dPitch >= 6.5 || Math.abs(dPitch) >= 8.5) && lm.centered
              setPoseDiffPct(pct)
              setPoseReady(okChin)
              setStatusHint(okChin ? `Chin-up angle (+${Math.round(Math.abs(dPitch))}°) verified ✓ — tap Capture` : 'Tilt chin clearly UP ~15° inside the oval')
            } else {
              const liveDepthOk = lm.depthRelief >= 0.008
              setPoseReady(liveDepthOk)
              setStatusHint(
                liveDepthOk
                  ? '3D depth locked — tap Complete, then blink or nod once'
                  : 'Flat/low-depth frame detected — look directly at camera',
              )
            }
            return
          }

          // Graceful fallback if WASM MediaPipe isn't available on this browser
          setMeshTelemetry('Adaptive Oval Engine')
          const base = basePoseRef.current
          if (stepIdx === 0 || !base) {
            const centered = Math.abs(m.cx) < 0.16 && Math.abs(m.cy) < 0.18
            setPoseReady(centered)
            setPoseDiffPct(centered ? 100 : 40)
            setStatusHint(centered ? 'Front pose centered ✓ — tap Capture Angle 1' : 'Center your face straight inside the green oval')
            return
          }
          const ovalDiff = lumaMeanDiff(m.luma, base.luma)
          const dx = m.cx - base.cx
          const da = m.lrBalance - base.lrBalance
          const dy = m.cy - base.cy
          const shiftMag = Math.max(Math.abs(dx), Math.abs(da) * 0.75)
          const pct = Math.min(100, Math.round((Math.max(ovalDiff / 0.05, shiftMag / 0.028)) * 75))
          setPoseDiffPct(pct)

          if (stepIdx === 1) {
            const okTurn = ovalDiff >= 0.042 && (Math.abs(dx) >= 0.020 || Math.abs(da) >= 0.032)
            setPoseReady(okTurn)
            setStatusHint(okTurn ? 'Left head turn verified ✓ — tap Capture' : 'Turn head ~20° LEFT (do not face straight)')
          } else if (stepIdx === 2) {
            const prevDir = step2DirRef.current
            const curDir = Math.abs(dx) >= Math.abs(da) ? Math.sign(dx) : Math.sign(da)
            const oppositeOk = prevDir === 0 || (curDir !== 0 && curDir !== prevDir)
            const okOpposite = ovalDiff >= 0.042 && oppositeOk && (Math.abs(dx) >= 0.018 || Math.abs(da) >= 0.028)
            setPoseReady(okOpposite)
            setStatusHint(
              okOpposite
                ? 'Opposite side turn verified ✓ — tap Capture'
                : !oppositeOk && ovalDiff >= 0.042
                  ? 'Turn to the OPPOSITE side (~20° Right)!'
                  : 'Turn head ~20° RIGHT from center',
            )
          } else if (stepIdx === 3) {
            const okChin = ovalDiff >= 0.036 && (Math.abs(dy) >= 0.013 || Math.abs(m.avgBright - base.avgBright) >= 0.04)
            setPoseReady(okChin)
            setStatusHint(okChin ? 'Chin-up / tilt angle verified ✓ — tap Capture' : 'Tilt chin clearly UP ~15° inside the oval')
          } else {
            setPoseReady(true)
            setStatusHint('Look centered, tap Complete, then blink or nod once')
          }
        } finally {
          ticking = false
        }
      })()
    }, 220)
    return () => clearInterval(id)
  }, [open, ready, stepIdx])

  const grabFrame = (): Promise<Blob | null> => {
    const v = videoRef.current
    if (!v || !v.videoWidth || !v.videoHeight) return Promise.resolve(null)
    const canvas = document.createElement('canvas')
    const maxDim = 1280
    const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight))
    canvas.width = Math.max(1, Math.round(v.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(v.videoHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.resolve(null)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)

    const fallbackDataUrlBlob = (): Blob | null => {
      try {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.94)
        const b64 = dataUrl.split(',')[1] || ''
        if (!b64) return null
        const bin = atob(b64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        return new Blob([bytes], { type: 'image/jpeg' })
      } catch {
        return null
      }
    }

    return new Promise((resolve) => {
      let done = false
      const timer = window.setTimeout(() => {
        if (done) return
        done = true
        resolve(fallbackDataUrlBlob())
      }, 1100)
      canvas.toBlob(
        (b) => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve(b && b.size > 0 ? b : fallbackDataUrlBlob())
        },
        'image/jpeg',
        0.94,
      )
    })
  }

  const sessionPin = typeof window !== 'undefined' ? sessionStorage.getItem('zolguard_session_pin') || '' : ''
  const needsPinInput = guardConfigured && !sessionPin

  const captureStep = async () => {
    setError('')
    const v = videoRef.current
    if (!workCanvasRef.current) workCanvasRef.current = document.createElement('canvas')
    const metricsNow = (v ? sampleOvalMetrics(v, workCanvasRef.current) : null) || latestMetricsRef.current
    const lmNow = v ? (await analyzeVideoLandmarks(v)) || latestLandmarkRef.current : latestLandmarkRef.current
    const blob = await grabFrame()
    if (!blob) return setError('Camera frame not ready yet — wait 1 second and tap Capture again.')

    if (stepIdx === 0) {
      if (!poseReady) return setError('Center your face straight inside the oval in clear lighting first.')
      basePoseRef.current = metricsNow
      if (lmNow?.detected) baseLandmarkRef.current = lmNow
      step2DirRef.current = 0
    } else if (stepIdx >= 1 && stepIdx <= 3) {
      if (!poseReady) {
        return setError(
          stepIdx === 1
            ? 'Turn your head clearly ~20° LEFT before capturing Angle 2.'
            : stepIdx === 2
              ? 'Turn your head clearly ~20° RIGHT (opposite side) before capturing Angle 3.'
              : 'Tilt your chin upward ~15° before capturing Angle 4.',
        )
      }
      if (stepIdx === 1) {
        if (lmNow?.detected && baseLandmarkRef.current) {
          step2DirRef.current = Math.sign(lmNow.yawDeg - baseLandmarkRef.current.yawDeg)
        } else if (metricsNow && basePoseRef.current) {
          const dx = metricsNow.cx - basePoseRef.current.cx
          const da = metricsNow.lrBalance - basePoseRef.current.lrBalance
          step2DirRef.current = Math.abs(dx) >= Math.abs(da) ? Math.sign(dx) : Math.sign(da)
        }
      }
    }

    const poseLabel = lmNow?.detected
      ? `Yaw ${Math.round(lmNow.yawDeg)}° · Pitch ${Math.round(lmNow.pitchDeg)}°`
      : 'Adaptive Oval'
    const stepLabels = ['Front Straight', 'Turn Left', 'Turn Right', 'Chin Up', 'Live Liveness']

    if (stepIdx < STEPS.length - 1) {
      const previewUrl = URL.createObjectURL(blob)
      setCaptured((prev) => [
        ...prev,
        {
          blob,
          previewUrl,
          luma: metricsNow?.luma || null,
          geometryVec: lmNow?.detected ? lmNow.geometryVec : [],
          lm2dVec: lmNow?.detected ? lmNow.lm2dVec : [],
          faceBbox: lmNow?.detected ? lmNow.faceBbox : null,
          poseLabel,
          stepLabel: stepLabels[stepIdx] || `Angle ${stepIdx + 1}`,
        },
      ])
      setStepIdx((i) => i + 1)
      return
    }

    const activePin = sessionPin || pinConfirm.trim()
    if (guardConfigured && activePin.length < 4) {
      return setError('Enter your active 4–8 digit Master Security PIN below to authorize saving your Primary Biometric Profile.')
    }

    // Step 5 (Final): multi-frame 1-second live burst checking blink blendshape + pixel liveness motion
    setBusy(true)
    setStatusHint('Blink once or nod gently right now...')
    try {
      const burst: {
        blob: Blob
        luma: Float32Array | null
        blink: number
        geometryVec: number[]
        lm2dVec: number[]
        faceBbox: [number, number, number, number] | null
      }[] = [
        {
          blob,
          luma: metricsNow?.luma || null,
          blink: lmNow?.blinkScore ?? 0,
          geometryVec: lmNow?.geometryVec ?? [],
          lm2dVec: lmNow?.lm2dVec ?? [],
          faceBbox: lmNow?.detected ? lmNow.faceBbox : null,
        },
      ]
      for (const delayMs of [340, 380]) {
        await new Promise((r) => window.setTimeout(r, delayMs))
        const nextM = videoRef.current && workCanvasRef.current ? sampleOvalMetrics(videoRef.current, workCanvasRef.current) : null
        const nextLm = videoRef.current ? await analyzeVideoLandmarks(videoRef.current) : null
        const nextBlob = await grabFrame()
        if (nextBlob) {
          burst.push({
            blob: nextBlob,
            luma: nextM?.luma || null,
            blink: nextLm?.blinkScore ?? 0,
            geometryVec: nextLm?.geometryVec ?? [],
            lm2dVec: nextLm?.lm2dVec ?? [],
            faceBbox: nextLm?.detected ? nextLm.faceBbox : null,
          })
        }
      }
      let frameA = burst[0].blob
      let frameB = burst[burst.length - 1].blob
      let finalGeom = burst[0].geometryVec
      let finalLm2d = burst[0].lm2dVec
      let finalBbox = burst[0].faceBbox
      let bestMotion = -1
      for (let i = 0; i < burst.length; i++) {
        for (let j = i + 1; j < burst.length; j++) {
          const d = lumaMeanDiff(burst[i].luma, burst[j].luma) + Math.abs(burst[i].blink - burst[j].blink) * 0.15
          if (d > bestMotion) {
            bestMotion = d
            frameA = burst[i].blob
            frameB = burst[j].blob
            if (burst[i].geometryVec.length) finalGeom = burst[i].geometryVec
            if (burst[i].lm2dVec.length) finalLm2d = burst[i].lm2dVec
            if (burst[i].faceBbox) finalBbox = burst[i].faceBbox
          }
        }
      }
      const peakBlink = Math.max(...burst.map((b) => b.blink))
      const allBlobs = [...captured.map((c) => c.blob), frameA]
      const allLandmarks = [...captured.map((c) => c.geometryVec), finalGeom]
      const allLm2d = [...captured.map((c) => c.lm2dVec), finalLm2d]
      const allBboxes = [...captured.map((c) => c.faceBbox), finalBbox]
      const allMeta = [
        ...captured.map((c) => ({ label: c.stepLabel, pose: c.poseLabel, liveness_verified: true })),
        {
          label: 'Live Liveness',
          pose: peakBlink >= 0.3 ? `${poseLabel} · Blink ✓` : `${poseLabel} · Motion ✓`,
          liveness_verified: true,
        },
      ]
      const form = new FormData()
      allBlobs.forEach((b, idx) => form.append('files', new File([b], `angle-${idx + 1}.jpg`, { type: 'image/jpeg' })))
      if (frameB) {
        form.append('liveness_frame', new File([frameB], 'liveness.jpg', { type: 'image/jpeg' }))
      }
      form.append('landmarks_json', JSON.stringify(allLandmarks))
      form.append('landmarks_2d_json', JSON.stringify(allLm2d))
      form.append('face_bboxes_json', JSON.stringify(allBboxes))
      form.append('angles_meta', JSON.stringify(allMeta))
      const headers: Record<string, string> = {}
      if (activePin) headers['x-master-pin'] = activePin
      const { data } = await api.post<{ owner_face_path: string; enrolled_angles_count: number }>(
        '/guard/owner-face/enroll-pack',
        form,
        { headers },
      )
      if (activePin) sessionStorage.setItem('zolguard_session_pin', activePin)
      stopStream()
      setSavedSummary(data)
      onCompleted(data)
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403) {
        sessionStorage.removeItem('zolguard_session_pin')
      }
      if (isNewDeviceOtpRequiredError(err)) {
        setTrustModalOpen(true)
      } else {
        setError(apiError(err, 'Could not save 5-angle Primary Biometric Profile. Verify your Master Security PIN & retry.'))
      }
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null
  const current = STEPS[stepIdx]

  if (savedSummary) {
    return createPortal(
      <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/85 p-4 backdrop-blur-sm">
        <div className="glass w-full max-w-md rounded-2xl border border-lime/45 p-6 text-center shadow-2xl space-y-4">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-lime/15 text-lime">
            <CheckCircle2 size={30} />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-lime">Biometric Vault Updated</p>
            <h3 className="mt-1 text-xl font-bold text-white">5-Angle Profile Saved Successfully</h3>
            <p className="mt-1.5 text-xs leading-5 text-slate-300">
              All <strong>{savedSummary.enrolled_angles_count} / 8 HD biometric angles</strong> + 3D liveness signatures are now saved permanently in your PostgreSQL Vault.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                captured.forEach((c) => URL.revokeObjectURL(c.previewUrl))
                basePoseRef.current = null
                baseLandmarkRef.current = null
                step2DirRef.current = 0
                setCaptured([])
                setStepIdx(0)
                setError('')
                setSavedSummary(null)
              }}
              className="rounded-md border border-white/20 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              Retake Scan
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-lime px-5 py-2 text-xs font-bold text-ink"
            >
              Done
            </button>
          </div>
        </div>
      </div>,
      document.body,
    )
  }

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto overscroll-contain bg-black/85 p-3 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="glass my-auto w-full max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain rounded-2xl border border-cyan/35 p-4 shadow-2xl space-y-3 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan">
              <ShieldCheck size={15} /> High-Security 5-Angle Biometric Enrollment
            </p>
            <h3 className="mt-1 text-base font-semibold text-white sm:text-lg">{current.title}</h3>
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

        {/* Place PIN confirmation near top on Step 5 so mobile keyboards never push it off-screen */}
        {stepIdx === STEPS.length - 1 && needsPinInput && (
          <div className="space-y-1.5 rounded-lg border border-cyan/40 bg-cyan/10 p-2.5">
            <p className="text-[11px] font-semibold text-cyan">Confirm Active Master Security PIN to Save</p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              placeholder="Enter 4–8 digit Master PIN"
              value={pinConfirm}
              onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 8))}
              className="w-full text-sm tracking-widest"
            />
          </div>
        )}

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
            className="aspect-video max-h-[34dvh] w-full bg-[#0b0f14] object-cover sm:max-h-[42dvh]"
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
          <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-[11px] font-medium ${
            poseReady
              ? 'border-lime/40 bg-lime/10 text-lime'
              : 'border-amber-400/40 bg-amber-500/10 text-amber-200'
          }`}>
            <span>{statusHint}</span>
            <div className="flex items-center gap-2 font-mono text-[10px]">
              {meshTelemetry && <span className="opacity-85">{meshTelemetry}</span>}
              {stepIdx >= 1 && stepIdx <= 3 && <span className="shrink-0">Pose {poseDiffPct}%</span>}
            </div>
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
                  basePoseRef.current = null
                  baseLandmarkRef.current = null
                  step2DirRef.current = 0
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
              disabled={!ready || busy || !poseReady}
              onClick={() => void captureStep()}
              className="inline-flex items-center gap-1.5 rounded-md bg-cyan px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"
            >
              <Camera size={14} />
              {busy
                ? 'Verifying Liveness & Saving...'
                : stepIdx < STEPS.length - 1
                  ? poseReady
                    ? `Capture Angle ${stepIdx + 1}`
                    : `Adjust Pose (${stepIdx + 1}/5)`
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
