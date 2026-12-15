import { api } from './api'
import { isAndroidNativeApp, saveAndApplyShieldPrefs } from './backgroundShield'

const LIVE_LOC_KEY = 'zolguard_live_location_enabled'
export const LIVE_LOCATION_EVENT = 'zolguard:live-location-change'

export function getLocalLiveLocationEnabled(): boolean {
  try {
    return localStorage.getItem(LIVE_LOC_KEY) === '1'
  } catch {
    return false
  }
}

export function setLocalLiveLocationEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(LIVE_LOC_KEY, '1')
    } else {
      localStorage.removeItem(LIVE_LOC_KEY)
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(LIVE_LOCATION_EVENT, { detail: { enabled } }))
}

export async function fetchLiveLocationPreference(): Promise<boolean> {
  try {
    const { data } = await api.get<{ enabled: boolean }>('/location/preference')
    const enabled = Boolean(data?.enabled)
    setLocalLiveLocationEnabled(enabled)
    return enabled
  } catch {
    return getLocalLiveLocationEnabled()
  }
}

export async function updateLiveLocationPreference(enabled: boolean): Promise<boolean> {
  const { data } = await api.put<{ enabled: boolean }>('/location/preference', { enabled })
  const next = Boolean(data?.enabled)
  setLocalLiveLocationEnabled(next)
  if (next && isAndroidNativeApp()) {
    void saveAndApplyShieldPrefs({
      alwaysOnEnabled: true,
      autoGpsOnIntruder: true,
    })
  }
  return next
}
