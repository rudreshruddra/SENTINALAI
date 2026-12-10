import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { AlertCircle, Battery, BrainCircuit, CircleDot, LocateFixed, MapPinned, Radio, ShieldCheck, Trash2, Wifi } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { useRealtime } from '../hooks/useRealtime'
import { api } from '../lib/api'

type LiveState = { online: boolean; battery_percent: number | null; network_type: string; updated_at: string }
type LocationCheck = { zones_checked: number; outside_zones: string[] }
type Briefing = { answer: string; score: number; generated_at: string }
type GeofenceItem = { id: number; name: string; latitude: string; longitude: string; radius_meters: number; enabled: boolean }
type GrantItem = { id: number; name: string; active: boolean }
type NavigatorExtras = Navigator & { connection?: { effectiveType?: string }; getBattery?: () => Promise<{ level: number }> }
type LocationPermissionState = 'unsupported' | 'prompt' | 'granted' | 'denied' | 'checking'

const browserKey = 'sentinel_live_browser_device'
const locationOptions: PositionOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }

function locationErrorMessage(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) return 'Location permission was denied. Allow location access for this app, then enable live location again.'
  if (error.code === error.POSITION_UNAVAILABLE) return 'Your device could not provide a location fix. Check GPS/location services and try again.'
  if (error.code === error.TIMEOUT) return 'Location lookup timed out. Move somewhere with a clearer signal and try again.'
  return 'Live location could not start. Please check location services and try again.'
}

function readCurrentPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, locationOptions)
  })
}

function isMissingBrowserSession(error: unknown) {
  return error instanceof AxiosError && (error.response?.status === 404 || error.response?.status === 409)
}

export function LiveProtection() {
  const client = useQueryClient()
  const [deviceId, setDeviceId] = useState<number | null>(() => Number(localStorage.getItem(browserKey)) || null)
  const [locationOn, setLocationOn] = useState(false)
  const [locationPermission, setLocationPermission] = useState<LocationPermissionState>('checking')
  const [locationError, setLocationError] = useState('')
  const [zoneName, setZoneName] = useState('')
  const [zoneRadius, setZoneRadius] = useState(200)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const [locationCheck, setLocationCheck] = useState<LocationCheck | null>(null)
  const [browserSyncError, setBrowserSyncError] = useState('')

  const status = useQuery({
    queryKey: ['live', deviceId],
    queryFn: async () => (await api.get<LiveState>(`/devices/${deviceId}/live`)).data,
    enabled: !!deviceId,
    refetchInterval: 10000,
    retry: (count, error) => !isMissingBrowserSession(error) && count < 2,
  })

  const connect = useMutation({
    mutationFn: () => api.post<{ id: number }>('/devices/connect-browser', {
      name: `${navigator.userAgent.includes('Edg') ? 'Edge' : navigator.userAgent.includes('Chrome') ? 'Chrome' : 'Browser'} on this computer`,
      platform: navigator.platform || 'Web browser',
      user_agent: navigator.userAgent,
    }),
    onSuccess: ({ data }) => {
      localStorage.setItem(browserKey, String(data.id))
      setDeviceId(data.id)
      setBrowserSyncError('')
      client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  const briefing = useMutation({ mutationFn: async () => (await api.post<Briefing>('/ai/live-briefing')).data })

  const sync = useCallback(async (online: boolean) => {
    if (!deviceId) return
    const extras = navigator as NavigatorExtras
    let battery: number | undefined
    try {
      battery = extras.getBattery ? Math.round((await extras.getBattery()).level * 100) : undefined
    } catch {
      // Battery access is optional; keep syncing without an unavailable reading.
      battery = undefined
    }
    try {
      await api.post(`/devices/${deviceId}/browser-sync`, {
        online,
        battery_percent: battery,
        network_type: extras.connection?.effectiveType ?? 'unknown',
        user_agent: navigator.userAgent,
      })
      setBrowserSyncError('')
      client.invalidateQueries({ queryKey: ['live', deviceId] })
      client.invalidateQueries({ queryKey: ['dashboard'] })
      client.invalidateQueries({ queryKey: ['metrics'] })
    } catch (error) {
      if (isMissingBrowserSession(error)) {
        localStorage.removeItem(browserKey)
        setDeviceId(null)
        setBrowserSyncError('This saved browser session no longer exists. Connect this browser again to resume live protection.')
      } else {
        setBrowserSyncError('Browser status could not sync. Check that the backend server is running and reachable.')
      }
    }
  }, [client, deviceId])

  useEffect(() => {
    if (!deviceId) return
    void sync(navigator.onLine)
    const tick = window.setInterval(() => void sync(navigator.onLine), 20000)
    const online = () => void sync(true)
    const offline = () => void sync(false)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => {
      clearInterval(tick)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [deviceId, sync])

  useEffect(() => {
    if (!status.error || !isMissingBrowserSession(status.error)) return
    localStorage.removeItem(browserKey)
    setDeviceId(null)
    setBrowserSyncError('This saved browser session no longer exists. Connect this browser again to resume live protection.')
  }, [status.error])

  const onLiveEvent = useCallback((event: { type: string }) => {
    if (event.type === 'security_alert') {
      void client.invalidateQueries({ queryKey: ['dashboard'] })
      void client.invalidateQueries({ queryKey: ['alerts'] })
    }
  }, [client])
  const connected = useRealtime(onLiveEvent)

  const postLocation = useCallback(async (next: GeolocationPosition) => {
    setPosition(next)
    setLocationError('')
    const { data } = await api.post<LocationCheck>('/location/check', {
      latitude: next.coords.latitude,
      longitude: next.coords.longitude,
      accuracy_meters: Math.round(next.coords.accuracy),
    })
    setLocationCheck(data)
    void client.invalidateQueries({ queryKey: ['live-context'] })
    void client.invalidateQueries({ queryKey: ['alerts'] })
  }, [client])

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setLocationPermission('unsupported')
      return
    }
    let cancelled = false
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' }).then(result => {
        if (!cancelled) setLocationPermission(result.state)
        result.onchange = () => setLocationPermission(result.state)
      }).catch(() => {
        if (!cancelled) setLocationPermission('prompt')
      })
    } else {
      setLocationPermission('prompt')
    }
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!locationOn) return
    if (!('geolocation' in navigator)) {
      setLocationError('Live location is not supported on this device or browser.')
      setLocationOn(false)
      return
    }
    let active = true
    let watch: number | null = null
    setLocationError('')
    readCurrentPosition().then(first => {
      if (!active) return
      void postLocation(first)
      watch = navigator.geolocation.watchPosition(
        next => {
          void postLocation(next).catch(() => setLocationError('Location reached the device, but could not sync to SentinelAI. Check your connection.'))
        },
        error => {
          if (!active) return
          setLocationError(locationErrorMessage(error))
          setLocationOn(false)
        },
        locationOptions,
      )
    }).catch((error: GeolocationPositionError) => {
      if (!active) return
      setLocationError(locationErrorMessage(error))
      setLocationOn(false)
    })
    return () => {
      active = false
      if (watch !== null) navigator.geolocation.clearWatch(watch)
    }
  }, [locationOn, postLocation])

  const toggleLocation = () => {
    if (locationPermission === 'unsupported') {
      setLocationError('Live location is not supported on this device or browser.')
      return
    }
    setLocationOn(active => !active)
  }

  const geofences = useQuery({
    queryKey: ['geofences'],
    queryFn: async () => (await api.get<GeofenceItem[]>('/geofences')).data,
  })

  const grants = useQuery({
    queryKey: ['guard-grants'],
    queryFn: async () => (await api.get<GrantItem[]>('/guard/grants')).data,
  })

  const deleteZone = useMutation({
    mutationFn: (id: number) => api.delete(`/geofences/${id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['live-context'] })
    },
  })

  const saveZone = useMutation({
    mutationFn: () => {
      if (!position) throw new Error('No current location available')
      return api.post('/geofences', {
        name: zoneName.trim(),
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        radius_meters: zoneRadius,
        enabled: true,
      })
    },
    onSuccess: () => {
      setZoneName('')
      void client.invalidateQueries({ queryKey: ['geofences'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
      void client.invalidateQueries({ queryKey: ['live-context'] })
    },
  })

  const browserStatusValue = status.isLoading ? 'Checking' : status.isError ? 'Connection issue' : status.data?.online ? 'Online' : 'Offline'
  const browserStatusTone = status.isError || status.data?.online === false ? 'text-coral' : status.data?.online ? 'text-lime' : 'text-cyan'

  return <div className="mx-auto max-w-4xl">
    <header>
      <p className="text-sm font-semibold text-cyan">REAL-TIME PROTECTION</p>
      <h1 className="mt-1 text-3xl font-semibold">Protect this browser session</h1>
      <p className="mt-2 max-w-2xl leading-7 text-slate-400">This screen uses the capabilities your browser exposes after permission. Connection state is synchronised continuously; location is used only while you explicitly enable it.</p>
    </header>
    {browserSyncError && <div className="mt-5 flex items-start gap-2 rounded-md border border-coral/35 bg-coral/10 p-4 text-sm text-coral">
      <AlertCircle size={17} className="mt-0.5 shrink-0" />
      <p>{browserSyncError}</p>
    </div>}
    {!deviceId ? <section className="glass mt-7 rounded-lg p-6">
      <ShieldCheck className="text-lime" />
      <h2 className="mt-4 text-xl font-semibold">Connect this browser</h2>
      <p className="mt-2 text-sm leading-6 text-slate-400">Create a real device record for the browser you are in. Your first telemetry points will begin appearing on the Overview graph after connection.</p>
      <button onClick={() => connect.mutate()} disabled={connect.isPending} className="mt-5 rounded-md bg-cyan px-4 py-2 text-sm font-semibold text-ink">{connect.isPending ? 'Connecting browser...' : 'Connect this browser'}</button>
    </section> : <>
      <section className="mt-7 grid gap-4 md:grid-cols-3">
        <Metric icon={<CircleDot />} label="Browser status" value={browserStatusValue} tone={browserStatusTone} />
        <Metric icon={<Battery />} label="Battery" value={status.data?.battery_percent == null ? 'Unavailable' : `${status.data.battery_percent}%`} tone="text-cyan" />
        <Metric icon={<Wifi />} label="Network" value={status.data?.network_type ?? 'Checking'} tone="text-cyan" />
      </section>
      <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
        <Radio size={14} className={connected ? 'text-lime' : 'text-coral'} />
        {connected ? 'Private live stream connected' : 'Reconnecting to private live stream'}
        {status.data && <span>- Last synced {new Date(status.data.updated_at).toLocaleTimeString()}</span>}
      </div>
      <section className="glass mt-5 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <div className="flex items-center gap-2"><BrainCircuit className="text-cyan" /><h2 className="font-semibold">AI live security reading</h2></div>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-400">Ask the AI to read your latest real browser state and recent security events. It reports known facts, gaps in the data, and one practical next action.</p>
          </div>
          <button onClick={() => briefing.mutate()} disabled={briefing.isPending} className="rounded-md bg-lime px-4 py-2 text-sm font-semibold text-ink">{briefing.isPending ? 'Reading live state...' : 'Generate live briefing'}</button>
        </div>
        {briefing.data && <div className="mt-5 rounded-md border border-cyan/30 bg-cyan/5 p-4">
          <p className="text-xs font-semibold text-cyan">AI BRIEFING - SCORE {briefing.data.score}</p>
          <p className="mt-2 whitespace-pre-line text-sm leading-7 text-slate-200">{briefing.data.answer}</p>
          <p className="mt-3 text-xs text-slate-500">Generated {new Date(briefing.data.generated_at).toLocaleTimeString()} from your current workspace records.</p>
        </div>}
      </section>
      <section className="glass mt-5 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2"><MapPinned className="text-cyan" /><h2 className="font-semibold">Live location boundaries</h2></div>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-400">Location monitoring is temporary and browser-permission based. Save your current position as a named boundary, then SentinelAI will create an inbox alert if the live session is outside it.</p>
          </div>
          <button onClick={toggleLocation} disabled={locationPermission === 'unsupported'} className={`rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-60 ${locationOn ? 'bg-coral text-white' : 'bg-cyan text-ink'}`}>{locationOn ? 'Stop live location' : 'Enable live location'}</button>
        </div>
        {locationError && <div className="mt-5 flex items-start gap-2 rounded-md border border-coral/35 bg-coral/10 p-4 text-sm text-coral">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <p>{locationError}</p>
        </div>}
        {locationOn && <div className="mt-5 rounded-md bg-white/[.04] p-4">
          <p className="text-sm text-lime">{position ? 'Location monitoring is active.' : 'Waiting for a GPS fix...'}</p>
          {position && <p className="mt-2 text-xs text-slate-400">Signal accuracy: approximately {Math.round(position.coords.accuracy)} metres. {locationCheck?.outside_zones.length ? `Outside: ${locationCheck.outside_zones.join(', ')}.` : locationCheck?.zones_checked ? 'Inside your enabled boundaries.' : 'No boundaries saved yet.'}</p>}
          {position && <div className="mt-4 flex flex-wrap gap-2">
            <select
              aria-label="Assign active person"
              value={(grants.data || []).some((g) => g.active && g.name === zoneName) ? zoneName : ''}
              onChange={(event) => { if (event.target.value) setZoneName(event.target.value) }}
              className="max-w-[180px]"
            >
              <option value="">Select active person...</option>
              {(grants.data || []).filter((g) => g.active).map((g) => (
                <option key={g.id} value={g.name}>{g.name}</option>
              ))}
            </select>
            <input className="max-w-xs" value={zoneName} onChange={event => setZoneName(event.target.value)} placeholder="Name this location or person" />
            <input className="w-32" type="number" min="50" value={zoneRadius} onChange={event => setZoneRadius(Number(event.target.value))} />
            <button disabled={!zoneName.trim() || saveZone.isPending} onClick={() => saveZone.mutate()} className="flex items-center gap-1 rounded-md border border-cyan/50 px-3 py-2 text-sm text-cyan disabled:opacity-50"><LocateFixed size={16} /> Save current boundary</button>
          </div>}
        </div>}
        <div className="mt-5 border-t border-white/10 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Saved location boundaries ({geofences.data?.length ?? 0})</h3>
            <Link to="/app/guard" className="text-xs font-semibold text-cyan hover:underline">+ Add / Manage Person</Link>
          </div>
          {geofences.data?.length ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {geofences.data.map((z) => (
                <div key={z.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[.04] px-3 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-white">{z.name}</p>
                    <p className="text-slate-400">{Number(z.latitude).toFixed(4)}, {Number(z.longitude).toFixed(4)} · {z.radius_meters}m</p>
                  </div>
                  <button
                    type="button"
                    disabled={deleteZone.isPending}
                    onClick={() => deleteZone.mutate(z.id)}
                    className="inline-flex items-center gap-1 rounded border border-coral/40 bg-coral/10 px-2.5 py-1 text-coral hover:bg-coral/20 disabled:opacity-50"
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">No saved boundaries yet. Revoked people are automatically removed from here.</p>
          )}
        </div>
      </section>
    </>}
  </div>
}

function Metric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: string }) {
  return <article className="glass rounded-lg p-5">
    <span className={tone}>{icon}</span>
    <p className="mt-4 text-xs text-slate-400">{label.toUpperCase()}</p>
    <p className={`mt-1 text-xl font-semibold ${tone}`}>{value}</p>
  </article>
}
