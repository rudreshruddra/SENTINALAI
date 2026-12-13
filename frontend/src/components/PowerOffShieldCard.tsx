import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Power, ShieldAlert, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { API_BASE, api, getToken } from '../lib/api'

const CHECKLIST_KEY = 'sentinel_power_hardening_checklist'

type HardeningChecks = {
  requirePinPowerOff: boolean
  offlineFindMyDevice: boolean
  lockScreenNotificationsHidden: boolean
  beaconEnabled: boolean
}

const DEFAULT_CHECKS: HardeningChecks = {
  requirePinPowerOff: false,
  offlineFindMyDevice: false,
  lockScreenNotificationsHidden: false,
  beaconEnabled: true,
}

export function PowerOffShieldCard({ guardEnabled }: { guardEnabled: boolean }) {
  const client = useQueryClient()
  const [checks, setChecks] = useState<HardeningChecks>(() => {
    try {
      const raw = localStorage.getItem(CHECKLIST_KEY)
      return raw ? { ...DEFAULT_CHECKS, ...JSON.parse(raw) } : DEFAULT_CHECKS
    } catch {
      return DEFAULT_CHECKS
    }
  })
  const [notice, setNotice] = useState('')

  const toggle = (key: keyof HardeningChecks) => {
    setChecks((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      localStorage.setItem(CHECKLIST_KEY, JSON.stringify(next))
      return next
    })
  }

  // Automatic last-gasp beacon when a guarded session is abruptly closed or powered off
  useEffect(() => {
    if (!guardEnabled || !checks.beaconEnabled) return
    const sendLastGasp = () => {
      const token = getToken()
      if (!token) return
      const payload = JSON.stringify({
        event_type: 'shutdown_attempt',
        actor: 'Guarded session exit / power-off',
        device_label: navigator.platform || 'Mobile / Browser device',
      })
      try {
        void fetch(`${API_BASE}/guard/power-event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: payload,
          keepalive: true,
        })
      } catch {
        // Ignore network errors during abrupt power-off
      }
    }
    window.addEventListener('pagehide', sendLastGasp)
    return () => window.removeEventListener('pagehide', sendLastGasp)
  }, [guardEnabled, checks.beaconEnabled])

  const testBeacon = useMutation({
    mutationFn: async () => {
      let latitude: number | undefined
      let longitude: number | undefined
      if ('geolocation' in navigator) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3500 }),
          )
          latitude = pos.coords.latitude
          longitude = pos.coords.longitude
        } catch {
          // Optional GPS
        }
      }
      const { data } = await api.post<{ incident_id: number; recorded_at: string }>('/guard/power-event', {
        event_type: 'test_shutdown',
        actor: 'Primary Holder diagnostic check',
        device_label: navigator.platform || 'ZolGuard Device',
        latitude,
        longitude,
      })
      return data
    },
    onSuccess: (data) => {
      setNotice(`Last-gasp shutdown alert recorded (Incident #${data.incident_id}) at ${new Date(data.recorded_at).toLocaleTimeString()}.`)
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  const completedSteps = [checks.requirePinPowerOff, checks.offlineFindMyDevice, checks.lockScreenNotificationsHidden, checks.beaconEnabled].filter(Boolean).length

  return (
    <section className="glass rounded-xl border border-coral/25 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Power className="text-coral" size={19} />
            <h2 className="font-semibold">Power-Off &amp; Anti-Shutdown Shield</h2>
            <span className="rounded-full bg-lime/15 px-2.5 py-0.5 text-[10px] font-semibold text-lime">
              {completedSteps}/4 Active
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Preserves last-gasp GPS &amp; evidence if someone switches off your phone, listens to Android{' '}
            <code className="text-slate-300">ACTION_SHUTDOWN</code> / <code className="text-slate-300">BOOT_COMPLETED</code>, and re-locks immediately on restart.
          </p>
        </div>
        <button
          type="button"
          disabled={testBeacon.isPending}
          onClick={() => testBeacon.mutate()}
          className="inline-flex items-center gap-1.5 rounded-md border border-coral/40 bg-coral/10 px-3 py-1.5 text-xs font-semibold text-coral hover:bg-coral/20 disabled:opacity-50"
        >
          <ShieldAlert size={14} /> {testBeacon.isPending ? 'Recording...' : 'Test Shutdown Alert'}
        </button>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-lime/35 bg-lime/10 px-3 py-2 text-xs text-lime">
          <CheckCircle2 size={14} />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-black/30 p-3">
          <input
            type="checkbox"
            checked={checks.beaconEnabled}
            onChange={() => toggle('beaconEnabled')}
            className="mt-0.5 h-4 w-4 accent-cyan"
          />
          <div>
            <p className="font-semibold text-white">Last-Gasp Shutdown &amp; Exit Beacon</p>
            <p className="mt-0.5 text-slate-400">
              Automatically logs power-off / forced app exit timestamp and last GPS to your Security Inbox &amp; Evidence Vault.
            </p>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-black/30 p-3">
          <input
            type="checkbox"
            checked={checks.requirePinPowerOff}
            onChange={() => toggle('requirePinPowerOff')}
            className="mt-0.5 h-4 w-4 accent-lime"
          />
          <div>
            <p className="font-semibold text-white">Require PIN to Power Off (Android Setting)</p>
            <p className="mt-0.5 text-slate-400">
              Android Settings → Security &amp; Privacy → <strong className="text-slate-200">Require password to power off</strong> (blocks hardware power button on lock screen).
            </p>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-black/30 p-3">
          <input
            type="checkbox"
            checked={checks.offlineFindMyDevice}
            onChange={() => toggle('offlineFindMyDevice')}
            className="mt-0.5 h-4 w-4 accent-lime"
          />
          <div>
            <p className="font-semibold text-white">Offline Find My Device Enabled</p>
            <p className="mt-0.5 text-slate-400">
              Settings → Google → Find My Device → <strong className="text-slate-200">Find your offline devices</strong> so tracking works even when powered off.
            </p>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-black/30 p-3">
          <input
            type="checkbox"
            checked={checks.lockScreenNotificationsHidden}
            onChange={() => toggle('lockScreenNotificationsHidden')}
            className="mt-0.5 h-4 w-4 accent-lime"
          />
          <div>
            <p className="font-semibold text-white">Hide Sensitive OTPs on Lock Screen</p>
            <p className="mt-0.5 text-slate-400">
              Prevents an intruder from reading password-reset emails or OTPs while the device is locked.
            </p>
          </div>
        </label>
      </div>

      <div className="flex items-center gap-2 rounded-lg bg-white/[.03] px-3 py-2 text-[11px] text-slate-400">
        <Smartphone size={14} className="shrink-0 text-cyan" />
        <span>
          Android APK native <strong className="text-slate-200">PowerGuardReceiver</strong> is wired for <code className="text-slate-300">ACTION_SHUTDOWN</code> &amp; <code className="text-slate-300">BOOT_COMPLETED</code> so ZolGuard automatically enforces Security Lock after any reboot.
        </span>
      </div>
    </section>
  )
}
