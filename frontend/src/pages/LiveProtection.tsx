import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { AlertCircle, Battery, BrainCircuit, Check, CircleDot, Copy, ExternalLink, LocateFixed, MapPinned, Pause, Pencil, Play, Radio, Save, ShieldCheck, Trash2, Wifi, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { useRealtime } from '../hooks/useRealtime'
import { api, apiError } from '../lib/api'
import { fetchLiveLocationPreference, getLocalLiveLocationEnabled, LIVE_LOCATION_EVENT, updateLiveLocationPreference } from '../lib/liveLocation'
import { formatLocalTime } from '../lib/time'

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

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(a)))
}

export function LiveProtection() {
  const client = useQueryClient()
  const [deviceId, setDeviceId] = useState<number | null>(() => Number(localStorage.getItem(browserKey)) || null)
  const [locationOn, setLocationOn] = useState<boolean>(() => getLocalLiveLocationEnabled())
  const [togglingLocation, setTogglingLocation] = useState(false)
  const isGuestSession = Boolean(sessionStorage.getItem('sentinel_access_log_id'))
  const [locationPermission, setLocationPermission] = useState<LocationPermissionState>('checking')
  const [locationError, setLocationError] = useState('')
  const [zoneName, setZoneName] = useState('')
  const [zoneRadius, setZoneRadius] = useState(200)
  const [editingZone, setEditingZone] = useState<{ id: number; name: string; radius_meters: number; latitude: number; longitude: number; enabled: boolean } | null>(null)
  const [copiedCoords, setCopiedCoords] = useState(false)
  const [zoneNotice, setZoneNotice] = useState('')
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
    void fetchLiveLocationPreference().then((enabled) => setLocationOn(enabled))
    const onToggle = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail
      setLocationOn(Boolean(detail?.enabled))
    }
    window.addEventListener(LIVE_LOCATION_EVENT, onToggle)
    return () => window.removeEventListener(LIVE_LOCATION_EVENT, onToggle)
  }, [])

  useEffect(() => {
    if (!locationOn) return
    if (!('geolocation' in navigator)) {
      setLocationError('Live location is not supported on this device or browser.')
      return
    }
    let active = true
    let watch: number | null = null
    setLocationError('')
    const startWatch = () => {
      watch = navigator.geolocation.watchPosition(
        next => {
          void postLocation(next).catch(() => setLocationError('Location reached the device, but could not sync to ZolGuard. Check your connection.'))
        },
        error => {
          if (!active) return
          // Keep Always-On Live Location enabled; only report signal warning until Owner explicitly disables it
          setLocationError(locationErrorMessage(error))
        },
        locationOptions,
      )
    }
    readCurrentPosition().then(first => {
      if (!active) return
      void postLocation(first)
      startWatch()
    }).catch((error: GeolocationPositionError) => {
      if (!active) return
      setLocationError(locationErrorMessage(error))
      startWatch()
    })
    return () => {
      active = false
      if (watch !== null) navigator.geolocation.clearWatch(watch)
    }
  }, [locationOn, postLocation])

  const toggleLocation = async () => {
    if (locationPermission === 'unsupported') {
      setLocationError('Live location is not supported on this device or browser.')
      return
    }
    if (locationOn && isGuestSession) {
      setLocationError('Only the Primary Holder (Owner) can disable Always-On Live Location.')
      return
    }
    setTogglingLocation(true)
    setLocationError('')
    try {
      const next = await updateLiveLocationPreference(!locationOn)
      setLocationOn(next)
      void client.invalidateQueries({ queryKey: ['live-context'] })
    } catch (err) {
      setLocationError(apiError(err, 'Could not update Always-On Live Location setting.'))
    } finally {
      setTogglingLocation(false)
    }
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

  const updateZone = useMutation({
    mutationFn: (z: { id: number; name: string; latitude: number; longitude: number; radius_meters: number; enabled: boolean }) =>
      api.put(`/geofences/${z.id}`, {
        name: z.name.trim(),
        latitude: z.latitude,
        longitude: z.longitude,
        radius_meters: z.radius_meters,
        enabled: z.enabled,
      }),
    onSuccess: () => {
      setEditingZone(null)
      setZoneNotice('Boundary updated and saved.')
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
      setZoneNotice(`Saved boundary "${zoneName.trim()}" (${zoneRadius}m).`)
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
        {status.data && <span>- Last synced {formatLocalTime(status.data.updated_at)}</span>}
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
          <p className="mt-3 text-xs text-slate-500">Generated {formatLocalTime(briefing.data.generated_at)} from your current workspace records.</p>
        </div>}
      </section>
      <section className="glass mt-5 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <MapPinned className="text-cyan" />
              <h2 className="font-semibold">Live location boundaries</h2>
              {locationOn && (
                <span className="rounded-full border border-lime/40 bg-lime/15 px-2.5 py-0.5 text-[11px] font-semibold text-lime">
                  Always-On Locked
                </span>
              )}
            </div>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-400">Once enabled by the Owner, Live Location stays permanently ON across tabs, app close, and reopen (and runs 24/7 in Android background) until the Owner explicitly disables it.</p>
          </div>
          <button
            onClick={() => void toggleLocation()}
            disabled={togglingLocation || locationPermission === 'unsupported' || (locationOn && isGuestSession)}
            className={`rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-60 ${locationOn ? 'bg-coral text-white' : 'bg-cyan text-ink'}`}
          >
            {togglingLocation
              ? 'Saving...'
              : locationOn
                ? (isGuestSession ? 'Locked by Owner' : 'Disable live location')
                : 'Enable always-on live location'}
          </button>
        </div>
        {locationError && <div className="mt-5 flex items-start gap-2 rounded-md border border-coral/35 bg-coral/10 p-4 text-sm text-coral">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <p>{locationError}</p>
        </div>}
        {locationOn && <div className="mt-5 rounded-xl border border-cyan/25 bg-black/35 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-lime">{position ? 'Location monitoring is active' : 'Waiting for a GPS fix...'}</p>
              {position && (
                <p className="mt-1 text-xs text-slate-300">
                  Live GPS: <span className="font-mono text-white">{position.coords.latitude.toFixed(5)}, {position.coords.longitude.toFixed(5)}</span> · Accuracy ±{Math.round(position.coords.accuracy)}m ·{' '}
                  <span className={locationCheck?.outside_zones.length ? 'font-semibold text-coral' : 'font-semibold text-lime'}>
                    {locationCheck?.outside_zones.length
                      ? `Outside: ${locationCheck.outside_zones.join(', ')}`
                      : locationCheck?.zones_checked
                        ? 'Inside all enabled boundaries'
                        : 'Ready to save first venue'}
                  </span>
                </p>
              )}
            </div>
            {position && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)}`)
                    setCopiedCoords(true)
                    setTimeout(() => setCopiedCoords(false), 1800)
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10"
                >
                  {copiedCoords ? <Check size={13} className="text-lime" /> : <Copy size={13} />} {copiedCoords ? 'Copied' : 'Copy GPS'}
                </button>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${position.coords.latitude}&mlon=${position.coords.longitude}#map=16/${position.coords.latitude}/${position.coords.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-cyan/40 bg-cyan/10 px-2.5 py-1 text-xs font-medium text-cyan hover:bg-cyan/20"
                >
                  <ExternalLink size={13} /> Open Map
                </a>
              </div>
            )}
          </div>

          {position && (
            <div className="space-y-3 border-t border-white/10 pt-3">
              {/* Quick Venue & Radius Presets */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-400">Quick venue:</span>
                {['Home', 'Office', 'College', 'Safe Zone', 'Hostel'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setZoneName(preset)}
                    className={`rounded-full px-2.5 py-0.5 font-medium transition ${zoneName === preset ? 'bg-cyan text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/15'}`}
                  >
                    {preset}
                  </button>
                ))}
                <span className="ml-2 text-slate-400">Radius:</span>
                {[100, 200, 500, 1000, 2000].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setZoneRadius(r)}
                    className={`rounded-full px-2 py-0.5 font-medium transition ${zoneRadius === r ? 'bg-lime text-ink' : 'bg-white/5 text-slate-300 hover:bg-white/15'}`}
                  >
                    {r >= 1000 ? `${r / 1000}km` : `${r}m`}
                  </button>
                ))}
              </div>

              {/* Dark Readable Controls */}
              <div className="grid gap-2 sm:grid-cols-12">
                <select
                  aria-label="Assign active person"
                  value={(grants.data || []).some((g) => g.active && g.name === zoneName) ? zoneName : ''}
                  onChange={(event) => { if (event.target.value) setZoneName(event.target.value) }}
                  className="sm:col-span-4 rounded-md border border-cyan/30 bg-[#140904] px-3 py-2 text-xs text-white focus:border-cyan focus:outline-none [color-scheme:dark]"
                >
                  <option value="" className="bg-[#140904] text-slate-300">Assign active person (optional)...</option>
                  {(grants.data || []).filter((g) => g.active).map((g) => (
                    <option key={g.id} value={g.name} className="bg-[#140904] text-white">{g.name}</option>
                  ))}
                </select>
                <input
                  className="sm:col-span-4 text-xs"
                  value={zoneName}
                  onChange={event => setZoneName(event.target.value)}
                  placeholder="Venue or person name (e.g. Home)"
                />
                <input
                  className="sm:col-span-2 text-xs"
                  type="number"
                  min="50"
                  max="10000"
                  value={zoneRadius}
                  onChange={event => setZoneRadius(Number(event.target.value))}
                  title="Radius in meters (50 - 10000)"
                />
                <button
                  type="button"
                  disabled={!zoneName.trim() || saveZone.isPending}
                  onClick={() => saveZone.mutate()}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-md bg-cyan px-3 py-2 text-xs font-semibold text-ink hover:opacity-90 disabled:opacity-50"
                >
                  <LocateFixed size={15} /> {saveZone.isPending ? 'Saving...' : 'Save'}
                </button>
              </div>
              {zoneNotice && <p className="text-xs font-medium text-lime">{zoneNotice}</p>}
            </div>
          )}
        </div>}
        <div className="mt-5 border-t border-white/10 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Saved location boundaries &amp; venues ({geofences.data?.length ?? 0})</h3>
            <Link to="/app/guard" className="text-xs font-semibold text-cyan hover:underline">+ Add / Manage Person</Link>
          </div>
          {geofences.data?.length ? (
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {geofences.data.map((z) => {
                const dist = position ? haversineMeters(position.coords.latitude, position.coords.longitude, Number(z.latitude), Number(z.longitude)) : null
                const inside = dist !== null ? dist <= z.radius_meters : null
                const isEditing = editingZone?.id === z.id
                return (
                  <div key={z.id} className="rounded-xl border border-white/10 bg-white/[.04] p-3.5 text-xs space-y-2.5">
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-2">
                          <input
                            className="col-span-2 text-xs"
                            value={editingZone.name}
                            onChange={(e) => setEditingZone({ ...editingZone, name: e.target.value })}
                            placeholder="Boundary name"
                          />
                          <input
                            className="text-xs"
                            type="number"
                            min={50}
                            max={10000}
                            value={editingZone.radius_meters}
                            onChange={(e) => setEditingZone({ ...editingZone, radius_meters: Number(e.target.value) })}
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!editingZone.name.trim() || updateZone.isPending}
                            onClick={() => updateZone.mutate(editingZone)}
                            className="inline-flex items-center gap-1 rounded bg-lime px-2.5 py-1 text-[11px] font-semibold text-ink"
                          >
                            <Save size={12} /> Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingZone(null)}
                            className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-[11px] text-slate-300"
                          >
                            <X size={12} /> Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-semibold text-white">{z.name}</p>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${z.enabled ? 'bg-lime/15 text-lime' : 'bg-white/10 text-slate-400'}`}>
                                {z.enabled ? 'ACTIVE' : 'PAUSED'}
                              </span>
                              {inside !== null && z.enabled && (
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${inside ? 'bg-cyan/15 text-cyan' : 'bg-coral/20 text-coral'}`}>
                                  {inside ? `Inside (${dist}m)` : `Outside (${dist}m)`}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-slate-400">
                              {Number(z.latitude).toFixed(4)}, {Number(z.longitude).toFixed(4)} · Radius {z.radius_meters}m
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
                          <button
                            type="button"
                            onClick={() => setEditingZone({ id: z.id, name: z.name, radius_meters: z.radius_meters, latitude: Number(z.latitude), longitude: Number(z.longitude), enabled: z.enabled })}
                            className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={updateZone.isPending}
                            onClick={() => updateZone.mutate({ id: z.id, name: z.name, radius_meters: z.radius_meters, latitude: Number(z.latitude), longitude: Number(z.longitude), enabled: !z.enabled })}
                            className="inline-flex items-center gap-1 rounded border border-lime/35 bg-lime/10 px-2 py-1 text-[11px] text-lime hover:bg-lime/20"
                          >
                            {z.enabled ? <Pause size={11} /> : <Play size={11} />} {z.enabled ? 'Pause' : 'Resume'}
                          </button>
                          <a
                            href={`https://www.openstreetmap.org/?mlat=${z.latitude}&mlon=${z.longitude}#map=16/${z.latitude}/${z.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-cyan/35 bg-cyan/10 px-2 py-1 text-[11px] text-cyan hover:bg-cyan/20"
                          >
                            <ExternalLink size={11} /> Map
                          </a>
                          <button
                            type="button"
                            disabled={deleteZone.isPending}
                            onClick={() => deleteZone.mutate(z.id)}
                            className="ml-auto inline-flex items-center gap-1 rounded border border-coral/40 bg-coral/10 px-2 py-1 text-[11px] text-coral hover:bg-coral/20 disabled:opacity-50"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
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
