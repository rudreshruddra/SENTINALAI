import { useEffect, useRef, useState } from 'react'
import { API_BASE, getToken } from '../lib/api'
import { getUsbDebugConnected, isAndroidNativeApp } from '../lib/backgroundShield'
import { handleIncomingLiveMirror, setLiveMirrorSocket, setUsbMirrorActive } from '../lib/liveMirror'

function resolveWsUrl() {
  const configured = import.meta.env.VITE_WS_URL?.trim()
  if (configured && !(isAndroidNativeApp() && /^wss?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configured))) {
    return configured
  }
  const wsBase = API_BASE.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')
  return `${wsBase}/ws`
}

export function useRealtime(onMessage: (payload: { type: string; title?: string; description?: string; severity?: string; user_email?: string }) => void) {
  const [connected, setConnected] = useState(false)
  const callback = useRef(onMessage)
  useEffect(() => {
    callback.current = onMessage
  }, [onMessage])

  useEffect(() => {
    const token = getToken()
    if (!token) return
    let active = true
    let socket: WebSocket | null = null
    let retryTimer: number | null = null
    let usbPollTimer: number | null = null
    let lastUsbState: boolean | null = null
    const android = isAndroidNativeApp()

    const pushUsbPresence = async (force = false) => {
      if (!android || !active) return
      const usb = await getUsbDebugConnected()
      if (!active) return
      setUsbMirrorActive(usb)
      if ((force || usb !== lastUsbState) && socket && socket.readyState === WebSocket.OPEN) {
        lastUsbState = usb
        try {
          socket.send(JSON.stringify({ type: 'usb_presence', active: usb }))
        } catch {
          // ignore
        }
      }
    }

    const connect = () => {
      if (!active) return
      const clientKind = android ? 'android' : 'web'
      socket = new WebSocket(`${resolveWsUrl()}?token=${encodeURIComponent(token)}&client=${clientKind}`)
      socket.onopen = () => {
        if (!active) return
        setConnected(true)
        setLiveMirrorSocket(socket)
        if (android) {
          void pushUsbPresence(true)
        }
      }
      socket.onclose = () => {
        if (active) {
          setConnected(false)
          setLiveMirrorSocket(null)
          setUsbMirrorActive(false)
        }
        if (!active) return
        retryTimer = window.setTimeout(connect, 4000)
      }
      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data)
          if (parsed?.type === 'usb_pair_status') {
            if (!android) {
              setUsbMirrorActive(Boolean(parsed.connected))
            }
            return
          }
          if (parsed?.type === 'ui_mirror') {
            handleIncomingLiveMirror(parsed)
            return
          }
          callback.current(parsed)
        } catch { /* ignore malformed frame */ }
      }
    }

    connect()
    if (android) {
      usbPollTimer = window.setInterval(() => {
        void pushUsbPresence(false)
      }, 4000)
    }

    return () => {
      active = false
      if (retryTimer !== null) clearTimeout(retryTimer)
      if (usbPollTimer !== null) clearInterval(usbPollTimer)
      setLiveMirrorSocket(null)
      setUsbMirrorActive(false)
      socket?.close()
    }
  }, [])

  return connected
}
