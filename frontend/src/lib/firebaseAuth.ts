import { Capacitor, registerPlugin } from '@capacitor/core'
import type { FirebaseAuthenticationPlugin } from '@capacitor-firebase/authentication'

const FirebaseAuthentication = registerPlugin<FirebaseAuthenticationPlugin>('FirebaseAuthentication')

export type FirebaseWebConfig = {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

export type FirebaseConfirmation = {
  confirm: (code: string) => Promise<{ user: { getIdToken: () => Promise<string> } }>
}

type GoogleAuthProviderCtor = new () => { setCustomParameters: (p: Record<string, string>) => void }

type FirebaseCompatGlobal = {
  apps: unknown[]
  initializeApp: (cfg: Record<string, string>) => unknown
  auth: (() => {
    signInWithPhoneNumber: (phone: string, verifier: unknown) => Promise<FirebaseConfirmation>
    signInWithPopup: (provider: unknown) => Promise<{ user: { getIdToken: () => Promise<string>; email?: string | null; displayName?: string | null } }>
  }) & {
    RecaptchaVerifier?: new (containerId: string, params: Record<string, unknown>) => unknown
    GoogleAuthProvider?: GoogleAuthProviderCtor
  }
}

export async function loadFirebaseCompat(): Promise<FirebaseCompatGlobal | null> {
  const w = window as unknown as { firebase?: FirebaseCompatGlobal }
  if (w.firebase) return w.firebase
  const loadScript = (src: string) =>
    new Promise<void>((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`)
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true })
        return
      }
      const s = document.createElement('script')
      s.src = src
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => reject(new Error('Could not load Firebase SDK'))
      document.head.appendChild(s)
    })
  await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js')
  await loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js')
  return (window as unknown as { firebase?: FirebaseCompatGlobal }).firebase ?? null
}

function ensureInit(fb: FirebaseCompatGlobal, cfg: FirebaseWebConfig) {
  if (!fb.apps.length) {
    fb.initializeApp(cfg as unknown as Record<string, string>)
  }
}

export async function signInWithGooglePicker(cfg: FirebaseWebConfig): Promise<{ idToken: string; email: string; displayName: string }> {
  if (Capacitor.isNativePlatform()) {
    await FirebaseAuthentication.signOut().catch(() => {})
    let res
    try {
      res = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '')
      if (/cancel|dismiss/i.test(msg)) throw err
      res = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false })
    }
    const { token } = await FirebaseAuthentication.getIdToken({ forceRefresh: true })
    if (!token) {
      throw new Error('Could not complete Google Sign-In on this device.')
    }
    return {
      idToken: token,
      email: res.user?.email || '',
      displayName: res.user?.displayName || '',
    }
  }
  const fb = await loadFirebaseCompat()
  if (!fb || !fb.auth.GoogleAuthProvider) {
    throw new Error('Google Sign-In library is unavailable.')
  }
  ensureInit(fb, cfg)
  const provider = new fb.auth.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const result = await fb.auth().signInWithPopup(provider)
  const idToken = await result.user.getIdToken()
  return {
    idToken,
    email: result.user.email || '',
    displayName: result.user.displayName || '',
  }
}

let activeRecaptcha: { clear?: () => void } | null = null
let recaptchaSeq = 0

export async function sendFirebasePhoneSms(
  cfg: FirebaseWebConfig,
  e164Phone: string,
  recaptchaContainerId: string,
): Promise<FirebaseConfirmation> {
  if (Capacitor.isNativePlatform()) {
    return await sendNativeAndroidPhoneSms(e164Phone)
  }
  const fb = await loadFirebaseCompat()
  if (!fb || !fb.auth.RecaptchaVerifier) {
    throw new Error('SMS verification service is currently unavailable. Use Email OTP instead.')
  }
  ensureInit(fb, cfg)
  try {
    activeRecaptcha?.clear?.()
  } catch {
    // ignore cleanup error
  }
  activeRecaptcha = null
  const host = document.getElementById(recaptchaContainerId)
  const freshId = `${recaptchaContainerId}-${++recaptchaSeq}`
  if (host) {
    host.innerHTML = `<div id="${freshId}"></div>`
  }
  const verifier = new fb.auth.RecaptchaVerifier(host ? freshId : recaptchaContainerId, { size: 'invisible' })
  activeRecaptcha = verifier as { clear?: () => void }
  return await fb.auth().signInWithPhoneNumber(e164Phone, verifier)
}

async function sendNativeAndroidPhoneSms(e164Phone: string): Promise<FirebaseConfirmation> {
  let verificationId = ''
  let autoCompleted = false

  const cleanup = async (handles: Array<{ remove: () => Promise<void> }>) => {
    await Promise.all(handles.map((h) => h.remove().catch(() => {})))
  }

  return await new Promise<FirebaseConfirmation>((resolve, reject) => {
    let settled = false
    const handles: Array<{ remove: () => Promise<void> }> = []
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      void cleanup(handles)
      reject(new Error('SMS request timed out. Check mobile network or try Email OTP below.'))
    }, 35000)

    const buildConfirmation = (): FirebaseConfirmation => ({
      confirm: async (code: string) => {
        if (!autoCompleted) {
          await FirebaseAuthentication.confirmVerificationCode({
            verificationId,
            verificationCode: code.trim(),
          })
        }
        const { token } = await FirebaseAuthentication.getIdToken({ forceRefresh: true })
        if (!token) {
          throw new Error('Could not obtain verified phone token.')
        }
        return { user: { getIdToken: async () => token } }
      },
    })

    const init = async () => {
      try {
        const sentHandle = await FirebaseAuthentication.addListener('phoneCodeSent', (ev) => {
          verificationId = ev.verificationId || ''
          if (!settled && verificationId) {
            settled = true
            clearTimeout(timer)
            void cleanup(handles)
            resolve(buildConfirmation())
          }
        })
        const doneHandle = await FirebaseAuthentication.addListener('phoneVerificationCompleted', (ev) => {
          autoCompleted = true
          if (ev?.verificationCode && !verificationId) {
            verificationId = ev.verificationCode
          }
          if (!settled) {
            settled = true
            clearTimeout(timer)
            void cleanup(handles)
            resolve(buildConfirmation())
          }
        })
        const failHandle = await FirebaseAuthentication.addListener('phoneVerificationFailed', (ev) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            void cleanup(handles)
            reject(new Error(ev?.message || 'Native Android SMS verification failed.'))
          }
        })
        handles.push(sentHandle, doneHandle, failHandle)

        await FirebaseAuthentication.signInWithPhoneNumber({ phoneNumber: e164Phone })
      } catch (err) {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          void cleanup(handles)
          reject(err instanceof Error ? err : new Error(String(err || 'Could not start Android SMS verification.')))
        }
      }
    }

    void init()
  })
}

export function cleanSmsError(err: unknown, fallback = 'Could not complete verification. Try Email OTP below.'): string {
  const raw = err instanceof Error ? err.message : String(err || '')
  if (/^\s*10:\s*$|\bApiException:\s*10\b|\bDEVELOPER_ERROR\b/i.test(raw)) {
    return 'Google Sign-In configuration needs SHA-1 fingerprint on Firebase Android app (com.rudresh.sentinelai). Use Email/Password, Master PIN, or Phone OTP for now.'
  }
  if (/12500|sign_in_failed/i.test(raw)) {
    return 'Google Sign-In provider is not enabled yet in Firebase Console. Use Email/Password, Master PIN, or Phone OTP.'
  }
  if (/unauthorized-domain/i.test(raw)) {
    const host = typeof window !== 'undefined' ? window.location.hostname : ''
    if (host === '127.0.0.1') {
      return 'Google & SMS sign-in require "localhost" instead of "127.0.0.1". Open http://localhost:5173/login and try again.'
    }
    return 'Google / SMS sign-in is not authorized on this domain yet. Use Email/Password, Master PIN, or Email OTP below.'
  }
  if (/invalid-app-credential|captcha-check-failed|missing-client-identifier/i.test(raw)) {
    return 'SMS security check could not run inside this mobile view. Please use "Verify & Link Phone via Email OTP" below.'
  }
  if (/operation-not-allowed/i.test(raw) || /region/i.test(raw)) {
    return 'SMS OTP is not active for this country code yet. Use Email OTP below or contact support.'
  }
  if (/too-many-requests|quota/i.test(raw)) {
    return 'Too many SMS OTP requests right now. Wait a few minutes or verify via Email OTP.'
  }
  if (/invalid-phone-number/i.test(raw)) {
    return 'Enter a valid mobile number with your country code.'
  }
  const stripped = raw.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?/gi, '').trim()
  if (!stripped || /^error$/i.test(stripped)) {
    return 'SMS check is not supported inside this mobile view — tap "Verify & Link Phone via Email OTP" below, or verify SMS once in Chrome browser.'
  }
  return stripped || fallback
}
