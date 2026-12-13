import { registerPlugin } from '@capacitor/core'
import { api } from './api'
import { isAndroidNativeApp } from './backgroundShield'

type BiometricPlugin = {
  checkBiometricSupport(): Promise<{ available: boolean; enrolledSecret: boolean; invalidated?: boolean; code: number }>
  enrollBiometricSecret(opts: { biometricToken: string; title?: string; subtitle?: string }): Promise<{ enrolled: boolean; error?: string }>
  authenticateBiometric(opts?: { title?: string; subtitle?: string }): Promise<{
    verified: boolean
    biometricToken?: string
    invalidated?: boolean
    fallback?: boolean
    cancelled?: boolean
    error?: string
  }>
  clearBiometricSecret(): Promise<{ ok: boolean }>
}

const NativeBiometric = registerPlugin<BiometricPlugin>('SentinelBackground')

const DEVICE_ID_KEY = 'sentinel_hw_device_id'
const WEB_BIO_SECRET_KEY = 'sentinel_web_bio_token'

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY) || ''
  if (!id) {
    id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(DEVICE_ID_KEY, id)
  }
  return id
}

export function getDeviceLabel(): string {
  if (isAndroidNativeApp()) return 'Android Phone (Hardware Biometric)'
  const ua = navigator.userAgent
  if (ua.includes('Android')) return 'Android Browser'
  if (ua.includes('Windows')) return 'Windows Laptop'
  if (ua.includes('Mac')) return 'Mac Laptop'
  return navigator.platform || 'ZolGuard Device'
}

export async function getLocalBiometricState(): Promise<{
  supported: boolean
  hasLocalCredential: boolean
  invalidated?: boolean
  mode: 'android_keystore' | 'passkey' | 'none'
}> {
  if (isAndroidNativeApp()) {
    try {
      const res = await NativeBiometric.checkBiometricSupport()
      return {
        supported: res.available,
        hasLocalCredential: res.available && res.enrolledSecret,
        invalidated: Boolean(res.invalidated),
        mode: res.available ? 'android_keystore' : 'none',
      }
    } catch {
      return { supported: false, hasLocalCredential: false, mode: 'none' }
    }
  }
  const hasWebBio = Boolean(localStorage.getItem(WEB_BIO_SECRET_KEY))
  const passkeyOk = Boolean(
    typeof window !== 'undefined' &&
      window.PublicKeyCredential &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function' &&
      (await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false)),
  )
  return {
    supported: passkeyOk,
    hasLocalCredential: hasWebBio && passkeyOk,
    mode: passkeyOk ? 'passkey' : 'none',
  }
}

export async function enrollDeviceBiometric(): Promise<{ ok: boolean; error?: string }> {
  const deviceId = getOrCreateDeviceId()
  const deviceLabel = getDeviceLabel()
  const native = isAndroidNativeApp()

  if (!native) {
    const state = await getLocalBiometricState()
    if (!state.supported) {
      return { ok: false, error: 'This browser/laptop does not have Windows Hello / Touch ID platform authenticator enabled.' }
    }
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32))
      const userBytes = crypto.getRandomValues(new Uint8Array(16))
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'ZolGuard Security' },
          user: { id: userBytes, name: deviceId, displayName: deviceLabel },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null
      if (!cred) return { ok: false, error: 'Passkey registration cancelled.' }
      const { data } = await api.post<{ biometric_token: string; credential_id: string }>('/auth/biometric/register', {
        device_id: deviceId,
        device_label: deviceLabel,
        kind: 'webauthn',
        credential_id: cred.id,
      })
      localStorage.setItem(WEB_BIO_SECRET_KEY, JSON.stringify({ token: data.biometric_token, credId: data.credential_id }))
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Fingerprint / Passkey setup cancelled.' }
    }
  }

  try {
    const { data } = await api.post<{ biometric_token: string; credential_id: string }>('/auth/biometric/register', {
      device_id: deviceId,
      device_label: deviceLabel,
      kind: 'android_keystore',
    })
    const res = await NativeBiometric.enrollBiometricSecret({
      biometricToken: data.biometric_token,
      title: 'Enable Fingerprint Sign-In',
      subtitle: 'Touch your fingerprint sensor to seal your encrypted ZolGuard key',
    })
    if (!res.enrolled) {
      await api.delete(`/auth/biometric?device_id=${encodeURIComponent(deviceId)}`).catch(() => {})
      return { ok: false, error: res.error || 'Fingerprint cancelled or not recognized.' }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not bind Android Fingerprint.' }
  }
}

export async function authenticateWithDeviceBiometric(
  title = 'ZolGuard Biometric Verification',
  subtitle = 'Touch your fingerprint sensor to verify Primary Holder identity',
): Promise<{
  ok: boolean
  deviceId: string
  biometricToken?: string
  fallback?: boolean
  cancelled?: boolean
  invalidated?: boolean
  error?: string
}> {
  const deviceId = getOrCreateDeviceId()
  if (isAndroidNativeApp()) {
    try {
      const res = await NativeBiometric.authenticateBiometric({ title, subtitle })
      if (res.verified && res.biometricToken) {
        return { ok: true, deviceId, biometricToken: res.biometricToken }
      }
      return {
        ok: false,
        deviceId,
        fallback: Boolean(res.fallback),
        cancelled: Boolean(res.cancelled),
        invalidated: Boolean(res.invalidated),
        error: res.error || 'Fingerprint verification cancelled.',
      }
    } catch (err) {
      return { ok: false, deviceId, error: err instanceof Error ? err.message : 'Biometric sensor error.' }
    }
  }
  const raw = localStorage.getItem(WEB_BIO_SECRET_KEY)
  if (!raw) return { ok: false, deviceId, error: 'Fingerprint / Passkey not enabled on this browser.' }
  try {
    const parsed = JSON.parse(raw) as { token: string; credId: string }
    const challenge = crypto.getRandomValues(new Uint8Array(32))
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        userVerification: 'required',
        timeout: 60000,
      },
    })
    if (!assertion) return { ok: false, deviceId, error: 'Windows Hello / Touch ID verification cancelled.' }
    return { ok: true, deviceId, biometricToken: parsed.token }
  } catch (err) {
    return { ok: false, deviceId, error: err instanceof Error ? err.message : 'Passkey verification failed.' }
  }
}

export async function clearLocalBiometric(): Promise<void> {
  const deviceId = getOrCreateDeviceId()
  localStorage.removeItem(WEB_BIO_SECRET_KEY)
  if (isAndroidNativeApp()) {
    await NativeBiometric.clearBiometricSecret().catch(() => {})
  }
  await api.delete(`/auth/biometric?device_id=${encodeURIComponent(deviceId)}`).catch(() => {})
}

export async function verifyDualLockIfActive(
  biometricLockEnabled: boolean | undefined,
  reason: string,
): Promise<{ allowed: boolean; error?: string }> {
  if (!biometricLockEnabled) return { allowed: true }
  const st = await getLocalBiometricState()
  if (!st.hasLocalCredential) return { allowed: true }
  const res = await authenticateWithDeviceBiometric('Dual-Lock Security Check', reason)
  if (!res.ok || !res.biometricToken) {
    return { allowed: false, error: res.error || 'Dual-Lock requires your live Fingerprint before continuing.' }
  }
  try {
    await api.post('/auth/biometric/verify-action', {
      device_id: res.deviceId,
      biometric_token: res.biometricToken,
    })
    return { allowed: true }
  } catch {
    return { allowed: false, error: 'Fingerprint verification failed on server.' }
  }
}
