import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, KeyRound, Mail, MessageSquare, Phone, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, apiError } from '../lib/api'
import { Logo } from './Logo'

type AuthConfigOut = {
  verification_required: boolean
  phone_verification_required?: boolean
  firebase_phone_enabled?: boolean
  firebase?: {
    apiKey: string
    authDomain: string
    projectId: string
    appId: string
  } | null
}

type FirebaseConfirmation = {
  confirm: (code: string) => Promise<{ user: { getIdToken: () => Promise<string> } }>
}

type FirebaseCompatGlobal = {
  apps: unknown[]
  initializeApp: (cfg: Record<string, string>) => unknown
  auth: () => {
    signInWithPhoneNumber: (phone: string, verifier: unknown) => Promise<FirebaseConfirmation>
  } & {
    RecaptchaVerifier?: new (containerId: string, params: Record<string, unknown>) => unknown
  }
}

async function loadFirebaseCompat(): Promise<FirebaseCompatGlobal | null> {
  const w = window as unknown as { firebase?: FirebaseCompatGlobal }
  if (w.firebase) return w.firebase
  const loadScript = (src: string) =>
    new Promise<void>((resolve, reject) => {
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

export function SecurityVerificationGate({
  email,
  emailVerified,
  phoneVerified,
  initialPhone = '',
  onSignOut,
}: {
  email: string
  emailVerified: boolean
  phoneVerified: boolean
  initialPhone?: string
  onSignOut: () => void
}) {
  const client = useQueryClient()
  const [emailCode, setEmailCode] = useState('')
  const [emailSent, setEmailSent] = useState(false)
  const [phone, setPhone] = useState(initialPhone)
  const [phoneCode, setPhoneCode] = useState('')
  const [phoneStep, setPhoneStep] = useState<'input' | 'email_otp' | 'sms_otp'>('input')
  const [info, setInfo] = useState('')
  const [error, setError] = useState('')
  const [smsBusy, setSmsBusy] = useState(false)
  const smsConfirmRef = useRef<FirebaseConfirmation | null>(null)

  const authConfig = useQuery({
    queryKey: ['auth-config'],
    queryFn: async () => (await api.get<AuthConfigOut>('/auth/config')).data,
  })

  const refreshMe = async () => {
    await client.invalidateQueries({ queryKey: ['me'] })
    await client.refetchQueries({ queryKey: ['me'] })
  }

  const sendEmailOtp = useMutation({
    mutationFn: () => api.post('/auth/me/send-email-otp'),
    onSuccess: () => {
      setError('')
      setEmailSent(true)
      setInfo(`Sent a 6-digit Email OTP to ${email}. Check Inbox or Spam.`)
    },
    onError: (err) => setError(apiError(err, 'Could not send email verification code.')),
  })

  const confirmEmailOtp = useMutation({
    mutationFn: () => api.post('/auth/me/confirm-email-otp', { email, code: emailCode.trim() }),
    onSuccess: async () => {
      setError('')
      setInfo('Email verified! Now confirm & link your mobile number below.')
      await refreshMe()
    },
    onError: (err) => setError(apiError(err, 'Invalid email verification code.')),
  })

  const sendPhoneEmailOtp = useMutation({
    mutationFn: () => api.post<{ phone: string }>('/auth/phone/send-otp', { phone: phone.trim() }),
    onSuccess: ({ data }) => {
      setError('')
      setPhone(data.phone || phone.trim())
      setPhoneStep('email_otp')
      setInfo(`Sent a 6-digit phone-link OTP to your verified email (${email}).`)
    },
    onError: (err) => setError(apiError(err, 'Could not send phone-link OTP.')),
  })

  const confirmPhoneEmailOtp = useMutation({
    mutationFn: () => api.post('/auth/phone/confirm-otp', { phone: phone.trim(), code: phoneCode.trim() }),
    onSuccess: async () => {
      setError('')
      setInfo('Phone number verified and linked to your email!')
      await refreshMe()
    },
    onError: (err) => setError(apiError(err, 'Invalid 6-digit code.')),
  })

  const handleSendFirebaseSms = async () => {
    setError('')
    setInfo('')
    const cfg = authConfig.data?.firebase
    if (!cfg) {
      setError('Firebase SMS is not configured yet on the server — use "Verify via Email OTP" below.')
      return
    }
    const clean = phone.trim().replace(/[\s\-().]/g, '')
    const formatted = clean.startsWith('+') ? clean : clean.length === 10 ? `+91${clean}` : `+${clean}`
    setSmsBusy(true)
    try {
      const fb = await loadFirebaseCompat()
      if (!fb) throw new Error('Could not initialize Firebase SMS SDK.')
      if (!fb.apps.length) {
        fb.initializeApp(cfg)
      }
      const RecaptchaClass = (fb.auth as unknown as { RecaptchaVerifier: new (id: string, p: Record<string, unknown>) => unknown }).RecaptchaVerifier
      const verifier = new RecaptchaClass('sentinel-recaptcha-box', { size: 'invisible' })
      const confirmation = await fb.auth().signInWithPhoneNumber(formatted, verifier)
      smsConfirmRef.current = confirmation
      setPhone(formatted)
      setPhoneStep('sms_otp')
      setInfo(`SMS OTP message sent to ${formatted}! Enter the 6-digit code from your phone messages.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send SMS OTP. You can use Email-Linked Phone OTP right below.')
    } finally {
      setSmsBusy(false)
    }
  }

  const handleConfirmFirebaseSms = async () => {
    if (!smsConfirmRef.current || phoneCode.trim().length !== 6) {
      setError('Enter the 6-digit SMS OTP sent to your phone.')
      return
    }
    setSmsBusy(true)
    setError('')
    try {
      const cred = await smsConfirmRef.current.confirm(phoneCode.trim())
      const idToken = await cred.user.getIdToken()
      await api.post('/auth/phone/verify-firebase', { id_token: idToken })
      setInfo('Phone number SMS verified and linked to your email!')
      await refreshMe()
    } catch (err) {
      setError(apiError(err, 'SMS OTP verification failed.'))
    } finally {
      setSmsBusy(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center grid-bg p-5">
      <div id="sentinel-recaptcha-box" />
      <div className="glass w-full max-w-lg rounded-2xl p-7 shadow-glow space-y-5">
        <div className="flex items-center justify-between">
          <Logo />
          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
            Security Setup Required
          </span>
        </div>

        <div>
          <h1 className="text-2xl font-bold text-white">Confirm Email &amp; Phone Verification</h1>
          <p className="mt-1.5 text-sm leading-6 text-slate-400">
            Every SentinelAI account (including existing accounts) must link and verify both an{' '}
            <strong className="text-slate-200">official email</strong> and a{' '}
            <strong className="text-slate-200">mobile number</strong> before opening the security workspace.
          </p>
        </div>

        {/* Status pills */}
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className={`rounded-lg border p-3 ${emailVerified ? 'border-lime/40 bg-lime/10 text-lime' : 'border-amber-400/40 bg-amber-500/10 text-amber-200'}`}>
            <p className="font-semibold flex items-center gap-1.5">
              {emailVerified ? <CheckCircle2 size={14} /> : <Mail size={14} />}
              1. Email Verification
            </p>
            <p className="mt-1 truncate text-[11px] opacity-85">{email}</p>
          </div>
          <div className={`rounded-lg border p-3 ${phoneVerified ? 'border-lime/40 bg-lime/10 text-lime' : 'border-cyan/40 bg-cyan/10 text-cyan'}`}>
            <p className="font-semibold flex items-center gap-1.5">
              {phoneVerified ? <CheckCircle2 size={14} /> : <Phone size={14} />}
              2. Phone Link Verification
            </p>
            <p className="mt-1 truncate text-[11px] opacity-85">{phoneVerified ? phone : 'Not linked yet'}</p>
          </div>
        </div>

        {info && (
          <div className="flex items-start gap-2 rounded-md border border-lime/40 bg-lime/10 p-3 text-xs text-lime">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <p>{info}</p>
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-3 text-xs text-coral">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        {/* Step 1: Email Verification if legacy account is unverified */}
        {!emailVerified ? (
          <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Step 1 · Verify Your Email ({email})
            </p>
            <button
              type="button"
              disabled={sendEmailOtp.isPending}
              onClick={() => sendEmailOtp.mutate()}
              className="w-full rounded-lg border border-cyan/40 bg-cyan/15 py-2.5 text-xs font-semibold text-cyan hover:bg-cyan/25 disabled:opacity-50"
            >
              {sendEmailOtp.isPending ? 'Sending Email OTP...' : emailSent ? 'Resend 6-Digit Email OTP' : 'Send 6-Digit Email OTP'}
            </button>
            <div className="relative">
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit Email OTP"
                value={emailCode}
                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="font-mono tracking-[0.35em]"
              />
              <KeyRound size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            </div>
            <button
              type="button"
              disabled={emailCode.length !== 6 || confirmEmailOtp.isPending}
              onClick={() => confirmEmailOtp.mutate()}
              className="w-full rounded-lg bg-cyan py-2.5 text-sm font-semibold text-ink disabled:opacity-50"
            >
              {confirmEmailOtp.isPending ? 'Verifying...' : 'Verify Email & Continue'}
            </button>
          </div>
        ) : !phoneVerified ? (
          /* Step 2: Phone Verification (Firebase SMS OTP + Email-Linked Phone OTP) */
          <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan">
              Step 2 · Link &amp; Verify Phone Number with {email}
            </p>
            <input
              type="tel"
              value={phone}
              disabled={phoneStep !== 'input'}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 9876543210 (10-digit or +country code)"
            />

            {phoneStep === 'input' ? (
              <div className="space-y-2">
                {authConfig.data?.firebase_phone_enabled && (
                  <button
                    type="button"
                    disabled={smsBusy || phone.trim().length < 7}
                    onClick={() => void handleSendFirebaseSms()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-lime py-2.5 text-xs font-bold text-ink hover:opacity-90 disabled:opacity-50"
                  >
                    <MessageSquare size={15} />
                    {smsBusy ? 'Sending SMS OTP...' : 'Send SMS Message OTP to Phone (Firebase)'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={sendPhoneEmailOtp.isPending || phone.trim().length < 7}
                  onClick={() => sendPhoneEmailOtp.mutate()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan py-2.5 text-xs font-bold text-ink hover:opacity-90 disabled:opacity-50"
                >
                  <ShieldCheck size={15} />
                  {sendPhoneEmailOtp.isPending ? 'Sending Code...' : 'Verify & Link Phone via Email OTP'}
                </button>
                {!authConfig.data?.firebase_phone_enabled && (
                  <p className="text-[11px] leading-4 text-slate-400">
                    Links this mobile number exclusively to <strong>{email}</strong> using a 6-digit OTP sent to your verified inbox. (Firebase SMS Message OTP activates automatically if Firebase Web keys are added on Render.)
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="relative">
                  <input
                    inputMode="numeric"
                    maxLength={6}
                    placeholder={phoneStep === 'sms_otp' ? 'Enter 6-digit SMS OTP' : 'Enter 6-digit Email OTP'}
                    value={phoneCode}
                    onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="font-mono tracking-[0.35em]"
                  />
                  <KeyRound size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={phoneCode.length !== 6 || confirmPhoneEmailOtp.isPending || smsBusy}
                    onClick={() =>
                      phoneStep === 'sms_otp' ? void handleConfirmFirebaseSms() : confirmPhoneEmailOtp.mutate()
                    }
                    className="flex-1 rounded-lg bg-lime py-2.5 text-xs font-bold text-ink disabled:opacity-50"
                  >
                    {confirmPhoneEmailOtp.isPending || smsBusy ? 'Verifying...' : 'Confirm & Link Phone Number'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneStep('input')
                      setPhoneCode('')
                      setError('')
                    }}
                    className="rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-300 hover:bg-white/5"
                  >
                    Change
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs text-slate-400">
          <span>Signed in as {email}</span>
          <button type="button" onClick={onSignOut} className="font-medium text-coral hover:underline">
            Sign out
          </button>
        </div>
      </div>
    </main>
  )
}
