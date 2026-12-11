import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, Pencil, Plus, ShieldCheck, Trash2, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FaceCapture } from '../components/FaceCapture'
import { SecureImage } from '../components/SecureImage'
import { API_ORIGIN, api, apiError } from '../lib/api'
import { getLatestLiveMirror, sendLiveMirror, subscribeLiveMirror } from '../lib/liveMirror'

type Contact = { id: number; name: string; phone: string; relationship: string; face_path?: string }
const blank = { name: '', relationship: '' }

export function Contacts() {
  const client = useQueryClient()
  const [form, setForm] = useState(() => getLatestLiveMirror<typeof blank>('contacts_draft') ?? blank)
  const [editing, setEditing] = useState<number | null>(null)
  const [faceFile, setFaceFile] = useState<File | null>(null)
  const [facePreview, setFacePreview] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    return subscribeLiveMirror<typeof blank>('contacts_draft', (data) => {
      if (data && typeof data.name === 'string' && typeof data.relationship === 'string') {
        setForm(data)
      }
    })
  }, [])

  const updateFormDraft = (next: typeof blank) => {
    setForm(next)
    sendLiveMirror('contacts_draft', next)
  }

  const contacts = useQuery({
    queryKey: ['contacts'],
    queryFn: async () => (await api.get<Contact[]>('/contacts')).data,
  })

  const save = useMutation({
    mutationFn: async () => {
      const payload = { name: form.name.trim(), relationship: form.relationship.trim(), phone: '' }
      const { data } = editing
        ? await api.put<Contact>(`/contacts/${editing}`, payload)
        : await api.post<Contact>('/contacts', payload)
      if (faceFile) {
        const fd = new FormData()
        fd.append('file', faceFile)
        await api.post(`/contacts/${data.id}/face`, fd)
      }
      return data
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['contacts'] })
      updateFormDraft(blank)
      setEditing(null)
      setFaceFile(null)
      setFacePreview(null)
      setNotice({ ok: true, text: 'Safety circle member and live face saved.' })
    },
    onError: (err) => setNotice({ ok: false, text: apiError(err, 'Could not save safety circle member.') }),
  })

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/contacts/${id}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['contacts'] }),
  })

  const handleSave = () => {
    setNotice(null)
    if (!form.name.trim() || !form.relationship.trim()) {
      setNotice({ ok: false, text: 'Enter the person’s name and relationship.' })
      return
    }
    if (!editing && !faceFile) {
      setNotice({ ok: false, text: 'Capture a live face photo for the person requesting access.' })
      return
    }
    save.mutate()
  }

  return (
    <div className="mx-auto max-w-4xl">
      <p className="text-sm font-semibold text-cyan">YOUR SAFETY CIRCLE</p>
      <h1 className="mt-1 text-3xl font-semibold">Face-verified access circle</h1>
      <p className="mt-2 text-sm text-slate-400">
        Assign a live face photo to each person who wants access to your device — no mobile number required.
      </p>

      {notice && (
        <div
          className={`mt-5 flex items-center gap-2 rounded-lg border p-3.5 text-sm ${
            notice.ok ? 'border-lime/40 bg-lime/10 text-lime' : 'border-coral/40 bg-coral/10 text-coral'
          }`}
        >
          {notice.ok ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
          <span>{notice.text}</span>
        </div>
      )}

      <section className="glass mt-6 rounded-xl p-5">
        <h2 className="font-semibold">{editing ? 'Edit safety circle person' : 'Enroll a person with live face'}</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <input
            placeholder="Person's full name"
            value={form.name}
            onChange={(e) => updateFormDraft({ ...form, name: e.target.value })}
          />
          <input
            placeholder="Relationship (e.g. Brother, Teammate, Parent)"
            value={form.relationship}
            onChange={(e) => updateFormDraft({ ...form, relationship: e.target.value })}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-white/[.03] p-3.5">
          <div>
            <p className="text-xs font-semibold text-slate-300">LIVE FACE ASSIGNMENT</p>
            <p className="mt-0.5 text-xs text-slate-400">
              Capture the person’s live face with the front camera before saving.
            </p>
          </div>
          <FaceCapture
            previewUrl={facePreview}
            onCapture={(file, url) => {
              setFaceFile(file)
              setFacePreview(url)
            }}
            label="Capture live face"
          />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={save.isPending}
            onClick={handleSave}
            className="flex items-center gap-2 rounded-md bg-cyan px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50"
          >
            <Plus size={16} />
            {save.isPending ? 'Saving...' : editing ? 'Save changes' : 'Add to safety circle'}
          </button>
          {editing && (
            <button
              type="button"
              onClick={() => {
                setEditing(null)
                setForm(blank)
                setFaceFile(null)
                setFacePreview(null)
              }}
              className="rounded-md border border-white/15 px-4 py-2 text-sm"
            >
              Cancel
            </button>
          )}
        </div>
      </section>

      <section className="mt-5 grid gap-3 md:grid-cols-2">
        {contacts.data?.map((contact) => (
          <article key={contact.id} className="glass flex items-center gap-4 rounded-xl p-4">
            {contact.face_path ? (
              <SecureImage
                src={contact.face_path}
                alt={contact.name}
                className="h-12 w-12 shrink-0 rounded-full border-2 border-lime/60 object-cover"
              />
            ) : (
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-lime text-ink">
                <Users size={18} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{contact.name}</p>
              <p className="text-xs text-slate-400">
                {contact.relationship || 'Trusted person'} · {contact.face_path ? 'Live face assigned' : 'No face photo yet'}
              </p>
              <Link to="/app/guard" className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-cyan hover:underline">
                <ShieldCheck size={12} /> Grant device PIN access
              </Link>
            </div>
            <button
              type="button"
              aria-label={`Edit ${contact.name}`}
              onClick={() => {
                setEditing(contact.id)
                setForm({ name: contact.name, relationship: contact.relationship })
                setFaceFile(null)
                setFacePreview(contact.face_path ? `${API_ORIGIN}${contact.face_path}` : null)
              }}
              className="p-2 text-cyan"
            >
              <Pencil size={17} />
            </button>
            <button
              type="button"
              aria-label={`Delete ${contact.name}`}
              onClick={() => remove.mutate(contact.id)}
              className="p-2 text-coral"
            >
              <Trash2 size={17} />
            </button>
          </article>
        ))}
      </section>
    </div>
  )
}
