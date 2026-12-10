import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Bell, Camera, CheckCircle2, MapPin, ShieldAlert, ShieldCheck, Siren, Volume2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'

const SOS_SLIDES = [
  {
    icon: Volume2,
    badge: 'Step 1 of 3',
    accent: 'text-cyan',
    bg: 'bg-cyan/15 border-cyan/30',
    title: 'How to Trigger Silent SOS',
    body: 'Tap the Silent SOS button below (or enter your Duress Trap PIN on the Guard Lock screen) whenever you feel unsafe or forced to unlock your phone.',
    bullets: ['1-Tap Silent SOS button inside Safety Center', 'Or enter your secret Duress PIN on the lock screen', 'Works silently without alerting an intruder'],
  },
  {
    icon: ShieldCheck,
    badge: 'Step 2 of 3',
    accent: 'text-lime',
    bg: 'bg-lime/15 border-lime/30',
    title: 'What Happens Next?',
    body: 'Once triggered, SentinelAI silently activates SOS mode, locks down evidence, and immediately records your precise live GPS location.',
    bullets: ['Captures exact live GPS coordinates & accuracy', 'Saves a permanent high-priority incident in your vault', 'Syncs across all open SentinelAI sessions in real time'],
  },
  {
    icon: Siren,
    badge: 'Step 3 of 3',
    accent: 'text-coral',
    bg: 'bg-coral/15 border-coral/30',
    title: 'Guardian Notification',
    body: 'Your designated Safety Circle guardians and emergency inbox receive an immediate high-priority alert with your live location link to help you.',
    bullets: ['Instant email & Security Inbox alert sent', 'Prefilled Google Maps / OpenStreetMap location link', 'Ready for 1-tap SMS or WhatsApp check-in'],
  },
] as const

export function SosAndPermissionsHub() {
  const client = useQueryClient()
  const [sosGuideOpen, setSosGuideOpen] = useState(false)
  const [sosStep, setSosStep] = useState(0)
  const [sosNotice, setSosNotice] = useState('')
  const [permStatus, setPermStatus] = useState<{ location: string; camera: string; notifications: string }>({
    location: 'prompt',
    camera: 'prompt',
    notifications: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  })

  useEffect(() => {
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' }).then((r) => setPermStatus((p) => ({ ...p, location: r.state }))).catch(() => {})
      navigator.permissions.query({ name: 'camera' as PermissionName }).then((r) => setPermStatus((p) => ({ ...p, camera: r.state }))).catch(() => {})
    }
  }, [])

  const grantLocation = () => {
    if (!('geolocation' in navigator)) return
    navigator.geolocation.getCurrentPosition(
      () => setPermStatus((p) => ({ ...p, location: 'granted' })),
      () => setPermStatus((p) => ({ ...p, location: 'denied' })),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const grantCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      stream.getTracks().forEach((t) => t.stop())
      setPermStatus((p) => ({ ...p, camera: 'granted' }))
    } catch {
      setPermStatus((p) => ({ ...p, camera: 'denied' }))
    }
  }

  const grantNotifications = async () => {
    if (typeof Notification === 'undefined') return
    const res = await Notification.requestPermission()
    setPermStatus((p) => ({ ...p, notifications: res }))
  }

  const triggerSilentSos = useMutation({
    mutationFn: async () => {
      let latitude: number | undefined
      let longitude: number | undefined
      if ('geolocation' in navigator) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 5000 }),
          )
          latitude = pos.coords.latitude
          longitude = pos.coords.longitude
        } catch {
          // Optional GPS
        }
      }
      const { data } = await api.post<{ incident_id: number; recorded_at: string }>('/guard/power-event', {
        event_type: 'silent_sos',
        actor: 'Silent SOS Activated',
        device_label: navigator.platform || 'SentinelAI Mobile',
        latitude,
        longitude,
      })
      return { ...data, latitude, longitude }
    },
    onSuccess: (data) => {
      const gps = data.latitude != null && data.longitude != null ? ` at (${data.latitude.toFixed(4)}, ${data.longitude.toFixed(4)})` : ''
      setSosNotice(`Silent SOS recorded (Incident #${data.incident_id})${gps}. Alert sent to your Security Inbox & Guardian alerts.`)
      void client.invalidateQueries({ queryKey: ['alerts'] })
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['live-context'] })
    },
  })

  const slide = SOS_SLIDES[sosStep]
  const SlideIcon = slide.icon

  return (
    <section className="mt-5 grid gap-4 lg:grid-cols-2">
      {/* Silent SOS & Guardian Notification Card */}
      <article className="rounded-xl border border-coral/35 bg-coral/10 p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Siren className="text-coral" size={19} />
              <h2 className="font-semibold text-white">Silent SOS &amp; Guardian Alert</h2>
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-300">
              Silently share your live GPS coordinates and trigger a high-priority Guardian alert without sounding a loud alarm.
            </p>
          </div>
          <button
            type="button"
            onClick={() => { setSosStep(0); setSosGuideOpen(true) }}
            className="shrink-0 rounded-md border border-white/20 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            How SOS Works
          </button>
        </div>

        {sosNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-lime/40 bg-lime/10 px-3 py-2 text-xs text-lime">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{sosNotice}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={triggerSilentSos.isPending}
            onClick={() => triggerSilentSos.mutate()}
            className="inline-flex items-center gap-2 rounded-lg bg-coral px-4 py-2 text-xs font-bold text-white shadow hover:opacity-90 disabled:opacity-50"
          >
            <ShieldAlert size={15} /> {triggerSilentSos.isPending ? 'Activating Silent SOS...' : 'Activate Silent SOS Now'}
          </button>
        </div>
      </article>

      {/* Guided Permission Readiness Hub */}
      <article className="glass rounded-xl border border-cyan/25 p-5 space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <MapPin className="text-cyan" size={19} />
            <h2 className="font-semibold text-white">Device Permissions Hub</h2>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Grant precise location, camera, and alert permissions so SentinelAI can protect your device in real time.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3 text-xs">
          <button
            type="button"
            onClick={grantLocation}
            className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
              permStatus.location === 'granted' ? 'border-lime/40 bg-lime/10 text-lime' : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            <MapPin size={15} />
            <span className="font-semibold">Location GPS</span>
            <span className="text-[10px] opacity-80">{permStatus.location === 'granted' ? 'Granted ✓' : 'Grant Access'}</span>
          </button>
          <button
            type="button"
            onClick={() => void grantCamera()}
            className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
              permStatus.camera === 'granted' ? 'border-lime/40 bg-lime/10 text-lime' : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            <Camera size={15} />
            <span className="font-semibold">Camera Proof</span>
            <span className="text-[10px] opacity-80">{permStatus.camera === 'granted' ? 'Granted ✓' : 'Grant Access'}</span>
          </button>
          <button
            type="button"
            onClick={() => void grantNotifications()}
            className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
              permStatus.notifications === 'granted' ? 'border-lime/40 bg-lime/10 text-lime' : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            <Bell size={15} />
            <span className="font-semibold">Alert Push</span>
            <span className="text-[10px] opacity-80">{permStatus.notifications === 'granted' ? 'Granted ✓' : 'Enable Alerts'}</span>
          </button>
        </div>
      </article>

      {/* 3-Step SOS Walkthrough Modal */}
      {sosGuideOpen && (
        <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/85 p-4 backdrop-blur-md">
          <div className="glass w-full max-w-md rounded-2xl border border-orange-400/25 bg-[#120704] p-6 text-center shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-widest text-cyan">{slide.badge}</span>
              <button type="button" onClick={() => setSosGuideOpen(false)} className="rounded p-1 text-slate-400 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <div className={`mx-auto mt-6 grid h-20 w-20 place-items-center rounded-full border ${slide.bg}`}>
              <SlideIcon className={slide.accent} size={36} />
            </div>
            <h3 className="mt-5 text-xl font-bold text-white">{slide.title}</h3>
            <p className="mt-2 text-sm leading-6 text-slate-300">{slide.body}</p>
            <ul className="mt-4 space-y-1.5 text-left text-xs text-slate-300">
              {slide.bullets.map((b) => (
                <li key={b} className="flex items-center gap-2 rounded-md bg-white/[.04] px-3 py-2">
                  <CheckCircle2 size={13} className="shrink-0 text-lime" /> {b}
                </li>
              ))}
            </ul>
            <div className="mt-6 flex items-center justify-between">
              <div className="flex gap-1.5">
                {SOS_SLIDES.map((_, idx) => (
                  <span key={idx} className={`h-2 rounded-full transition-all ${idx === sosStep ? 'w-6 bg-cyan' : 'w-2 bg-white/20'}`} />
                ))}
              </div>
              <button
                type="button"
                onClick={() => (sosStep === SOS_SLIDES.length - 1 ? setSosGuideOpen(false) : setSosStep((s) => s + 1))}
                className="inline-flex items-center gap-1.5 rounded-full bg-cyan px-5 py-2 text-xs font-bold text-ink"
              >
                {sosStep === SOS_SLIDES.length - 1 ? 'Got it' : 'Next'} <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
