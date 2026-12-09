import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'

let audioCtx: AudioContext | null = null
let sirenTimer: number | null = null
let activeOsc: OscillatorNode | null = null

export function isAlarmActive() {
  return sirenTimer !== null
}

export function startAlarm() {
  if (sirenTimer !== null) return
  try {
    const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    audioCtx = new AudioContextCtor()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(880, audioCtx.currentTime)
    gain.gain.setValueAtTime(0.32, audioCtx.currentTime)
    osc.connect(gain)
    gain.connect(audioCtx.destination)
    osc.start()
    activeOsc = osc
    let high = true
    sirenTimer = window.setInterval(() => {
      if (!audioCtx || !activeOsc) return
      high = !high
      activeOsc.frequency.setTargetAtTime(high ? 1180 : 620, audioCtx.currentTime, 0.04)
      navigator.vibrate?.([300, 120, 300])
    }, 360)
  } catch {
    sirenTimer = window.setInterval(() => navigator.vibrate?.([400, 150, 400]), 900)
  }
}

export function stopAlarm() {
  if (sirenTimer !== null) {
    clearInterval(sirenTimer)
    sirenTimer = null
  }
  try {
    activeOsc?.stop()
    activeOsc?.disconnect()
  } catch { /* ignore stop error */ }
  activeOsc = null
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
