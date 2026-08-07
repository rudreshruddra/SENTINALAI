import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Camera, Plus, Save, Shield, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

type Profile = { full_name:string; email:string; phone:string; location_label:string; avatar_path:string; emergency_mode:boolean }
type Preferences = { push_enabled:boolean; email_enabled:boolean; sms_enabled:boolean; weekly_summary:boolean }
type Device = { id:number; name:string; platform:string; status:string }
const apiOrigin = (import.meta.env.VITE_API_URL ?? 'http://localhost:8001/api/v1').replace('/api/v1', '')

export function Settings() {
  const client = useQueryClient()
  const me = useQuery({ queryKey:['me'], queryFn:async () => (await api.get<Profile>('/me')).data })
  const preferences = useQuery({ queryKey:['prefs'], queryFn:async () => (await api.get<Preferences>('/preferences/notifications')).data })
  const devices = useQuery({ queryKey:['devices'], queryFn:async () => (await api.get<Device[]>('/devices')).data })
  const [profile, setProfile] = useState<Profile | null>(null)
  const [device, setDevice] = useState({name:'',platform:'Android'})
  useEffect(() => { if (me.data) setProfile(me.data) }, [me.data])
  const profileSave = useMutation({ mutationFn:() => api.put('/me', profile), onSuccess:() => client.invalidateQueries({queryKey:['me']}) })
  const preferenceSave = useMutation({ mutationFn:(next:Preferences) => api.put('/preferences/notifications', next), onSuccess:() => client.invalidateQueries({queryKey:['prefs']}) })
  const deviceAdd = useMutation({ mutationFn:() => api.post('/devices', device), onSuccess:() => { client.invalidateQueries({queryKey:['devices']}); setDevice({name:'',platform:'Android'}) } })
  const deviceRemove = useMutation({ mutationFn:(id:number) => api.delete(`/devices/${id}`), onSuccess:() => client.invalidateQueries({queryKey:['devices']}) })
  const avatarUpload = useMutation({ mutationFn:(file:File) => { const form = new FormData(); form.append('file', file); return api.post('/me/avatar', form) }, onSuccess:() => client.invalidateQueries({queryKey:['me']}) })
  if (!profile || !preferences.data) return <p className="text-slate-400">Loading your preferences...</p>
  const toggle = (key:keyof Preferences) => preferenceSave.mutate({...preferences.data, [key]:!preferences.data[key]})
  return <div className="mx-auto max-w-5xl"><p className="text-sm font-semibold text-cyan">PERSONAL PROTECTION</p><h1 className="mt-1 text-3xl font-semibold">Settings</h1><div className="mt-7 grid gap-5 lg:grid-cols-2"><section className="glass rounded-lg p-5"><h2 className="font-semibold">Profile and recovery</h2><div className="mt-5 flex items-center gap-4"><AvatarCapture avatar={profile.avatar_path} onCapture={file => avatarUpload.mutate(file)}/><p className="max-w-sm text-xs leading-5 text-slate-400">Camera access starts only when you press Open camera. Your chosen photo is used only as a workspace avatar.</p></div><div className="mt-6 grid gap-3"><input value={profile.full_name} onChange={e => setProfile({...profile,full_name:e.target.value})} placeholder="Name"/><input value={profile.phone} onChange={e => setProfile({...profile,phone:e.target.value})} placeholder="Phone number"/><input value={profile.location_label} onChange={e => setProfile({...profile,location_label:e.target.value})} placeholder="Home or recovery location label"/></div><label className="mt-4 flex items-center justify-between rounded-md bg-white/[.04] p-3 text-sm"><span>Emergency mode<small className="block text-slate-400">Prioritize contact and threat notices</small></span><input className="h-4 w-4" type="checkbox" checked={profile.emergency_mode} onChange={e => setProfile({...profile,emergency_mode:e.target.checked})}/></label><button onClick={() => profileSave.mutate()} className="mt-4 flex items-center gap-2 rounded-md bg-cyan px-4 py-2 text-sm font-semibold text-ink"><Save size={16}/> Save profile</button></section><section className="glass rounded-lg p-5"><h2 className="font-semibold">Notification choices</h2><div className="mt-4 space-y-2">{([['push_enabled','Browser alerts'],['email_enabled','Email alerts'],['sms_enabled','SMS escalation'],['weekly_summary','Weekly security summary']] as [keyof Preferences,string][]).map(([key,label]) => <label key={key} className="flex items-center justify-between rounded-md bg-white/[.04] p-3 text-sm"><span>{label}</span><input className="h-4 w-4" type="checkbox" checked={preferences.data[key]} onChange={() => toggle(key)}/></label>)}</div></section></div><section className="glass mt-5 rounded-lg p-5"><div className="flex items-center justify-between"><div><h2 className="font-semibold">Your devices</h2><p className="text-sm text-slate-400">Add or remove devices in your security workspace.</p></div><Shield className="text-lime"/></div><div className="mt-4 flex flex-wrap gap-2"><input className="max-w-xs" placeholder="Device name" value={device.name} onChange={e => setDevice({...device,name:e.target.value})}/><select value={device.platform} onChange={e => setDevice({...device,platform:e.target.value})} className="rounded-md border border-white/15 bg-ink px-3 text-sm"><option>Android</option><option>iOS</option><option>Windows</option><option>macOS</option><option>Linux</option></select><button disabled={!device.name} onClick={() => deviceAdd.mutate()} className="flex items-center gap-1 rounded-md bg-lime px-3 py-2 text-sm font-semibold text-ink"><Plus size={16}/> Add device</button></div><div className="mt-4 grid gap-2 md:grid-cols-2">{devices.data?.map(item => <div key={item.id} className="flex items-center justify-between rounded-md bg-white/[.04] p-3"><div><p className="font-medium">{item.name}</p><p className="text-xs text-slate-400">{item.platform} · {item.status}</p></div><button aria-label={`Remove ${item.name}`} onClick={() => deviceRemove.mutate(item.id)} className="p-2 text-coral"><Trash2 size={17}/></button></div>)}</div></section></div>
}

function AvatarCapture({avatar,onCapture}:{avatar:string;onCapture:(file:File)=>void}) {
  const [open,setOpen] = useState(false)
  const [ready,setReady] = useState(false)
  const [error,setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)

  const stopCamera = () => {
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    setReady(false)
  }

  const close = () => {
    stopCamera()
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    let cancelled = false

    async function startCamera() {
      setError('')
      setReady(false)
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera access is not supported in this browser or WebView.')
        return
      }

      try {
        const nextStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (cancelled) {
          nextStream.getTracks().forEach(track => track.stop())
          return
        }
        stream.current = nextStream
        if (video.current) {
          video.current.srcObject = nextStream
          await video.current.play()
        }
      } catch {
        if (!cancelled) setError('Camera permission was not granted, or no camera is available. Allow camera access in app/browser settings and try again.')
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      stopCamera()
    }
  }, [open])

  const capture = () => {
    if (!video.current || !ready || video.current.videoWidth === 0 || video.current.videoHeight === 0) {
      setError('Camera is still starting. Wait until the preview appears, then capture again.')
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = video.current.videoWidth
    canvas.height = video.current.videoHeight
    canvas.getContext('2d')?.drawImage(video.current,0,0)
    canvas.toBlob(blob => {
      if (blob) onCapture(new File([blob],'profile-photo.jpg',{type:'image/jpeg'}))
      close()
    },'image/jpeg',.9)
  }

  return <div>{avatar ? <img src={`${apiOrigin}${avatar}`} className="h-16 w-16 rounded-full object-cover" alt="Profile"/> : <div className="grid h-16 w-16 place-items-center rounded-full bg-coral font-bold text-ink">ME</div>}<button onClick={open ? close : () => setOpen(true)} className="mt-2 flex items-center gap-1 text-xs text-cyan">{open ? <><X size={14}/> Close</> : <><Camera size={14}/> Open camera</>}</button>{open && <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-5"><div className="glass w-full max-w-md rounded-lg p-5"><video ref={video} autoPlay muted playsInline onLoadedMetadata={() => setReady(true)} className="aspect-video w-full rounded-md bg-black object-cover"/>{!ready && !error && <p className="mt-3 text-sm text-slate-400">Starting camera...</p>}{error && <div className="mt-3 flex items-start gap-2 rounded-md border border-coral/35 bg-coral/10 p-3 text-sm text-coral"><AlertCircle size={17} className="mt-0.5 shrink-0"/><p>{error}</p></div>}<div className="mt-4 flex justify-end gap-2"><button onClick={close} className="rounded-md border border-white/15 px-3 py-2 text-sm">Cancel</button><button onClick={capture} disabled={!ready} className="rounded-md bg-cyan px-3 py-2 text-sm font-semibold text-ink disabled:opacity-60">Capture photo</button></div></div></div>}</div>
}
