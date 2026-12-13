import { useMutation, useQuery } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, Fingerprint, Globe2, KeyRound, Mail, MessageSquare, Phone, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { api, apiError, getToken, saveSession, type SessionUser } from '../lib/api'
import { stopNativeBackgroundService } from '../lib/backgroundShield'
import { authenticateWithDeviceBiometric, getDeviceLabel, getLocalBiometricState, getOrCreateDeviceId } from '../lib/biometric'
import { COUNTRIES, formatPhoneWithCountry } from '../lib/countries'
import { type FirebaseConfirmation, type FirebaseWebConfig, cleanSmsError, sendFirebasePhoneSms, signInWithGooglePicker } from '../lib/firebaseAuth'

type AuthMode = 'login' | 'register' | 'verify' | 'forgot'
type TryWayTab = 'none' | 'phone' | 'email_otp' | 'pin'
type AuthConfig = {
  verification_required: boolean
  email_delivery: 'smtp' | 'outbox'
  firebase_phone_enabled?: boolean
  firebase_google_enabled?: boolean
  biometric_enabled?: boolean
  firebase?: FirebaseWebConfig | null
  allowed_domains: string[]
  password_policy: string
}

const PASSWORD_CHECKS = [
  ['8+ characters', (v: string) => v.length >= 8],
  ['Uppercase (A-Z)', (v: string) => /[A-Z]/.test(v)],
  ['Lowercase (a-z)', (v: string) => /[a-z]/.test(v)],
  ['Number (0-9)', (v: string) => /\d/.test(v)],
  ['Symbol (!@#...)', (v: string) => /[^A-Za-z0-9]/.test(v)],
] as const

export function Auth({ mode: initialMode = 'login' }: { mode?: AuthMode }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const rememberedEmail = typeof window !== 'undefined' ? localStorage.getItem('sentinel_last_email') || '' : ''
  const [email, setEmail] = useState(params.get('email') ?? (initialMode === 'login' ? rememberedEmail : ''))
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [code, setCode] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [info, setInfo] = useState('')
  const [devCode, setDevCode] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [tryWay, setTryWay] = useState<TryWayTab>('none')
  const [countryDial, setCountryDial] = useState('+91')
  const [phoneInput, setPhoneInput] = useState('')
  const [phoneOtpStep, setPhoneOtpStep] = useState<'input' | 'sms' | 'email_otp'>('input')
  const [tryOtpSent, setTryOtpSent] = useState(false)
  const [tryOtpCode, setTryOtpCode] = useState('')
  const [masterPinLogin, setMasterPinLogin] = useState('')
  const [pinBusy, setPinBusy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [bioReady, setBioReady] = useState(false)
  const [bioBusy, setBioBusy] = useState(false)
  const [tryResendLeft, setTryResendLeft] = useState(0)
  const smsConfirmRef = useRef<FirebaseConfirmation | null>(null)
  const passwordInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (tryResendLeft <= 0) return
    const id = window.setInterval(() => {
      setTryResendLeft((s) => (s > 1 ? s - 1 : 0))
    }, 1000)
    return () => clearInterval(id)
  }, [tryResendLeft])

  useEffect(() => {
    setMode(initialMode)
    setErrorMsg('')
    setInfo('')
    setDevCode('')
    setResetSent(false)
    setTryWay('none')
    setPhoneOtpStep('input')
    setTryOtpSent(false)
    setTryOtpCode('')
    if (!getToken()) {
      void stopNativeBackgroundService()
    }
    void getLocalBiometricState().then((st) => {
      setBioReady(st.hasLocalCredential)
      if (st.invalidated && initialMode === 'login') {
        setErrorMsg('Device fingerprints changed in Android Settings. Fingerprint sign-in was cleared — log in with Password, Google, or OTP to re-link.')
      }
    })
  }, [initialMode])

  const config = useQuery({
    queryKey: ['auth-config'],
    queryFn: async () => (await api.get<AuthConfig>('/auth/config')).data,
  })

  const completeSignIn = (token: string, user?: SessionUser) => {
    saveSession(token, user)
    localStorage.setItem('sentinel_device_has_account', 'true')
    if (user?.email) localStorage.setItem('sentinel_last_email', user.email)
    navigate(user?.is_admin ? '/admin' : '/app', { replace: true })
  }

  const loginMutation = useMutation({
    mutationFn: () =>
      api.post<{ access_token: string; user: SessionUser }>('/auth/login', {
        email: email.trim(),
        password,
        device_id: getOrCreateDeviceId(),
        device_label: getDeviceLabel(),
      }),
    onSuccess: ({ data }) => completeSignIn(data.access_token, data.user),
    onError: (err) => {
      if (err instanceof AxiosError && err.response?.status === 403) {
        const detail = err.response.data?.detail as { code?: string; message?: string; email?: string; dev_code?: string } | undefined
        if (detail?.code === 'email_not_verified') {
          setEmail(detail.email ?? email)
          setInfo(detail.message ?? 'Please verify your email to continue.')
          setDevCode(detail.dev_code ?? '')
          setErrorMsg('')
          setMode('verify')
          return
        }
      }
      setErrorMsg(apiError(err, 'Unable to sign in. Check your email and password.'))
    },
  })

  const registerMutation = useMutation({
    mutationFn: () =>
      api.post<{ status: string; access_token?: string; user?: SessionUser; email?: string; dev_code?: string }>(
        '/auth/register',
        { email: email.trim(), full_name: fullName.trim(), password },
      ),
    onSuccess: ({ data }) => {
      setErrorMsg('')
      if (data.status === 'verification_required') {
        setEmail(data.email ?? email)
        setInfo('Account created! Enter the 6-digit verification code sent to your official email.')
        setDevCode(data.dev_code ?? '')
        setMode('verify')
      } else if (data.access_token) {
        completeSignIn(data.access_token, data.user)
      }
    },
    onError: (err) => setErrorMsg(apiError(err, 'Could not create account.')),
  })

  const verifyMutation = useMutation({
    mutationFn: () => api.post<{ access_token: string; user: SessionUser }>('/auth/verify-email', { email: email.trim(), code: code.trim() }),
    onSuccess: ({ data }) => completeSignIn(data.access_token, data.user),
    onError: (err) => setErrorMsg(apiError(err, 'Verification failed.')),
  })

  const resendMutation = useMutation({
    mutationFn: () => api.post<{ dev_code?: string }>('/auth/resend-verification', { email: email.trim() }),
    onSuccess: ({ data }) => {
      setErrorMsg('')
      setInfo('A new 6-digit verification code has been issued.')
      if (data.dev_code) setDevCode(data.dev_code)
    },
    onError: (err) => setErrorMsg(apiError(err, 'Could not resend code.')),
  })

  const forgotMutation = useMutation({
    mutationFn: () => api.post<{ message?: string; dev_code?: string }>('/auth/forgot-password', { email: email.trim() }),
    onSuccess: ({ data }) => {
      setErrorMsg('')
      setResetSent(true)
      setInfo(data.message ?? 'If an account exists for this email, a reset code has been sent.')
      setDevCode(data.dev_code ?? '')
    },
    onError: (err) => setErrorMsg(apiError(err, 'Could not send reset code.')),
  })

  const resetMutation = useMutation({
    mutationFn: () =>
      api.post<{ access_token: string; user: SessionUser }>('/auth/reset-password', {
        email: email.trim(),
        code: code.trim(),
        new_password: newPassword,
      }),
    onSuccess: ({ data }) => completeSignIn(data.access_token, data.user),
    onError: (err) => setErrorMsg(apiError(err, 'Could not reset password.')),
  })

  const handleGoogleSignIn = async () => {
    setErrorMsg('')
    setInfo('')
    const cfg = config.data?.firebase
    if (!cfg) {
      return setErrorMsg('Google sign-in is temporarily unavailable right now.')
    }
    setGoogleBusy(true)
    try {
      const res = await signInWithGooglePicker(cfg)
      const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/google', {
        id_token: res.idToken,
        device_id: getOrCreateDeviceId(),
        device_label: getDeviceLabel(),
      })
      completeSignIn(data.access_token, data.user)
    } catch (err) {
      const msg = err instanceof Error ? err.message : apiError(err, 'Google Sign-In failed.')
      if (msg.includes('operation-not-allowed') || msg.includes('CONFIGURATION_NOT_FOUND')) {
        setErrorMsg('Google Sign-In is temporarily unavailable. Use Email/Password or Country Phone OTP.')
      } else if (msg.includes('disallowed_useragent') || msg.includes('popup-blocked')) {
        setErrorMsg('Google blocked the in-app window here. Use Email/Password, Country Phone OTP, or open ZolGuard in Chrome.')
      } else {
        setErrorMsg(cleanSmsError(err, msg))
      }
    } finally {
      setGoogleBusy(false)
    }
  }

  const handleFingerprintSignIn = async () => {
    setErrorMsg('')
    setInfo('')
    setBioBusy(true)
    try {
      const res = await authenticateWithDeviceBiometric('Sign in to ZolGuard', 'Touch your fingerprint sensor to verify identity')
      if (res.fallback) {
        setInfo('Enter your account password below or choose "Try another way" for OTP / Google.')
        window.setTimeout(() => passwordInputRef.current?.focus(), 60)
        return
      }
      if (res.invalidated) {
        setBioReady(false)
        return setErrorMsg(res.error || 'Device fingerprints changed. Sign in with Password, Google, or OTP to re-link.')
      }
      if (!res.ok || !res.biometricToken) {
        if (!res.cancelled) setErrorMsg(res.error || 'Fingerprint verification failed.')
        return
      }
      const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/biometric/login', {
        device_id: res.deviceId,
        biometric_token: res.biometricToken,
      })
      completeSignIn(data.access_token, data.user)
    } catch (err) {
      setErrorMsg(apiError(err, 'Fingerprint login could not complete. Sign in once with Password or Google to re-link.'))
    } finally {
      setBioBusy(false)
    }
  }

  const phoneCheck = formatPhoneWithCountry(countryDial, phoneInput)

  const handleSendPhoneLoginSms = async () => {
    setErrorMsg('')
    setInfo('')
    if (!phoneCheck.valid) return setErrorMsg(phoneCheck.message || 'Enter a valid mobile number.')
    const cfg = config.data?.firebase
    if (!cfg) return setErrorMsg('SMS OTP service is unavailable right now — use Email OTP below.')
    setBioBusy(true)
    try {
      const confirmation = await sendFirebasePhoneSms(cfg, phoneCheck.e164, 'auth-phone-recaptcha')
      smsConfirmRef.current = confirmation
      setPhoneInput(phoneCheck.e164)
      setPhoneOtpStep('sms')
      setTryResendLeft(45)
      setInfo(`SMS OTP sent to ${phoneCheck.e164}. Enter the 6-digit code to sign in directly.`)
    } catch (err) {
      setErrorMsg(cleanSmsError(err))
    } finally {
      setBioBusy(false)
    }
  }

  const handleSendPhoneLoginEmailOtp = async () => {
    setErrorMsg('')
    setInfo('')
    if (!phoneCheck.valid) return setErrorMsg(phoneCheck.message || 'Enter a valid mobile number.')
    try {
      const { data } = await api.post<{ masked_email?: string; dev_code?: string }>('/auth/phone/login/send-otp', { phone: phoneCheck.e164 })
      setPhoneOtpStep('email_otp')
      setTryResendLeft(45)
      setInfo(`Sent 6-digit login code to linked email (${data.masked_email || 'your inbox'}).`)
      if (data.dev_code) setDevCode(data.dev_code)
    } catch (err) {
      setErrorMsg(apiError(err, 'Could not find an account linked to this phone number.'))
    }
  }

  const handleConfirmPhoneLogin = async () => {
    setErrorMsg('')
    if (tryOtpCode.trim().length !== 6) return setErrorMsg('Enter the 6-digit code.')
    setBioBusy(true)
    try {
      if (phoneOtpStep === 'sms' && smsConfirmRef.current) {
        const cred = await smsConfirmRef.current.confirm(tryOtpCode.trim())
        const idToken = await cred.user.getIdToken()
        const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/phone/login/firebase', { id_token: idToken })
        completeSignIn(data.access_token, data.user)
      } else {
        const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/phone/login/confirm-otp', {
          phone: phoneCheck.e164,
          code: tryOtpCode.trim(),
        })
        completeSignIn(data.access_token, data.user)
      }
    } catch (err) {
      setErrorMsg(apiError(err, 'Phone OTP verification failed.'))
    } finally {
      setBioBusy(false)
    }
  }

  const handleTryEmailOtpSend = async () => {
    setErrorMsg('')
    if (!email.trim()) return setErrorMsg('Enter your official email address above first.')
    try {
      const { data } = await api.post<{ email: string; dev_code?: string }>('/auth/try-email-otp/send', { email: email.trim() })
      setTryOtpSent(true)
      setTryResendLeft(45)
      setInfo(`Sent 6-digit sign-in OTP to ${data.email}. Enter it below to sign in without a password.`)
      if (data.dev_code) setDevCode(data.dev_code)
    } catch (err) {
      setErrorMsg(apiError(err, 'Could not send email sign-in OTP.'))
    }
  }

  const handleTryEmailOtpConfirm = async () => {
    setErrorMsg('')
    if (tryOtpCode.trim().length !== 6) return setErrorMsg('Enter the 6-digit email code.')
    try {
      const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/try-email-otp/confirm', {
        email: email.trim(),
        code: tryOtpCode.trim(),
      })
      completeSignIn(data.access_token, data.user)
    } catch (err) {
      setErrorMsg(apiError(err, 'Incorrect or expired email code.'))
    }
  }

  const handleMasterPinSignIn = async () => {
    setErrorMsg('')
    setInfo('')
    if (!email.trim()) return setErrorMsg('Enter your account email address first.')
    if (masterPinLogin.length < 4) return setErrorMsg('Enter your 4–8 digit Master Security PIN.')
    setPinBusy(true)
    try {
      const { data } = await api.post<{ access_token: string; user: SessionUser }>('/auth/pin-login', {
        email: email.trim(),
        pin: masterPinLogin,
        device_id: getOrCreateDeviceId(),
        device_label: getDeviceLabel(),
      })
      sessionStorage.setItem('sentinel_guard_unlocked', '1')
      sessionStorage.setItem('zolguard_session_pin', masterPinLogin)
      setMasterPinLogin('')
      completeSignIn(data.access_token, data.user)
    } catch (err) {
      setErrorMsg(apiError(err, 'Incorrect Master Security PIN.'))
    } finally {
      setPinBusy(false)
    }
  }

  const passwordToCheck = mode === 'forgot' ? newPassword : password
  const passwordValid = PASSWORD_CHECKS.every(([, test]) => test(passwordToCheck))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')
    if (mode === 'login') {
      if (!email.trim() || !password) return setErrorMsg('Enter your official email and password.')
      loginMutation.mutate()
    } else if (mode === 'register') {
      if (fullName.trim().length < 2) return setErrorMsg('Enter your full name (at least 2 characters).')
      if (!email.trim()) return setErrorMsg('Enter your official email address.')
      if (!passwordValid) return setErrorMsg('Choose a stronger password meeting all 5 requirements below.')
      registerMutation.mutate()
    } else if (mode === 'verify') {
      if (code.trim().length !== 6) return setErrorMsg('Enter the 6-digit verification code.')
      verifyMutation.mutate()
    } else if (mode === 'forgot') {
      if (!resetSent) {
        if (!email.trim()) return setErrorMsg('Enter your official email address.')
        forgotMutation.mutate()
      } else {
        if (code.trim().length !== 6) return setErrorMsg('Enter the 6-digit reset code.')
        if (!passwordValid) return setErrorMsg('Choose a stronger new password meeting all 5 requirements.')
        resetMutation.mutate()
      }
    }
  }

  const busy =
    loginMutation.isPending ||
    registerMutation.isPending ||
    verifyMutation.isPending ||
    forgotMutation.isPending ||
    resetMutation.isPending

  return (
    <main className="grid min-h-screen place-items-center grid-bg p-5">
      <div id="auth-phone-recaptcha" />
      <div className="glass w-full max-w-md rounded-xl p-7 shadow-glow">
        <div className="flex items-center justify-between">
          <Link to="/"><Logo /></Link>
          <span className="rounded-full border border-cyan/35 bg-cyan/10 px-2.5 py-1 text-[11px] font-medium text-cyan">
            Official Email Auth
          </span>
        </div>

        <h1 className="mt-8 text-3xl font-semibold">
          {mode === 'login' && 'Welcome back'}
          {mode === 'register' && 'Create your guardian account'}
          {mode === 'verify' && 'Verify your email'}
          {mode === 'forgot' && (resetSent ? 'Set a new password' : 'Reset your password')}
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          {mode === 'login' && 'Sign in with your official email and password. Admin and user workspaces route automatically.'}
          {mode === 'register' && 'Disposable emails are blocked. Enter your real official email & strong password — we will send a 6-digit OTP to verify your account.'}
          {mode === 'verify' && `Enter the 6-digit OTP code sent to ${email} (check Inbox or Spam).`}
          {mode === 'forgot' &&
            (resetSent
              ? `Enter the 6-digit code sent to ${email} and choose a new password.`
              : 'Enter your official account email and we will send a 6-digit recovery code.')}
        </p>

        {mode === 'login' && rememberedEmail && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-lime/35 bg-lime/10 px-3 py-2 text-xs text-lime">
            <span>Device linked to <strong>{rememberedEmail}</strong></span>
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem('sentinel_last_email')
                localStorage.removeItem('sentinel_device_has_account')
                setEmail('')
              }}
              className="rounded border border-lime/40 px-2 py-0.5 text-[10px] hover:bg-lime/20"
            >
              Switch
            </button>
          </div>
        )}

        {config.data?.allowed_domains?.length ? (
          <div className="mt-4 rounded-md border border-cyan/30 bg-cyan/5 px-3 py-2 text-xs text-slate-300">
            Approved official domains: <strong className="text-cyan">{config.data.allowed_domains.join(', ')}</strong>
          </div>
        ) : null}

        {info && (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-lime/40 bg-lime/10 p-3 text-xs leading-5 text-lime">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <div>
              <p>{info}</p>
              {devCode && (
                <p className="mt-1.5 font-mono text-sm font-bold text-white">
                  Local outbox code: <span className="rounded bg-black/40 px-2 py-0.5 text-lime">{devCode}</span>
                </p>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-3 text-sm text-coral">
            <AlertCircle size={17} className="mt-0.5 shrink-0" />
            <p>{errorMsg}</p>
          </div>
        )}

        {(mode === 'login' || mode === 'register') && (
          <div className="mt-5 space-y-2.5">
            {config.data?.firebase_google_enabled && (
              <button
                type="button"
                disabled={googleBusy}
                onClick={() => void handleGoogleSignIn()}
                className="flex w-full items-center justify-center gap-2.5 rounded-md border border-white/20 bg-white/[.08] py-2.5 text-sm font-semibold text-white hover:bg-white/[.14] disabled:opacity-60"
              >
                <Globe2 size={17} className="text-cyan" />
                {googleBusy ? 'Opening Google Account Picker...' : 'Continue with Google Account'}
              </button>
            )}
            {mode === 'login' && bioReady && (
              <button
                type="button"
                disabled={bioBusy}
                onClick={() => void handleFingerprintSignIn()}
                className="flex w-full items-center justify-center gap-2.5 rounded-md border border-lime/45 bg-lime/15 py-2.5 text-sm font-semibold text-lime hover:bg-lime/25 disabled:opacity-60"
              >
                <Fingerprint size={18} />
                {bioBusy ? 'Checking Fingerprint...' : 'Sign in with Fingerprint'}
              </button>
            )}
            {(config.data?.firebase_google_enabled || (mode === 'login' && bioReady)) && (
              <div className="flex items-center gap-2 pt-1 text-[11px] uppercase tracking-wider text-slate-500">
                <span className="h-px flex-1 bg-white/10" />
                <span>or email &amp; password</span>
                <span className="h-px flex-1 bg-white/10" />
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'register' && (
            <Field label="Full name">
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" autoComplete="name" />
            </Field>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'forgot' || mode === 'verify') && (
            <Field label="Official email">
              <div className="relative">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  autoComplete="email"
                  disabled={mode === 'verify'}
                />
                <Mail size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              </div>
            </Field>
          )}

          {(mode === 'login' || mode === 'register') && (
            <Field label="Password">
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Strong password (8+ chars)' : 'Enter your password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  aria-label="Toggle password visibility"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
          )}

          {(mode === 'verify' || (mode === 'forgot' && resetSent)) && (
            <Field label="6-digit email code">
              <div className="relative">
                <input
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className={`pr-10 font-mono ${code ? 'tracking-[0.22em]' : 'tracking-normal'}`}
                />
                <KeyRound size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              </div>
            </Field>
          )}

          {mode === 'forgot' && resetSent && (
            <Field label="New password">
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  type={showPw ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Choose a new strong password"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  aria-label="Toggle password visibility"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
          )}

          {(mode === 'register' || (mode === 'forgot' && resetSent)) && (
            <div className="grid grid-cols-2 gap-1.5 rounded-md bg-white/[.03] p-3 text-[11px]">
              {PASSWORD_CHECKS.map(([label, test]) => {
                const ok = test(passwordToCheck)
                return (
                  <span key={label} className={`flex items-center gap-1.5 ${ok ? 'text-lime' : 'text-slate-500'}`}>
                    <ShieldCheck size={13} /> {label}
                  </span>
                )
              })}
            </div>
          )}

          {mode === 'login' && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setTryWay((prev) => (prev === 'none' ? 'pin' : 'none'))
                  setErrorMsg('')
                }}
                className="font-semibold text-lime hover:underline"
              >
                {tryWay === 'none' ? 'Try another way (Master PIN / Phone / OTP)?' : 'Hide other sign-in options'}
              </button>
              <Link to="/forgot-password" className="font-medium text-cyan hover:underline">
                Reset password
              </Link>
            </div>
          )}

          <button
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-cyan py-3 font-semibold text-ink shadow-glow disabled:opacity-60"
          >
            {busy
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign in'
                : mode === 'register'
                  ? 'Create official account'
                  : mode === 'verify'
                    ? 'Verify & continue'
                    : resetSent
                      ? 'Update password & sign in'
                      : 'Send 6-digit reset code'}
            <ArrowRight size={17} />
          </button>
        </form>

        {mode === 'login' && tryWay !== 'none' && (
          <div className="mt-5 space-y-3 rounded-xl border border-cyan/30 bg-black/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-cyan">Try Another Way to Sign In</p>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setTryWay('pin')
                    setMasterPinLogin('')
                  }}
                  className={`rounded px-2 py-1 font-medium ${tryWay === 'pin' ? 'bg-lime text-ink' : 'bg-white/10 text-slate-300'}`}
                >
                  Master PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTryWay('phone')
                    setPhoneOtpStep('input')
                    setTryOtpCode('')
                  }}
                  className={`rounded px-2 py-1 font-medium ${tryWay === 'phone' ? 'bg-cyan text-ink' : 'bg-white/10 text-slate-300'}`}
                >
                  Country + Phone
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTryWay('email_otp')
                    setTryOtpSent(false)
                    setTryOtpCode('')
                  }}
                  className={`rounded px-2 py-1 font-medium ${tryWay === 'email_otp' ? 'bg-cyan text-ink' : 'bg-white/10 text-slate-300'}`}
                >
                  Email OTP
                </button>
              </div>
            </div>

            {tryWay === 'pin' ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-400">
                  Sign in directly to <strong>{email || 'your account'}</strong> using your active 4–8 digit Master Security PIN:
                </p>
                <div className="relative">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="Enter 4–8 digit Master Security PIN"
                    value={masterPinLogin}
                    onChange={(e) => setMasterPinLogin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    className={`pr-10 font-mono ${masterPinLogin ? 'tracking-[0.25em]' : 'tracking-normal'}`}
                  />
                  <KeyRound size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                </div>
                <button
                  type="button"
                  disabled={pinBusy || masterPinLogin.length < 4 || !email.trim()}
                  onClick={() => void handleMasterPinSignIn()}
                  className="w-full rounded-md bg-lime py-2.5 text-xs font-bold text-ink disabled:opacity-50"
                >
                  {pinBusy ? 'Verifying Master PIN...' : 'Sign in with Master Security PIN'}
                </button>
              </div>
            ) : tryWay === 'phone' ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-400">
                  Check your country code &amp; mobile number linked to your ZolGuard Google/Email account:
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[155px,1fr]">
                  <select
                    value={countryDial}
                    disabled={phoneOtpStep !== 'input'}
                    onChange={(e) => setCountryDial(e.target.value)}
                    className="w-full rounded-md border border-white/15 bg-ink px-2.5 py-2.5 text-xs text-white"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.dial}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    value={phoneInput}
                    disabled={phoneOtpStep !== 'input'}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="Enter 10-digit mobile number"
                    className="w-full"
                  />
                </div>
                {phoneOtpStep === 'input' ? (
                  <div className="grid gap-2">
                    {config.data?.firebase_phone_enabled && (
                      <button
                        type="button"
                        disabled={bioBusy || phoneInput.trim().length < 7}
                        onClick={() => void handleSendPhoneLoginSms()}
                        className="flex w-full items-center justify-center gap-2 rounded-md bg-lime py-2 text-xs font-bold text-ink disabled:opacity-50"
                      >
                        <MessageSquare size={14} /> Send SMS OTP to Phone
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={phoneInput.trim().length < 7}
                      onClick={() => void handleSendPhoneLoginEmailOtp()}
                      className="flex w-full items-center justify-center gap-2 rounded-md border border-cyan/40 bg-cyan/15 py-2 text-xs font-semibold text-cyan disabled:opacity-50"
                    >
                      <Phone size={14} /> Send OTP to Linked Email
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="Enter 6-digit OTP"
                      value={tryOtpCode}
                      onChange={(e) => setTryOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className={`pr-10 font-mono ${tryOtpCode ? 'tracking-[0.22em]' : 'tracking-normal'}`}
                    />
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        disabled={tryResendLeft > 0 || bioBusy}
                        onClick={() =>
                          phoneOtpStep === 'sms' ? void handleSendPhoneLoginSms() : void handleSendPhoneLoginEmailOtp()
                        }
                        className="font-semibold text-cyan hover:underline disabled:opacity-50"
                      >
                        {tryResendLeft > 0 ? `Resend OTP in ${tryResendLeft}s` : 'Resend OTP'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPhoneOtpStep('input')
                          setTryOtpCode('')
                          setTryResendLeft(0)
                        }}
                        className="text-slate-400 hover:text-white"
                      >
                        Change number
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={tryOtpCode.length !== 6 || bioBusy}
                      onClick={() => void handleConfirmPhoneLogin()}
                      className="w-full rounded-md bg-lime py-2 text-xs font-bold text-ink disabled:opacity-50"
                    >
                      Verify OTP &amp; Sign In
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-400">
                  Forgot your password? Receive a one-time 6-digit login code in <strong>{email || 'your email inbox'}</strong>.
                </p>
                {!tryOtpSent ? (
                  <button
                    type="button"
                    disabled={!email.trim()}
                    onClick={() => void handleTryEmailOtpSend()}
                    className="w-full rounded-md bg-cyan py-2 text-xs font-bold text-ink disabled:opacity-50"
                  >
                    Send 6-Digit Sign-In OTP to Email
                  </button>
                ) : (
                  <div className="space-y-2">
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="Enter 6-digit Email OTP"
                      value={tryOtpCode}
                      onChange={(e) => setTryOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className={`pr-10 font-mono ${tryOtpCode ? 'tracking-[0.22em]' : 'tracking-normal'}`}
                    />
                    <div className="flex justify-start text-xs">
                      <button
                        type="button"
                        disabled={tryResendLeft > 0}
                        onClick={() => void handleTryEmailOtpSend()}
                        className="font-semibold text-cyan hover:underline disabled:opacity-50"
                      >
                        {tryResendLeft > 0 ? `Resend OTP in ${tryResendLeft}s` : 'Resend Email OTP'}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={tryOtpCode.length !== 6}
                      onClick={() => void handleTryEmailOtpConfirm()}
                      className="w-full rounded-md bg-lime py-2 text-xs font-bold text-ink disabled:opacity-50"
                    >
                      Verify Email Code &amp; Sign In
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {mode === 'verify' && (
          <div className="mt-4 text-center">
            <button
              type="button"
              disabled={resendMutation.isPending}
              onClick={() => resendMutation.mutate()}
              className="text-xs font-medium text-cyan hover:underline disabled:opacity-50"
            >
              {resendMutation.isPending ? 'Sending...' : 'Resend verification code'}
            </button>
          </div>
        )}

        <div className="mt-6 border-t border-white/10 pt-5 text-center text-sm text-slate-400">
          {mode === 'login' ? (
            <>
              New to ZolGuard?{' '}
              <Link className="font-medium text-cyan hover:underline" to="/register">
                Create an account
              </Link>
            </>
          ) : (
            <>
              Remember your credentials?{' '}
              <Link className="font-medium text-cyan hover:underline" to="/login">
                Back to sign in
              </Link>
            </>
          )}
        </div>
      </div>
    </main>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm font-medium text-slate-200">
      {label}
      <span className="mt-1.5 block">{children}</span>
    </label>
  )
}
