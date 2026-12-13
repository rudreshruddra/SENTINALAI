import { ArrowRight, Camera, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useState } from 'react'

const SLIDES = [
  {
    icon: ShieldCheck,
    accent: 'text-cyan',
    bg: 'bg-cyan/15 border-cyan/30',
    title: 'Your Enterprise Device Security Workspace',
    subtitle: 'Protect your phone and browser with Master Security PIN + Live Biometric verification, Temporary Guest Pass, and real-time GPS perimeters.',
  },
  {
    icon: Camera,
    accent: 'text-coral',
    bg: 'bg-coral/15 border-coral/30',
    title: 'Capture Intruder Proof Instantly!',
    subtitle: 'Wrong PINs, unreadable guest faces, or moving outside your safe zone trigger silent photos, 5-second video proof, and siren alerts.',
  },
  {
    icon: Sparkles,
    accent: 'text-lime',
    bg: 'bg-lime/15 border-lime/30',
    title: 'Empower Your Decisions with Live Safety Scores!',
    subtitle: 'Access your real-time safety scorecard, Silent SOS guardian notifications, and 24/7 AI security briefings.',
  },
] as const

export const ONBOARDING_KEY = 'sentinel_onboarding_done'

export function OnboardingWalkthrough({
  open,
  onClose,
  onFinish,
}: {
  open: boolean
  onClose: () => void
  onFinish: () => void
}) {
  const [step, setStep] = useState(0)
  if (!open) return null

  const slide = SLIDES[step]
  const Icon = slide.icon
  const isLast = step === SLIDES.length - 1

  const complete = () => {
    localStorage.setItem(ONBOARDING_KEY, 'true')
    onFinish()
  }

  return (
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/85 p-4 backdrop-blur-md">
      <div className="glass relative w-full max-w-md rounded-2xl border border-emerald-400/25 bg-panel p-6 text-center shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-widest text-cyan">ZolGuard Tour</span>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem(ONBOARDING_KEY, 'true')
              onClose()
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-white/10 hover:text-white"
          >
            Skip <X size={14} />
          </button>
        </div>

        <div className={`mx-auto mt-8 grid h-24 w-24 place-items-center rounded-full border ${slide.bg}`}>
          <Icon className={slide.accent} size={42} />
        </div>

        <div className="mt-6 flex items-center justify-center gap-2">
          {SLIDES.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Slide ${idx + 1}`}
              onClick={() => setStep(idx)}
              className={`h-2 rounded-full transition-all ${idx === step ? 'w-7 bg-cyan' : 'w-2 bg-white/20 hover:bg-white/40'}`}
            />
          ))}
        </div>

        <h2 className="mt-6 text-2xl font-bold text-white">{slide.title}</h2>
        <p className="mt-3 text-sm leading-6 text-slate-300">{slide.subtitle}</p>

        <button
          type="button"
          onClick={() => (isLast ? complete() : setStep((s) => s + 1))}
          className="mt-8 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan px-5 py-3 text-sm font-bold text-ink shadow-glow hover:opacity-95"
        >
          {isLast ? 'Continue to Sign In' : 'Next'} <ArrowRight size={17} />
        </button>
      </div>
    </div>
  )
}
