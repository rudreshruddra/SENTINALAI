import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export type LandmarkFrameAnalysis = {
  detected: boolean
  yawDeg: number
  pitchDeg: number
  centered: boolean
  blinkScore: number
  depthRelief: number
  faceWidthRatio: number
  geometryVec: number[]
  engine: 'mediapipe_3d'
}

type Pt = { x: number; y: number; z?: number }

let landmarkerPromise: Promise<FaceLandmarker | null> | null = null
let lastTimestampMs = 0

function resolveMediaPipeAssets(): { wasmBase: string; modelUrl: string } {
  const rawBase = import.meta.env.BASE_URL || '/'
  const prefix = rawBase !== '/' ? rawBase.replace(/\/$/, '') : ''
  return {
    wasmBase: `${prefix}/mediapipe/wasm`,
    modelUrl: `${prefix}/mediapipe/face_landmarker.task`,
  }
}

export async function getFaceLandmarker(): Promise<FaceLandmarker | null> {
  if (typeof window === 'undefined') return null
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { wasmBase, modelUrl } = resolveMediaPipeAssets()
      const vision = await FilesetResolver.forVisionTasks(wasmBase)
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          return await FaceLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: modelUrl, delegate },
            runningMode: 'VIDEO',
            numFaces: 1,
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
            outputFaceBlendshapes: true,
          })
        } catch {
          // Try CPU fallback if WebGL delegate fails on older Android WebView
        }
      }
      return null
    })().catch(() => null)
  }
  return landmarkerPromise
}

function d2(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function d3(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))
}

function buildGeometryVector(lm: Pt[]): number[] {
  const lEyeOut = lm[33]
  const lEyeIn = lm[133]
  const rEyeIn = lm[362]
  const rEyeOut = lm[263]
  const noseTip = lm[1]
  const subNasale = lm[2]
  const brow = lm[9]
  const forehead = lm[10]
  const chin = lm[152]
  const lCheek = lm[234]
  const rCheek = lm[454]
  const lJaw = lm[58]
  const rJaw = lm[288]
  const lMouth = lm[61]
  const rMouth = lm[291]
  const uLip = lm[13]
  const lLip = lm[14]

  const iod = d2(lEyeOut, rEyeOut) || 0.2
  const norm = (a: Pt, b: Pt) => Math.round((d3(a, b) / iod) * 10000) / 10000

  return [
    norm(lEyeOut, lEyeIn),
    norm(rEyeIn, rEyeOut),
    norm(lEyeIn, rEyeIn),
    norm(brow, noseTip),
    norm(brow, subNasale),
    norm(forehead, chin),
    norm(lCheek, rCheek),
    norm(lJaw, rJaw),
    norm(lMouth, rMouth),
    norm(subNasale, uLip),
    norm(lLip, chin),
    norm(lEyeOut, noseTip),
    norm(rEyeOut, noseTip),
    norm(lMouth, noseTip),
    norm(rMouth, noseTip),
    norm(lJaw, chin),
    norm(rJaw, chin),
    norm(lCheek, noseTip),
    norm(rCheek, noseTip),
    norm(forehead, brow),
  ]
}

export async function analyzeVideoLandmarks(video: HTMLVideoElement): Promise<LandmarkFrameAnalysis | null> {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null
  const detector = await getFaceLandmarker()
  if (!detector) return null

  const now = performance.now()
  const ts = now > lastTimestampMs ? now : lastTimestampMs + 1
  lastTimestampMs = ts

  try {
    const res = detector.detectForVideo(video, ts)
    const lm = res.faceLandmarks?.[0]
    if (!lm || lm.length < 460) {
      return {
        detected: false,
        yawDeg: 0,
        pitchDeg: 0,
        centered: false,
        blinkScore: 0,
        depthRelief: 0,
        faceWidthRatio: 0,
        geometryVec: [],
        engine: 'mediapipe_3d',
      }
    }

    const noseTip = lm[1]
    const forehead = lm[10]
    const chin = lm[152]
    const lCheek = lm[234]
    const rCheek = lm[454]

    const faceWidth = d2(lCheek, rCheek) || 0.25
    const faceHeight = d2(forehead, chin) || 0.3
    const midCheekX = (lCheek.x + rCheek.x) / 2
    const midFaceY = (forehead.y + chin.y) / 2

    const yawDeg = ((noseTip.x - midCheekX) / faceWidth) * 90
    const pitchDeg = ((midFaceY - noseTip.y) / faceHeight) * 75
    const centered =
      Math.abs(midCheekX - 0.5) < 0.22 &&
      Math.abs(midFaceY - 0.5) < 0.24 &&
      faceWidth >= 0.16 &&
      faceWidth <= 0.85

    let blinkScore = 0
    const cats = res.faceBlendshapes?.[0]?.categories
    if (cats && cats.length > 0) {
      const lBlink = cats.find((c) => c.categoryName === 'eyeBlinkLeft')?.score ?? 0
      const rBlink = cats.find((c) => c.categoryName === 'eyeBlinkRight')?.score ?? 0
      blinkScore = Math.max(lBlink, rBlink)
    } else {
      const earL = d2(lm[159], lm[145]) / (d2(lm[33], lm[133]) || 0.05)
      const earR = d2(lm[386], lm[374]) / (d2(lm[362], lm[263]) || 0.05)
      blinkScore = Math.max(0, Math.min(1, 1 - Math.min(earL, earR) * 2.2))
    }

    const avgCheekZ = ((lCheek.z ?? 0) + (rCheek.z ?? 0)) / 2
    const depthRelief = avgCheekZ - (noseTip.z ?? 0)

    return {
      detected: true,
      yawDeg,
      pitchDeg,
      centered,
      blinkScore,
      depthRelief,
      faceWidthRatio: faceWidth,
      geometryVec: buildGeometryVector(lm),
      engine: 'mediapipe_3d',
    }
  } catch {
    return null
  }
}
