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

export async function sendFirebasePhoneSms(
  cfg: FirebaseWebConfig,
  e164Phone: string,
  recaptchaContainerId: string,
): Promise<FirebaseConfirmation> {
  const fb = await loadFirebaseCompat()
  if (!fb || !fb.auth.RecaptchaVerifier) {
    throw new Error('Firebase Phone Auth library unavailable.')
  }
  ensureInit(fb, cfg)
  const host = document.getElementById(recaptchaContainerId)
  if (host) host.innerHTML = ''
  const verifier = new fb.auth.RecaptchaVerifier(recaptchaContainerId, { size: 'invisible' })
  return await fb.auth().signInWithPhoneNumber(e164Phone, verifier)
}
