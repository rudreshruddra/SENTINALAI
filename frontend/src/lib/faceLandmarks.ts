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
  lm2dVec: number[]
  faceBbox: [number, number, number, number]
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

function buildCrossEngine2dVector(lm: Pt[]): number[] {
  const le = { x: (lm[33].x + lm[133].x) * 0.5, y: (lm[33].y + lm[133].y) * 0.5 }
  const re = { x: (lm[362].x + lm[263].x) * 0.5, y: (lm[362].y + lm[263].y) * 0.5 }
  const nose = lm[2]
  const ml = lm[61]
  const mr = lm[291]
  const mb = lm[17]
  const eyeMid = { x: (le.x + re.x) * 0.5, y: (le.y + re.y) * 0.5 }
  const iod = Math.max(0.02, d2(le, re))
  const dLeNose = d2(le, nose)
  const dReNose = d2(re, nose)
  const dNoseMb = Math.max(0.01, d2(nose, mb))
  const diagPair1 = d2(le, ml) + d2(re, mr)
  const diagPair2 = d2(le, mr) + d2(re, ml)
  const r4 = (v: number) => Math.round(v * 10000) / 10000
  return [
    r4(((dLeNose + dReNose) * 0.5) / iod),
    r4(Math.min(dLeNose, dReNose) / Math.max(0.001, Math.max(dLeNose, dReNose))),
    r4(d2(ml, mr) / iod),
    r4(dNoseMb / iod),
    r4(d2(eyeMid, mb) / iod),
    r4((Math.min(diagPair1, diagPair2) * 0.5) / iod),
    r4(d2(eyeMid, nose) / dNoseMb),
    r4(((d2(le, mb) + d2(re, mb)) * 0.5) / iod),
  ]
}

function buildFaceBbox(lm: Pt[]): [number, number, number, number] {
  let minX = 1
  let minY = 1
  let maxX = 0
  let maxY = 0
  for (let i = 0; i < lm.length; i++) {
    const p = lm[i]
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  const r4 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000
  return [r4(minX), r4(minY), r4(maxX), r4(maxY)]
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
        lm2dVec: [],
        faceBbox: [0, 0, 0, 0],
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
      lm2dVec: buildCrossEngine2dVector(lm),
      faceBbox: buildFaceBbox(lm),
      engine: 'mediapipe_3d',
    }
  } catch {
    return null
  }
}
