import { Capacitor, registerPlugin } from '@capacitor/core'
import { API_BASE, getToken } from './api'

type SentinelBackgroundNative = {
  configureAndStart(opts: {
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    apiBase: string
    token: string
  }): Promise<{
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    hasUsageAccess: boolean
    usbDebugConnected?: boolean
    running: boolean
  }>
  getStatus(): Promise<{
    enabled: boolean
    autoStartOnBoot: boolean
    autoGpsOnIntruder: boolean
    liveAppMonitor: boolean
    hasUsageAccess: boolean
    usbDebugConnected?: boolean
    running: boolean
    ignoringBatteryOptimizations: boolean
  }>
  getUsbDebugStatus(): Promise<{ usbDebugConnected: boolean }>
  requestBatteryExemption(): Promise<{ ok: boolean }>
  requestUsageAccess(): Promise<{ ok: boolean }>
}

const NativeBg = registerPlugin<SentinelBackgroundNative>('SentinelBackground')

export type PersistentShieldPrefs = {
  alwaysOnEnabled: boolean
  autoStartOnBoot: boolean
  autoGpsOnIntruder: boolean
  liveAppMonitor: boolean
  updatedAt: string
}

const PREFS_KEY = 'sentinel_persistent_owner_prefs'

const DEFAULT_PREFS: PersistentShieldPrefs = {
  alwaysOnEnabled: true,
  autoStartOnBoot: true,
  autoGpsOnIntruder: true,
  liveAppMonitor: true,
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

export async function syncNativeBackgroundService(prefs?: PersistentShieldPrefs) {
  const active = prefs || loadPersistentShieldPrefs()
  if (!isAndroidNativeApp()) return null
  try {
    return await NativeBg.configureAndStart({
      enabled: active.alwaysOnEnabled,
      autoStartOnBoot: active.autoStartOnBoot,
      autoGpsOnIntruder: active.autoGpsOnIntruder,
      liveAppMonitor: active.liveAppMonitor,
      apiBase: API_BASE,
      token: getToken() || '',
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
      hasUsageAccess: false,
      running: false,
      ignoringBatteryOptimizations: true,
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
      hasUsageAccess: false,
      running: false,
      ignoringBatteryOptimizations: false,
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
