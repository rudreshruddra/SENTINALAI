import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'

export type AlarmSoundId = 'classic_siren' | 'tactical_chime' | 'strobe_pulse' | 'deep_klaxon' | 'silent_vibrate'

export const ALARM_SOUND_OPTIONS: { id: AlarmSoundId; label: string; description: string }[] = [
  { id: 'classic_siren', label: 'Classic Threat Siren', description: 'High-contrast two-tone sawtooth siren + pulse vibrate' },
  { id: 'tactical_chime', label: 'Tactical Triple-Ping', description: 'Sharp ascending security alert tones (balanced)' },
  { id: 'strobe_pulse', label: 'Strobe Rapid Buzz', description: 'Fast staccato security buzzer with rhythmic haptic pulse' },
  { id: 'deep_klaxon', label: 'Deep Intruder Klaxon', description: 'Low resonant warning horn for noisy environments' },
  { id: 'silent_vibrate', label: 'Vibrate-Only Buzz', description: 'Zero audible speaker sound — discreet vibration alert only' },
]

const SOUND_KEY = 'zolguard_alarm_sound'
const ENABLED_KEY = 'zolguard_alarm_enabled'

export function setConfiguredAlarmSound(sound?: string | null) {
  if (!sound) return
  try {
    localStorage.setItem(SOUND_KEY, sound)
  } catch { /* ignore */ }
}

export function getConfiguredAlarmSound(): AlarmSoundId {
  try {
    const val = localStorage.getItem(SOUND_KEY) as AlarmSoundId | null
    if (val && ALARM_SOUND_OPTIONS.some((o) => o.id === val)) return val
  } catch { /* ignore */ }
  return 'classic_siren'
}

export function setConfiguredAlarmEnabled(enabled: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0')
  } catch { /* ignore */ }
}

export function isConfiguredAlarmEnabled(): boolean {
  try {
    const v = localStorage.getItem(ENABLED_KEY)
    return v === null ? true : v === '1'
  } catch {
    return true
  }
}

let audioCtx: AudioContext | null = null
let sirenTimer: number | null = null
let activeOsc: OscillatorNode | null = null
let activeGain: GainNode | null = null
let previewTimer: number | null = null

export function isAlarmActive() {
  return sirenTimer !== null
}

function playToneProfile(sound: AlarmSoundId) {
  if (sound === 'silent_vibrate') {
    sirenTimer = window.setInterval(() => navigator.vibrate?.([350, 140, 350]), 850)
    return
  }
  const AudioContextCtor =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  audioCtx = new AudioContextCtor()
  const osc = audioCtx.createOscillator()
  const gain = audioCtx.createGain()

  const profiles: Record<
    Exclude<AlarmSoundId, 'silent_vibrate'>,
    { type: OscillatorType; f1: number; f2: number; vol: number; ms: number; vib: number[] }
  > = {
    classic_siren: { type: 'sawtooth', f1: 1180, f2: 620, vol: 0.32, ms: 360, vib: [300, 120, 300] },
    tactical_chime: { type: 'triangle', f1: 1480, f2: 980, vol: 0.28, ms: 260, vib: [180, 100, 180] },
    strobe_pulse: { type: 'square', f1: 1640, f2: 440, vol: 0.24, ms: 160, vib: [140, 80, 140] },
    deep_klaxon: { type: 'sawtooth', f1: 360, f2: 240, vol: 0.36, ms: 440, vib: [420, 180, 420] },
  }
  const p = profiles[sound]
  osc.type = p.type
  osc.frequency.setValueAtTime(p.f1, audioCtx.currentTime)
  gain.gain.setValueAtTime(p.vol, audioCtx.currentTime)
  osc.connect(gain)
  gain.connect(audioCtx.destination)
  osc.start()
  activeOsc = osc
  activeGain = gain

  let tick = 0
  sirenTimer = window.setInterval(() => {
    if (!audioCtx || !activeOsc || !activeGain) return
    tick++
    if (sound === 'strobe_pulse') {
      activeGain.gain.setTargetAtTime(tick % 2 === 0 ? p.vol : 0.01, audioCtx.currentTime, 0.01)
      activeOsc.frequency.setTargetAtTime(tick % 4 < 2 ? p.f1 : p.f2, audioCtx.currentTime, 0.02)
    } else {
      activeOsc.frequency.setTargetAtTime(tick % 2 === 0 ? p.f1 : p.f2, audioCtx.currentTime, 0.04)
    }
    if (tick % 2 === 0) navigator.vibrate?.(p.vib)
  }, p.ms)
}

export function startAlarm(overrideSound?: AlarmSoundId) {
  if (sirenTimer !== null) return
  if (!overrideSound && !isConfiguredAlarmEnabled()) return
  const sound = overrideSound || getConfiguredAlarmSound()
  try {
    playToneProfile(sound)
  } catch {
    sirenTimer = window.setInterval(() => navigator.vibrate?.([400, 150, 400]), 900)
  }
}

export function previewAlarmSound(sound: AlarmSoundId) {
  stopAlarm()
  try {
    playToneProfile(sound)
    previewTimer = window.setTimeout(() => {
      stopAlarm()
    }, 1450)
  } catch { /* ignore preview errors */ }
}

export function stopAlarm() {
  if (previewTimer !== null) {
    clearTimeout(previewTimer)
    previewTimer = null
  }
  if (sirenTimer !== null) {
    clearInterval(sirenTimer)
    sirenTimer = null
  }
  try {
    activeOsc?.stop()
    activeOsc?.disconnect()
    activeGain?.disconnect()
  } catch { /* ignore stop error */ }
  activeOsc = null
  activeGain = null
  try {
    void audioCtx?.close()
  } catch { /* ignore close error */ }
  audioCtx = null
  navigator.vibrate?.(0)
}

export async function notifyDevice(title: string, body: string) {
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.checkPermissions()
      if (perm.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions()
        if (req.display !== 'granted') return
      }
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(Date.now() % 2_000_000_000),
            title,
            body,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      })
      return
    } catch { /* ignore native notification error */ }
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body })
    } catch { /* ignore web notification error */ }
  }
}
