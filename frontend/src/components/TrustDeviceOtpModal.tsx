import { AlertCircle, CheckCircle2, KeyRound, ShieldAlert, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiError } from '../lib/api'
import { getOrCreateDeviceId } from '../lib/biometric'

export function isNewDeviceOtpRequiredError(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('response' in err)) return false
  const resp = (err as { response?: { status?: number; data?: { detail?: { code?: string } } } }).response
  return resp?.status === 403 && resp?.data?.detail?.code === 'new_device_otp_required'
}

export function TrustDeviceOtpModal({
  open,
  onClose,
  onTrusted,
}: {
  open: boolean
  onClose: () => void
  onTrusted: () => void
}) {
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const [error, setError] = useState('')

  if (!open) return null

  const sendOtp = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.post<{ email?: string }>('/auth/trust-device/send-otp')
      setSent(true)
      setInfo(`Sent 6-digit verification code to ${data.email || 'your verified email'}.`)
    } catch (err) {
      setError(apiError(err, 'Could not send email OTP.'))
    } finally {
      setBusy(false)
    }
  }

  const confirmOtp = async () => {
    if (code.trim().length !== 6) return
    setBusy(true)
    setError('')
    try {
      await api.post('/auth/trust-device/confirm-otp', {
        device_id: getOrCreateDeviceId(),
        code: code.trim(),
      })
      setCode('')
      setSent(false)
      setInfo('')
      onTrusted()
      onClose()
    } catch (err) {
      setError(apiError(err, 'Invalid or expired OTP code.'))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto overscroll-contain bg-black/85 p-3 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="glass my-auto w-full max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-2xl border border-amber-400/40 p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
              <ShieldAlert size={15} /> New Device Protection
            </p>
            <h3 className="mt-1 text-lg font-semibold text-white">Verify Email OTP to Trust This Device</h3>
            <p className="mt-1 text-xs leading-5 text-slate-300">
              This account is locked to your primary Trusted Device. Confirm a 6-digit Email OTP before editing your Owner Profile or Face on this device.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X size={18} />
          </button>
        </div>

        {info && (
          <div className="flex items-start gap-2 rounded-md border border-lime/40 bg-lime/10 p-2.5 text-xs text-lime">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
            <p>{info}</p>
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 rounded-md border border-coral/40 bg-coral/10 p-2.5 text-xs text-coral">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        {!sent ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void sendOtp()}
            className="w-full rounded-lg bg-cyan py-2.5 text-xs font-bold text-ink disabled:opacity-50"
          >
            {busy ? 'Sending Email OTP...' : 'Send 6-Digit Email OTP'}
          </button>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit Email OTP"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="font-mono tracking-[0.35em]"
              />
              <KeyRound size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            </div>
            <button
              type="button"
              disabled={code.length !== 6 || busy}
              onClick={() => void confirmOtp()}
              className="w-full rounded-lg bg-lime py-2.5 text-xs font-bold text-ink disabled:opacity-50"
            >
              {busy ? 'Verifying...' : 'Confirm OTP & Trust This Device'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
