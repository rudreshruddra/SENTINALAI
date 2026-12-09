import { useEffect, useRef, useState } from 'react'
import { API_BASE, getToken } from '../lib/api'

function resolveWsUrl() {
  const configured = import.meta.env.VITE_WS_URL?.trim()
  if (configured) return configured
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

    const connect = () => {
      if (!active) return
      socket = new WebSocket(`${resolveWsUrl()}?token=${encodeURIComponent(token)}`)
      socket.onopen = () => { if (active) setConnected(true) }
      socket.onclose = () => {
        if (!active) return
        setConnected(false)
        retryTimer = window.setTimeout(connect, 4000)
      }
      socket.onmessage = (event) => {
        try { callback.current(JSON.parse(event.data)) } catch { /* ignore malformed frame */ }
      }
    }

    connect()
    return () => {
      active = false
      if (retryTimer !== null) clearTimeout(retryTimer)
      socket?.close()
    }
  }, [])

  return connected
}
