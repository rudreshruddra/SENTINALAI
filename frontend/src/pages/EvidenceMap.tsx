import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderInput,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  Trash2,
  UserCheck,
  UserX,
  Video,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EMPTY_ISSUE_FILTER, IssueSearchBar, matchesIssueFilter, type IssueFilterState } from '../components/IssueSearchBar'
import { SecureImage } from '../components/SecureImage'
import { api, apiError } from '../lib/api'
import { formatLocalDateTime } from '../lib/time'

type Incident = {
  id: number
  kind: string
  attempts: number
  has_evidence: boolean
  content_type: string
  device_label: string
  latitude: string
  longitude: string
  alarm_triggered: boolean
  reviewed: boolean
  created_at: string
}

type PersonMapStatus = {
  id: number
  name: string
  relationship: string
  face_path: string
  access_status: 'ACTIVE' | 'REVOKED' | 'EXPIRED'
  map_status: 'MAP_ACTIVE' | 'AWAITING_ANCHOR' | 'MAP_REVOKED' | 'MAP_EXPIRED'
  allowed_radius_meters: number
  anchor_lat: string
  anchor_lon: string
  expires_at: string | null
  last_used_at: string | null
  created_at: string
  last_action: string
  session_active: boolean
}

type MapStatusResponse = {
  anchor: {
    configured: boolean
    label: string
    latitude: string
    longitude: string
    accuracy_meters: number
    radius_meters: number
    lock_on_move: boolean
    updated_at: string | null
  }
  live_location: {
    latitude: string
    longitude: string
    accuracy_meters: number
    outside_zones: string[]
    updated_at: string | null
  }
  geofences: { id: number; name: string; latitude: string; longitude: string; radius_meters: number; enabled: boolean }[]
  people: PersonMapStatus[]
  incident_pins: Incident[]
}

function EvidenceMedia({ incident }: { incident: Incident }) {
  const [blobUrl, setBlobUrl] = useState('')
  const [loading, setLoading] = useState(incident.has_evidence)

  useEffect(() => {
    if (!incident.has_evidence) return
    let active = true
    let created = ''
    api
      .get<Blob>(`/guard/incidents/${incident.id}/evidence`, { responseType: 'blob' })
      .then(({ data }) => {
        if (!active) return
        created = URL.createObjectURL(data)
        setBlobUrl(created)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      if (created) URL.revokeObjectURL(created)
    }
  }, [incident.id, incident.has_evidence])

  if (!incident.has_evidence) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-white/10 bg-black/40 px-4 text-center text-xs text-slate-400">
        {incident.kind === 'location'
          ? 'GPS boundary breach logged with coordinates.'
          : 'Attempt metadata logged (no camera media attached).'}
      </div>
    )
  }

  if (loading) {
    return <div className="flex h-44 items-center justify-center rounded-xl bg-black/40 text-xs text-slate-400">Loading proof...</div>
  }

  if (!blobUrl) {
    return <div className="flex h-44 items-center justify-center rounded-xl bg-black/40 text-xs text-coral">Unable to load media proof.</div>
  }

  if (incident.content_type.startsWith('video/')) {
    return <video src={blobUrl} controls playsInline className="h-44 w-full rounded-xl bg-black object-cover" />
  }

  return <img src={blobUrl} alt={`Intruder proof #${incident.id}`} className="h-44 w-full rounded-xl bg-black object-cover" />
}

async function readBrowserGps(): Promise<{ lat: string; lon: string; acc: number }> {
  if (!('geolocation' in navigator)) return { lat: '', lon: '', acc: 0 }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ lat: '', lon: '', acc: 0 }), 5000)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer)
        resolve({
          lat: String(pos.coords.latitude),
          lon: String(pos.coords.longitude),
          acc: Math.round(pos.coords.accuracy || 0),
        })
      },
      () => {
        clearTimeout(timer)
        resolve({ lat: '', lon: '', acc: 0 })
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 4500 },
    )
  })
}

export function EvidenceMap() {
  const client = useQueryClient()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [capturing, setCapturing] = useState<'photo' | 'video' | null>(null)
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user')
  const [savingAnchor, setSavingAnchor] = useState(false)
  const [anchorLabelInput, setAnchorLabelInput] = useState('')
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lon: number; label: string } | null>(null)
  const [evidenceFilter, setEvidenceFilter] = useState<IssueFilterState>(EMPTY_ISSUE_FILTER)
  const [movingId, setMovingId] = useState<number | null>(null)
  const [moveFolderId, setMoveFolderId] = useState('')
  const [moveFolderNew, setMoveFolderNew] = useState('')

  const incidents = useQuery({
    queryKey: ['guard-incidents'],
    queryFn: async () => (await api.get<Incident[]>('/guard/incidents')).data,
  })

  const folders = useQuery({
    queryKey: ['unknown-users'],
    queryFn: async () => (await api.get<{ id: number; label: string }[]>('/guard/unknown-users')).data,
  })

  const mapStatus = useQuery({
    queryKey: ['guard-map-status'],
    queryFn: async () => (await api.get<MapStatusResponse>('/guard/map-status')).data,
  })

  const refreshAll = () => {
    void client.invalidateQueries({ queryKey: ['guard-incidents'] })
    void client.invalidateQueries({ queryKey: ['guard-map-status'] })
    void client.invalidateQueries({ queryKey: ['unknown-users'] })
    void client.invalidateQueries({ queryKey: ['guard-grants'] })
    void client.invalidateQueries({ queryKey: ['guard-logs'] })
    void client.invalidateQueries({ queryKey: ['guard'] })
    void client.invalidateQueries({ queryKey: ['geofences'] })
    void client.invalidateQueries({ queryKey: ['live-context'] })
  }

  const moveProofToFolder = async (incidentId: number) => {
    setError('')
    try {
      const res = await api.post<{ target_label?: string }>(`/guard/incidents/${incidentId}/move`, {
        target_folder_id: moveFolderId ? Number(moveFolderId) : null,
        new_folder_label: moveFolderNew.trim(),
      })
      setMovingId(null)
      setMoveFolderId('')
      setMoveFolderNew('')
      setNotice(`Moved proof into folder "${res.data?.target_label || 'Selected Folder'}".`)
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not move proof into folder.'))
    }
  }

  const captureLiveEvidence = async (kind: 'photo' | 'video') => {
    setError('')
    setNotice('')
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera is not available in this browser.')
      return
    }
    setCapturing(kind)
    let stream: MediaStream | null = null
    let mountedVideo: HTMLVideoElement | null = null
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: cameraFacing }, width: { ideal: 960 }, height: { ideal: 960 } },
          audio: false,
        })
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      }
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      video.playsInline = true
      video.setAttribute('playsinline', 'true')
      // Mount off-screen in DOM so Android WebView hardware decoder paints live frames
      video.style.cssText = 'position:fixed;bottom:0;right:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;'
      document.body.appendChild(video)
      mountedVideo = video
      await video.play()
      // Wait for real decoded dimensions & camera auto-exposure settle
      for (let w = 0; w < 30; w++) {
        if (video.readyState >= 2 && video.videoWidth > 0) break
        await new Promise((r) => setTimeout(r, 100))
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

      const loc = await readBrowserGps()
      let blob: Blob | null = null
      let filename = kind === 'photo' ? 'evidence-photo.jpg' : 'evidence-video.webm'

      if (kind === 'photo') {
        await new Promise((r) => setTimeout(r, 400))
        const vw = video.videoWidth || 640
        const vh = video.videoHeight || 480
        const scale = Math.min(1, 960 / Math.max(vw, vh))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(vw * scale))
        canvas.height = Math.max(1, Math.round(vh * scale))
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88))
        if (!blob || blob.size === 0) {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88)
          const b64 = dataUrl.split(',')[1] || ''
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          blob = new Blob([bytes], { type: 'image/jpeg' })
        }
      } else if (typeof MediaRecorder !== 'undefined') {
        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
          ? 'video/webm;codecs=vp8'
          : MediaRecorder.isTypeSupported('video/webm')
            ? 'video/webm'
            : MediaRecorder.isTypeSupported('video/mp4')
              ? 'video/mp4'
              : ''
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
        const chunks: BlobPart[] = []
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data)
        }
        const done = new Promise<Blob>((resolve) => {
          recorder.onstop = () => resolve(new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] }))
        })
        recorder.start()
        await new Promise((r) => setTimeout(r, 5000))
        if (recorder.state !== 'inactive') recorder.stop()
        blob = await done
        if (blob.type.includes('mp4')) filename = 'evidence-video.mp4'
      }

      if (!blob || blob.size === 0) throw new Error('Could not capture media frame.')
      const form = new FormData()
      form.append('file', new File([blob], filename, { type: blob.type || (kind === 'photo' ? 'image/jpeg' : 'video/webm') }))
      form.append('kind', kind)
      form.append('attempts', '1')
      form.append('device_label', `${navigator.platform || 'Device'} (Manual Evidence Capture)`)
      form.append('latitude', loc.lat)
      form.append('longitude', loc.lon)
      form.append('alarm', 'false')
      await api.post('/guard/incidents', form)
      setNotice(kind === 'photo' ? 'Live photo proof captured and saved to vault.' : '5-second video proof recorded and saved to vault.')
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not capture live camera evidence. Allow camera permission and try again.'))
    } finally {
      if (mountedVideo && mountedVideo.parentNode) mountedVideo.parentNode.removeChild(mountedVideo)
      stream?.getTracks().forEach((t) => t.stop())
      setCapturing(null)
    }
  }

  const saveSafeAnchor = async () => {
    setError('')
    setNotice('')
    setSavingAnchor(true)
    try {
      const loc = await readBrowserGps()
      if (!loc.lat || !loc.lon) {
        setError('Could not read GPS coordinates. Allow location permission in your browser.')
        return
      }
      await api.post('/guard/anchor', {
        latitude: Number(loc.lat),
        longitude: Number(loc.lon),
        accuracy_meters: loc.acc,
        label: anchorLabelInput.trim() || mapStatus.data?.anchor.label || 'Safe Anchor',
      })
      setNotice(`Safe anchor updated to ${Number(loc.lat).toFixed(5)}, ${Number(loc.lon).toFixed(5)}.`)
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not update safe anchor.'))
    } finally {
      setSavingAnchor(false)
    }
  }

  const deleteSavedAnchor = async () => {
    setError('')
    setNotice('')
    try {
      await api.delete('/guard/anchor')
      setAnchorLabelInput('')
      setSelectedCoords(null)
      setNotice('Saved Safe Anchor and its mapped boundary have been deleted.')
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not delete safe anchor.'))
    }
  }

  const deleteGeofence = async (zoneId: number, name: string) => {
    setError('')
    setNotice('')
    try {
      await api.delete(`/geofences/${zoneId}`)
      setNotice(`Deleted saved location boundary "${name}".`)
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not delete boundary.'))
    }
  }

  const revokePerson = async (person: PersonMapStatus) => {
    setError('')
    setNotice('')
    try {
      await api.delete(`/guard/grants/${person.id}`)
      setNotice(`${person.name}'s device access and map status have both been REVOKED.`)
      refreshAll()
    } catch (err) {
      setError(apiError(err, 'Could not revoke access.'))
    }
  }

  const markReviewed = async (id: number) => {
    client.setQueryData<Incident[]>(['guard-incidents'], (old) =>
      (old || []).map((item) => (item.id === id ? { ...item, reviewed: true } : item)),
    )
    await api.post(`/guard/incidents/${id}/review`).catch(() => {})
    void client.invalidateQueries({ queryKey: ['guard-incidents'] })
  }

  const deleteIncident = async (id: number) => {
    client.setQueryData<Incident[]>(['guard-incidents'], (old) => (old || []).filter((item) => item.id !== id))
    await api.delete(`/guard/incidents/${id}`).catch(() => {})
    void client.invalidateQueries({ queryKey: ['guard-incidents'] })
  }

  const downloadProof = async (incident: Incident) => {
    try {
      const { data } = await api.get<Blob>(`/guard/incidents/${incident.id}/evidence`, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      const ext = incident.content_type.includes('mp4')
        ? 'mp4'
        : incident.content_type.includes('webm')
          ? 'webm'
          : incident.content_type.includes('png')
            ? 'png'
            : 'jpg'
      a.href = url
      a.download = `zolguard-evidence-${incident.id}.${ext}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setError('Could not download evidence file.')
    }
  }

  const anchor = mapStatus.data?.anchor
  const live = mapStatus.data?.live_location
  const people = mapStatus.data?.people || []
  const activePeople = people.filter((p) => p.access_status === 'ACTIVE').length
  const revokedPeople = people.filter((p) => p.access_status === 'REVOKED').length

  const mapLat =
    selectedCoords?.lat ??
    (anchor?.latitude ? Number(anchor.latitude) : live?.latitude ? Number(live.latitude) : null)
  const mapLon =
    selectedCoords?.lon ??
    (anchor?.longitude ? Number(anchor.longitude) : live?.longitude ? Number(live.longitude) : null)

  const osmEmbedUrl =
    mapLat !== null && mapLon !== null
      ? `https://www.openstreetmap.org/export/embed.html?bbox=${(mapLon - 0.008).toFixed(6)}%2C${(mapLat - 0.006).toFixed(6)}%2C${(mapLon + 0.008).toFixed(6)}%2C${(mapLat + 0.006).toFixed(6)}&layer=mapnik&marker=${mapLat.toFixed(6)}%2C${mapLon.toFixed(6)}`
      : ''

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan">Evidence & Live Mapping</p>
          <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">Intruder Proof & Authorised Map Status</h1>
          <p className="mt-1 text-sm text-slate-400">
            Inspect captured intruder photos/videos and track live map status for every saved person. Revoking a person immediately revokes their map status too.
          </p>
        </div>
        <button
          type="button"
          onClick={refreshAll}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/10"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {notice && (
        <div className="rounded-xl border border-lime/30 bg-lime/10 px-4 py-3 text-sm text-lime">{notice}</div>
      )}
      {error && (
        <div className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-sm text-coral">{error}</div>
      )}

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="glass rounded-2xl p-4">
          <p className="text-xs uppercase tracking-wider text-slate-400">Captured Proofs</p>
          <p className="mt-1 text-2xl font-bold text-white">{incidents.data?.length ?? 0}</p>
          <p className="mt-1 text-xs text-slate-400">Photos, videos & boundary breaches</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs uppercase tracking-wider text-slate-400">Map Active People</p>
          <p className="mt-1 text-2xl font-bold text-lime">{activePeople}</p>
          <p className="mt-1 text-xs text-slate-400">Allowed inside {anchor?.radius_meters ?? 200}m zone</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs uppercase tracking-wider text-slate-400">Map Revoked People</p>
          <p className="mt-1 text-2xl font-bold text-coral">{revokedPeople}</p>
          <p className="mt-1 text-xs text-slate-400">Device & map access terminated</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs uppercase tracking-wider text-slate-400">Safe Anchor</p>
          <p className="mt-1 text-lg font-bold text-cyan">{anchor?.configured ? anchor.label : 'Not Set'}</p>
          <p className="mt-1 text-xs text-slate-400">
            {anchor?.configured ? `${Number(anchor.latitude).toFixed(4)}, ${Number(anchor.longitude).toFixed(4)}` : 'Set GPS anchor below'}
          </p>
        </div>
      </div>

      {/* SECTION 1: LIVE MAP & PERSON MAP STATUS */}
      <section className="glass rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MapPin className="h-5 w-5 text-cyan" />
            <div>
              <h2 className="text-lg font-semibold text-white">Live Location Map & Authorised People Status</h2>
              <p className="text-xs text-slate-400">
                When a saved person is revoked, both their PIN access and their Map Status switch to REVOKED immediately.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Assign active person to anchor"
              value={people.some((p) => p.access_status === 'ACTIVE' && p.name === anchorLabelInput) ? anchorLabelInput : ''}
              onChange={(e) => {
                if (e.target.value) setAnchorLabelInput(e.target.value)
              }}
              className="max-w-[170px] py-2 text-xs"
            >
              <option value="">Assign active person...</option>
              {people
                .filter((p) => p.access_status === 'ACTIVE')
                .map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name}
                  </option>
                ))}
            </select>
            <input
              placeholder="Location / person label"
              value={anchorLabelInput}
              onChange={(e) => setAnchorLabelInput(e.target.value)}
              className="max-w-[170px] py-2 text-xs"
            />
            <button
              type="button"
              disabled={savingAnchor}
              onClick={saveSafeAnchor}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan px-4 py-2 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50"
            >
              <Navigation className="h-4 w-4" />
              {savingAnchor ? 'Reading GPS...' : 'Set Current GPS as Safe Anchor'}
            </button>
            {anchor?.configured && (
              <button
                type="button"
                onClick={deleteSavedAnchor}
                className="inline-flex items-center gap-1.5 rounded-xl border border-coral/40 bg-coral/10 px-3.5 py-2 text-xs font-semibold text-coral hover:bg-coral/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Anchor
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-3">
            {osmEmbedUrl ? (
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/50">
                <iframe
                  title="ZolGuard Live Security Map"
                  src={osmEmbedUrl}
                  className="h-80 w-full border-0"
                  loading="lazy"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-panel/90 px-4 py-2.5 text-xs text-slate-300">
                  <span>
                    Showing: <strong className="text-white">{selectedCoords?.label || (anchor?.configured ? `${anchor.label} (${anchor.radius_meters}m radius)` : 'Live GPS')}</strong>
                  </span>
                  <div className="flex items-center gap-3">
                    {selectedCoords && (
                      <button type="button" onClick={() => setSelectedCoords(null)} className="text-cyan hover:underline">
                        Reset to Anchor
                      </button>
                    )}
                    <a
                      href={`https://www.google.com/maps?q=${mapLat},${mapLon}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-lime hover:underline"
                    >
                      Open Google Maps <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-black/30 p-6 text-center">
                <MapPin className="h-9 w-9 text-cyan/70" />
                <p className="mt-3 text-sm font-medium text-white">No GPS anchor saved yet</p>
                <p className="mt-1 max-w-sm text-xs text-slate-400">
                  Click “Set Current GPS as Safe Anchor” above to lock your live coordinates and activate map boundary enforcement for authorised people.
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">Saved People Map Status ({people.length})</h3>
              <Link to="/app/guard" className="text-xs font-semibold text-cyan hover:underline">
                + Add / Manage Person
              </Link>
            </div>

            {people.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-black/25 p-5 text-sm text-slate-400">
                No saved people yet. Grant access in the Guard tab to track their map status here.
              </div>
            ) : (
              <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
                {people.map((person) => {
                  const isRevoked = person.access_status === 'REVOKED'
                  const isExpired = person.access_status === 'EXPIRED'
                  const isActive = person.access_status === 'ACTIVE'
                  return (
                    <div
                      key={person.id}
                      className={`rounded-xl border p-3.5 ${
                        isRevoked
                          ? 'border-coral/30 bg-coral/5 opacity-85'
                          : isActive
                            ? 'border-lime/25 bg-black/35'
                            : 'border-white/10 bg-black/25'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {person.face_path ? (
                            <SecureImage
                              src={person.face_path}
                              alt={person.name}
                              className={`h-11 w-11 rounded-full border object-cover ${isRevoked ? 'border-coral/40 grayscale' : 'border-cyan/50'}`}
                            />
                          ) : (
                            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300">
                              {isRevoked ? <UserX className="h-5 w-5 text-coral" /> : <UserCheck className="h-5 w-5 text-lime" />}
                            </div>
                          )}
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-white">{person.name}</span>
                              {person.relationship && <span className="text-xs text-slate-400">· {person.relationship}</span>}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  isActive
                                    ? 'bg-lime/20 text-lime'
                                    : isRevoked
                                      ? 'bg-coral/20 text-coral'
                                      : 'bg-slate-600/30 text-slate-300'
                                }`}
                              >
                                ACCESS: {person.access_status}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  person.map_status === 'MAP_ACTIVE'
                                    ? 'bg-cyan/20 text-cyan'
                                    : person.map_status === 'MAP_REVOKED'
                                      ? 'bg-coral/25 text-coral'
                                      : 'bg-white/10 text-slate-300'
                                }`}
                              >
                                {person.map_status === 'MAP_ACTIVE'
                                  ? `MAP ACTIVE · ${person.allowed_radius_meters}m`
                                  : person.map_status === 'MAP_REVOKED'
                                    ? 'MAP REVOKED · 0m'
                                    : person.map_status === 'MAP_EXPIRED'
                                      ? 'MAP EXPIRED'
                                      : 'MAP: SET ANCHOR'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {isActive && (
                          <button
                            type="button"
                            onClick={() => revokePerson(person)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-coral/40 bg-coral/10 px-2.5 py-1.5 text-xs font-semibold text-coral hover:bg-coral/20"
                          >
                            <ShieldOff className="h-3.5 w-3.5" /> Revoke
                          </button>
                        )}
                      </div>

                      <div className="mt-2.5 text-[11px] text-slate-400">
                        {isRevoked ? (
                          <span className="text-coral">Map tracking & boundary access revoked. This person can no longer unlock or use mapped zones.</span>
                        ) : isExpired ? (
                          <span>Access grant expired; map tracking is inactive.</span>
                        ) : (
                          <span>
                            {person.last_action ? `Last activity: ${person.last_action}` : 'No unlock activity yet.'}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {(mapStatus.data?.geofences?.length ?? 0) > 0 && (
              <div className="space-y-2 border-t border-white/10 pt-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Saved Location Boundaries ({mapStatus.data?.geofences.length})
                </h4>
                <div className="space-y-2">
                  {(mapStatus.data?.geofences || []).map((z) => (
                    <div key={z.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs">
                      <div>
                        <p className="font-medium text-white">{z.name}</p>
                        <p className="text-[11px] text-slate-400">
                          {Number(z.latitude).toFixed(4)}, {Number(z.longitude).toFixed(4)} · {z.radius_meters}m
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteGeofence(z.id, z.name)}
                        className="inline-flex items-center gap-1 rounded border border-coral/35 bg-coral/10 px-2 py-1 text-[11px] font-semibold text-coral hover:bg-coral/20"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 2: CAPTURED INTRUDER EVIDENCE VAULT */}
      <section className="glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-coral" />
            <div>
              <h2 className="text-lg font-semibold text-white">Captured Intruder Evidence</h2>
              <p className="text-xs text-slate-400">
                Real photo/video proof from wrong PIN attempts, face mismatches, boundary breaches, or manual live capture.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void client.invalidateQueries({ queryKey: ['guard-incidents'] })
                void client.invalidateQueries({ queryKey: ['guard-map-status'] })
                void client.invalidateQueries({ queryKey: ['unknown-users'] })
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan/40 bg-cyan/10 px-3 py-2 text-xs font-semibold text-cyan hover:bg-cyan/20"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              disabled={capturing !== null}
              onClick={() => setCameraFacing((f) => (f === 'user' ? 'environment' : 'user'))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-cyan" />
              Camera: {cameraFacing === 'user' ? 'Front' : 'Back'}
            </button>
            <button
              type="button"
              disabled={capturing !== null}
              onClick={() => captureLiveEvidence('photo')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan/40 bg-cyan/15 px-3.5 py-2 text-xs font-semibold text-cyan hover:bg-cyan/25 disabled:opacity-50"
            >
              <Camera className="h-4 w-4" />
              {capturing === 'photo' ? 'Capturing Photo...' : 'Capture Live Photo Proof'}
            </button>
            <button
              type="button"
              disabled={capturing !== null}
              onClick={() => captureLiveEvidence('video')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-coral/40 bg-coral/15 px-3.5 py-2 text-xs font-semibold text-coral hover:bg-coral/25 disabled:opacity-50"
            >
              <Video className="h-4 w-4" />
              {capturing === 'video' ? 'Recording 5s Video...' : 'Record 5s Video Proof'}
            </button>
          </div>
        </div>

        <IssueSearchBar
          value={evidenceFilter}
          onChange={setEvidenceFilter}
          placeholder="Search proof type, device, person, date, or time..."
          totalCount={incidents.data?.length ?? 0}
          filteredCount={(incidents.data || []).filter((item) => matchesIssueFilter(item.created_at, [item.kind, item.device_label, item.attempts, item.alarm_triggered ? 'alarm' : ''], evidenceFilter)).length}
        />

        {(incidents.data || []).filter((item) => matchesIssueFilter(item.created_at, [item.kind, item.device_label, item.attempts, item.alarm_triggered ? 'alarm' : ''], evidenceFilter)).length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-black/25 p-8 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-slate-500" />
            <p className="mt-2 text-sm font-medium text-white">No intruder evidence matches your filter</p>
            <p className="mt-1 text-xs text-slate-400">
              Lock the device and enter a wrong PIN to trigger automatic photo/video capture, or click “Capture Live Photo Proof” above to test immediately.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(incidents.data || [])
              .filter((item) => matchesIssueFilter(item.created_at, [item.kind, item.device_label, item.attempts, item.alarm_triggered ? 'alarm' : ''], evidenceFilter))
              .map((item) => (
              <div key={item.id} className="rounded-2xl border border-white/10 bg-black/35 p-3.5 space-y-3">
                <EvidenceMedia incident={item} />

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-coral/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-coral">
                      {item.kind === 'video'
                        ? 'VIDEO PROOF'
                        : item.kind === 'photo'
                          ? 'PHOTO PROOF'
                          : item.kind === 'location'
                            ? 'MAP BREACH'
                            : 'ATTEMPT'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {item.alarm_triggered && (
                        <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-lime">ALARM</span>
                      )}
                      {item.reviewed && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Reviewed
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm font-medium text-white">
                    {(item.device_label || 'Mobile Capture').replace(/Linux aarch64/gi, 'Android Mobile')}
                  </p>
                  <p className="text-xs text-slate-400">
                    {formatLocalDateTime(item.created_at)}
                  </p>

                  {item.latitude && item.longitude && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCoords({
                          lat: Number(item.latitude),
                          lon: Number(item.longitude),
                          label: `Evidence #${item.id} (${item.kind})`,
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs text-cyan hover:underline"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      Plot on map ({Number(item.latitude).toFixed(4)}, {Number(item.longitude).toFixed(4)})
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2.5">
                  {!item.reviewed && (
                    <button
                      type="button"
                      onClick={() => markReviewed(item.id)}
                      className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
                    >
                      Mark Reviewed
                    </button>
                  )}
                  {item.has_evidence && (
                    <button
                      type="button"
                      onClick={() => downloadProof(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan/30 bg-cyan/10 px-2.5 py-1.5 text-xs font-medium text-cyan hover:bg-cyan/20"
                    >
                      <Download className="h-3.5 w-3.5" /> Save Proof
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMovingId(movingId === item.id ? null : item.id)
                      setMoveFolderId('')
                      setMoveFolderNew('')
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-lime/30 bg-lime/10 px-2.5 py-1.5 text-xs font-medium text-lime hover:bg-lime/20"
                  >
                    <FolderInput className="h-3.5 w-3.5" /> Move
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteIncident(item.id)}
                    className="ml-auto inline-flex items-center gap-1 rounded-lg border border-coral/30 bg-coral/10 px-2.5 py-1.5 text-xs font-medium text-coral hover:bg-coral/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </div>
                {movingId === item.id && (
                  <div className="space-y-2 rounded-lg border border-lime/30 bg-black/45 p-2.5 text-xs">
                    <select
                      value={moveFolderId}
                      onChange={(e) => setMoveFolderId(e.target.value)}
                      className="w-full rounded border border-white/15 bg-ink px-2 py-1.5 text-xs"
                    >
                      <option value="">Select existing folder...</option>
                      {(folders.data || []).map((f) => (
                        <option key={f.id} value={String(f.id)}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="Or create new folder name..."
                      value={moveFolderNew}
                      onChange={(e) => setMoveFolderNew(e.target.value)}
                      className="w-full text-xs"
                    />
                    <button
                      type="button"
                      disabled={!moveFolderId && !moveFolderNew.trim()}
                      onClick={() => void moveProofToFolder(item.id)}
                      className="w-full rounded bg-lime px-2.5 py-1.5 text-xs font-bold text-ink disabled:opacity-50"
                    >
                      Move Proof to Folder
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
