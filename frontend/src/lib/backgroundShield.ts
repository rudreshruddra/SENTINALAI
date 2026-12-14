import { Capacitor, registerPlugin } from '@capacitor/core'
import { API_BASE, getToken } from './api'

type SentinelBackgroundNative = {
  configureAndStart(opts: {
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    screenRecordEnabled?: boolean
    screenRecordSeconds?: 15 | 30 | 60
    autoScreenshot?: boolean
    monitorCamera?: 'front' | 'back' | 'both'
    apiBase: string
    token: string
  }): Promise<{
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    screenRecordEnabled?: boolean
    screenRecordSeconds?: number
    screenCaptureActive?: boolean
    lastScreenRecordStatus?: string
    lastFaceCheckStatus?: string
    monitorCamera?: string
    hasUsageAccess: boolean
    usbDebugConnected?: boolean
    running: boolean
  }>
  getStatus(): Promise<{
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    screenRecordEnabled?: boolean
    screenRecordSeconds?: number
    screenCaptureActive?: boolean
    lastScreenRecordStatus?: string
    lastFaceCheckStatus?: string
    monitorCamera?: string
    hasUsageAccess: boolean
    usbDebugConnected?: boolean
    running: boolean
    ignoringBatteryOptimizations: boolean
    appVersionCode?: number
    appVersionName?: string
  }>
  getUsbDebugStatus(): Promise<{ usbDebugConnected: boolean }>
  requestScreenRecording(): Promise<{ granted: boolean; screenRecordEnabled?: boolean; screenCaptureActive?: boolean }>
  disableScreenRecording(): Promise<{ ok: boolean; screenRecordEnabled?: boolean }>
  shareAppLink(opts: { title: string; text: string; url: string }): Promise<{ shared: boolean }>
  requestBatteryExemption(): Promise<{ ok: boolean }>
  requestUsageAccess(): Promise<{ ok: boolean }>
  requestRuntimePermissions(): Promise<{ camera: boolean; location: boolean; notifications: boolean }>
  triggerBackgroundCaptureNow(): Promise<{ started: boolean; reason?: string }>
  testScreenRecordingNow(): Promise<{ started: boolean; reason?: string }>
}

const NativeBg = registerPlugin<SentinelBackgroundNative>('SentinelBackground')

export type PersistentShieldPrefs = {
  alwaysOnEnabled: boolean
  autoStartOnBoot: boolean
  autoGpsOnIntruder: boolean
  liveAppMonitor: boolean
  screenRecordEnabled: boolean
  screenRecordSeconds: 15 | 30 | 60
  autoScreenshot: boolean
  monitorCamera: 'front' | 'back' | 'both'
  updatedAt: string
}

const PREFS_KEY = 'sentinel_persistent_owner_prefs'
const OWNER_READY_KEY = 'sentinel_owner_setup_ready'

export function setOwnerSetupReadyFlag(ready: boolean) {
  try {
    if (ready) {
      localStorage.setItem(OWNER_READY_KEY, '1')
    } else {
      localStorage.removeItem(OWNER_READY_KEY)
    }
  } catch {
    // ignore storage error
  }
}

export function isOwnerSetupReady(): boolean {
  try {
    return localStorage.getItem(OWNER_READY_KEY) === '1'
  } catch {
    return false
  }
}

const DEFAULT_PREFS: PersistentShieldPrefs = {
  alwaysOnEnabled: true,
  autoStartOnBoot: true,
  autoGpsOnIntruder: true,
  liveAppMonitor: true,
  screenRecordEnabled: false,
  screenRecordSeconds: 30,
  autoScreenshot: true,
  monitorCamera: 'front',
  updatedAt: '',
}

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
  } catch {
    return false
  }
}

export async function getUsbDebugConnected(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false
  try {
    const res = await NativeBg.getUsbDebugStatus()
    return Boolean(res?.usbDebugConnected)
  } catch {
    return false
  }
}

export function loadPersistentShieldPrefs(): PersistentShieldPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const parsed = JSON.parse(raw)
    return {
      alwaysOnEnabled: typeof parsed.alwaysOnEnabled === 'boolean' ? parsed.alwaysOnEnabled : true,
      autoStartOnBoot: typeof parsed.autoStartOnBoot === 'boolean' ? parsed.autoStartOnBoot : true,
      autoGpsOnIntruder: typeof parsed.autoGpsOnIntruder === 'boolean' ? parsed.autoGpsOnIntruder : true,
      liveAppMonitor: typeof parsed.liveAppMonitor === 'boolean' ? parsed.liveAppMonitor : true,
      screenRecordEnabled: typeof parsed.screenRecordEnabled === 'boolean' ? parsed.screenRecordEnabled : false,
      screenRecordSeconds:
        parsed.screenRecordSeconds === 15 || parsed.screenRecordSeconds === 60 ? parsed.screenRecordSeconds : 30,
      autoScreenshot: typeof parsed.autoScreenshot === 'boolean' ? parsed.autoScreenshot : true,
      monitorCamera:
        parsed.monitorCamera === 'back' || parsed.monitorCamera === 'both' ? parsed.monitorCamera : 'front',
      updatedAt: parsed.updatedAt || '',
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export async function saveAndApplyShieldPrefs(next: Partial<PersistentShieldPrefs>): Promise<PersistentShieldPrefs> {
  const current = loadPersistentShieldPrefs()
  const merged: PersistentShieldPrefs = {
    ...current,
    ...next,
    updatedAt: new Date().toISOString(),
  }
  localStorage.setItem(PREFS_KEY, JSON.stringify(merged))
  await syncNativeBackgroundService(merged)
  return merged
}

export async function syncNativeBackgroundService(prefs?: PersistentShieldPrefs, ownerReady?: boolean) {
  const active = prefs || loadPersistentShieldPrefs()
  const token = getToken() || ''
  const ready = ownerReady !== undefined ? ownerReady : isOwnerSetupReady()
  if (ownerReady !== undefined) {
    setOwnerSetupReadyFlag(ownerReady)
  }
  if (!isAndroidNativeApp()) return null
  if (!ready || !token) {
    return stopNativeBackgroundService()
  }
  try {
    return await NativeBg.configureAndStart({
      enabled: active.alwaysOnEnabled,
      autoStartOnBoot: active.autoStartOnBoot,
      autoGpsOnIntruder: active.autoGpsOnIntruder,
      liveAppMonitor: active.liveAppMonitor,
      screenRecordEnabled: active.screenRecordEnabled,
      screenRecordSeconds: active.screenRecordSeconds ?? 30,
      autoScreenshot: active.autoScreenshot ?? true,
      monitorCamera: active.monitorCamera,
      apiBase: API_BASE,
      token,
    })
  } catch {
    return null
  }
}

export async function stopNativeBackgroundService() {
  setOwnerSetupReadyFlag(false)
  if (!isAndroidNativeApp()) return null
  try {
    return await NativeBg.configureAndStart({
      enabled: false,
      autoStartOnBoot: false,
      autoGpsOnIntruder: false,
      liveAppMonitor: false,
      screenRecordEnabled: false,
      screenRecordSeconds: 30,
      autoScreenshot: false,
      monitorCamera: 'front',
      apiBase: API_BASE,
      token: '',
    })
  } catch {
    return null
  }
}

export async function getNativeBackgroundStatus() {
  if (!isAndroidNativeApp()) {
    const p = loadPersistentShieldPrefs()
    return {
      native: false,
      enabled: p.alwaysOnEnabled,
      autoStartOnBoot: p.autoStartOnBoot,
      autoGpsOnIntruder: p.autoGpsOnIntruder,
      liveAppMonitor: p.liveAppMonitor,
      screenRecordEnabled: p.screenRecordEnabled,
      screenCaptureActive: false,
      lastScreenRecordStatus: '',
      lastFaceCheckStatus: '',
      monitorCamera: p.monitorCamera,
      hasUsageAccess: false,
      running: false,
      ignoringBatteryOptimizations: true,
      appVersionCode: 0,
      appVersionName: '',
    }
  }
  try {
    const status = await NativeBg.getStatus()
    return { native: true, ...status }
  } catch {
    const p = loadPersistentShieldPrefs()
    return {
      native: true,
      enabled: p.alwaysOnEnabled,
      autoStartOnBoot: p.autoStartOnBoot,
      autoGpsOnIntruder: p.autoGpsOnIntruder,
      liveAppMonitor: p.liveAppMonitor,
      screenRecordEnabled: p.screenRecordEnabled,
      screenCaptureActive: false,
      lastScreenRecordStatus: '',
      lastFaceCheckStatus: '',
      monitorCamera: p.monitorCamera,
      hasUsageAccess: false,
      running: false,
      ignoringBatteryOptimizations: false,
      appVersionCode: 0,
      appVersionName: '',
    }
  }
}

export async function requestAndroidBatteryExemption() {
  if (!isAndroidNativeApp()) return
  try {
    await NativeBg.requestBatteryExemption()
  } catch {
    // Ignore if unavailable
  }
}

export async function requestAndroidUsageAccess() {
  if (!isAndroidNativeApp()) return
  try {
    await NativeBg.requestUsageAccess()
  } catch {
    // Ignore if unavailable
  }
}

export async function requestAndroidScreenRecording(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false
  try {
    const res = await NativeBg.requestScreenRecording()
    if (res?.granted) {
      await saveAndApplyShieldPrefs({ screenRecordEnabled: true })
      return true
    }
    return false
  } catch {
    return false
  }
}

export async function disableAndroidScreenRecording(): Promise<void> {
  if (isAndroidNativeApp()) {
    try {
      await NativeBg.disableScreenRecording()
    } catch {
      // ignore
    }
  }
  await saveAndApplyShieldPrefs({ screenRecordEnabled: false })
}

export async function requestNativeRuntimePermissions(): Promise<{ camera: boolean; location: boolean; notifications: boolean }> {
  if (!isAndroidNativeApp()) return { camera: true, location: true, notifications: true }
  try {
    return await NativeBg.requestRuntimePermissions()
  } catch {
    return { camera: false, location: false, notifications: false }
  }
}

export async function triggerNativeBackgroundCaptureNow(): Promise<{ started: boolean; reason?: string }> {
  if (!isAndroidNativeApp()) return { started: false, reason: 'Available on Android app' }
  try {
    return await NativeBg.triggerBackgroundCaptureNow()
  } catch {
    return { started: false, reason: 'Background capture service unavailable' }
  }
}

export async function testNativeScreenRecordingNow(): Promise<{ started: boolean; reason?: string }> {
  if (!isAndroidNativeApp()) return { started: false, reason: 'Available on Android app' }
  try {
    return await NativeBg.testScreenRecordingNow()
  } catch {
    return { started: false, reason: 'Screen recording permission required' }
  }
}

export async function shareNativeAppLink(title: string, text: string, url: string): Promise<'native' | 'web' | 'clipboard'> {
  if (isAndroidNativeApp()) {
    try {
      const res = await NativeBg.shareAppLink({ title, text, url })
      if (res?.shared) return 'native'
    } catch {
      // fall through
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url })
      return 'web'
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'web'
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(url).catch(() => {})
  }
  return 'clipboard'
}
