import { useMutation, useQuery } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, Mail, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { api, apiError, getToken, saveSession, type SessionUser } from '../lib/api'
import { stopNativeBackgroundService } from '../lib/backgroundShield'

type AuthMode = 'login' | 'register' | 'verify' | 'forgot'
type AuthConfig = {
  verification_required: boolean
  email_delivery: 'smtp' | 'outbox'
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

  useEffect(() => {
    setMode(initialMode)
    setErrorMsg('')
    setInfo('')
    setDevCode('')
    setResetSent(false)
    if (!getToken()) {
      void stopNativeBackgroundService()
    }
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
    mutationFn: () => api.post<{ access_token: string; user: SessionUser }>('/auth/login', { email: email.trim(), password }),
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
                  className="font-mono tracking-[0.4em]"
                />
                <KeyRound size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              </div>
            </Field>
          )}

          {mode === 'forgot' && resetSent && (
            <Field label="New password">
              <div className="relative">
                <input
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
            <div className="flex justify-end">
              <Link to="/forgot-password" className="text-xs font-medium text-cyan hover:underline">
                Forgot or recreate password?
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
              New to SentinelAI?{' '}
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
