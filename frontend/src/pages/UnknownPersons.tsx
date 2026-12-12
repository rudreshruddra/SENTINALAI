import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Camera, Check, Edit3, FolderOpen, MapPin, Pencil, ShieldCheck, Trash2, UserX, Video } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { EMPTY_ISSUE_FILTER, IssueSearchBar, matchesIssueFilter, type IssueFilterState } from '../components/IssueSearchBar'
import { SecureImage, SecureVideo } from '../components/SecureImage'
import { useRealtime } from '../hooks/useRealtime'
import { api } from '../lib/api'
import { verifyDualLockIfActive } from '../lib/biometric'
import { formatLocalDate, formatLocalDateTime, formatLocalTime } from '../lib/time'

type UnknownIncident = {
  id: number
  unknown_person_id?: number | null
  kind: 'photo' | 'video' | 'attempt'
  app_name?: string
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

type DayGroup = {
  date: string
  photos: UnknownIncident[]
  videos: UnknownIncident[]
}

type UnknownPersonFolder = {
  id: number
  label: string
  total_sightings: number
  has_sample_photo: boolean
  sample_incident_id?: number | null
  first_seen_at: string
  last_seen_at: string
  photo_count: number
  video_count: number
  photos: UnknownIncident[]
  videos: UnknownIncident[]
  days: DayGroup[]
}

export function UnknownPersons() {
  const client = useQueryClient()
  const [selectedId, setSelectedId] = useState<number | 'all'>('all')
  const [mediaTab, setMediaTab] = useState<'all' | 'photos' | 'videos'>('all')
  const [searchFilter, setSearchFilter] = useState<IssueFilterState>(EMPTY_ISSUE_FILTER)
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameText, setRenameText] = useState('')
  const [bioMsg, setBioMsg] = useState('')

  const guardQuery = useQuery({
    queryKey: ['guard'],
    queryFn: async () => (await api.get<{ biometric_lock_enabled?: boolean }>('/guard')).data,
  })

  const foldersQuery = useQuery({
    queryKey: ['unknown-users'],
    queryFn: async () => (await api.get<UnknownPersonFolder[]>('/guard/unknown-users')).data,
    refetchInterval: 15000,
  })

  const onRealtime = useCallback(
    (payload: { type: string }) => {
      if (payload.type === 'security_alert' || payload.type === 'state_sync') {
        void client.invalidateQueries({ queryKey: ['unknown-users'] })
      }
    },
    [client],
  )
  useRealtime(onRealtime)

  const guardedRun = async (reason: string, action: () => void) => {
    setBioMsg('')
    const dual = await verifyDualLockIfActive(guardQuery.data?.biometric_lock_enabled, reason)
    if (!dual.allowed) {
      setBioMsg(dual.error || 'Dual-Lock requires your live Fingerprint.')
      return
    }
    action()
  }

  const deleteFolder = useMutation({
    mutationFn: (id: number) => api.delete(`/guard/unknown-users/${id}`),
    onMutate: async (id) => {
      await client.cancelQueries({ queryKey: ['unknown-users'] })
      const prev = client.getQueryData<UnknownPersonFolder[]>(['unknown-users'])
      client.setQueryData<UnknownPersonFolder[]>(['unknown-users'], (old = []) => old.filter((f) => f.id !== id))
      if (selectedId === id) setSelectedId('all')
      return { prev }
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['unknown-users'], ctx.prev)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['unknown-users'] })
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
    },
  })

  const renameFolder = useMutation({
    mutationFn: ({ id, label }: { id: number; label: string }) => api.patch(`/guard/unknown-users/${id}`, { label }),
    onSuccess: () => {
      setRenamingId(null)
      setRenameText('')
      void client.invalidateQueries({ queryKey: ['unknown-users'] })
    },
  })

  const markSafeOwner = useMutation({
    mutationFn: (id: number) => api.post(`/guard/unknown-users/${id}/mark-safe-owner`),
    onMutate: async (id) => {
      await client.cancelQueries({ queryKey: ['unknown-users'] })
      const prev = client.getQueryData<UnknownPersonFolder[]>(['unknown-users'])
      client.setQueryData<UnknownPersonFolder[]>(['unknown-users'], (old = []) => old.filter((f) => f.id !== id))
      if (selectedId === id) setSelectedId('all')
      return { prev }
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['unknown-users'], ctx.prev)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['unknown-users'] })
      void client.invalidateQueries({ queryKey: ['guard'] })
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
    },
  })

  const deleteIncident = useMutation({
    mutationFn: (id: number) => api.delete(`/guard/incidents/${id}`),
    onMutate: async (id) => {
      await client.cancelQueries({ queryKey: ['unknown-users'] })
      const prev = client.getQueryData<UnknownPersonFolder[]>(['unknown-users'])
      client.setQueryData<UnknownPersonFolder[]>(['unknown-users'], (old = []) =>
        old.map((folder) => ({
          ...folder,
          photos: folder.photos.filter((p) => p.id !== id),
          videos: folder.videos.filter((v) => v.id !== id),
          days: folder.days
            .map((d) => ({
              ...d,
              photos: d.photos.filter((p) => p.id !== id),
              videos: d.videos.filter((v) => v.id !== id),
            }))
            .filter((d) => d.photos.length > 0 || d.videos.length > 0),
        })),
      )
      return { prev }
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) client.setQueryData(['unknown-users'], ctx.prev)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['unknown-users'] })
      void client.invalidateQueries({ queryKey: ['guard-incidents'] })
      void client.invalidateQueries({ queryKey: ['guard-map-status'] })
    },
  })

  const folders = useMemo(() => foldersQuery.data ?? [], [foldersQuery.data])

  const activeFolders = useMemo(() => {
    if (selectedId === 'all') return folders
    return folders.filter((f) => f.id === selectedId)
  }, [folders, selectedId])

  const dayTimeline = useMemo(() => {
    const map = new Map<
      string,
      {
        date: string
        photos: Array<UnknownIncident & { folderLabel: string; folderId: number }>
        videos: Array<UnknownIncident & { folderLabel: string; folderId: number }>
      }
    >()
    for (const folder of activeFolders) {
      for (const day of folder.days) {
        const entry = map.get(day.date) ?? { date: day.date, photos: [], videos: [] }
        for (const p of day.photos) {
          if (matchesIssueFilter(p.created_at, [folder.label, p.app_name || '', p.device_label, 'photo'], searchFilter)) {
            entry.photos.push({ ...p, folderLabel: folder.label, folderId: folder.id })
          }
        }
        for (const v of day.videos) {
          if (matchesIssueFilter(v.created_at, [folder.label, v.app_name || '', v.device_label, 'video screen recording'], searchFilter)) {
            entry.videos.push({ ...v, folderLabel: folder.label, folderId: folder.id })
          }
        }
        if (entry.photos.length > 0 || entry.videos.length > 0) {
          map.set(day.date, entry)
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date))
  }, [activeFolders, searchFilter])

  const totalMatchingItems = useMemo(
    () => dayTimeline.reduce((acc, d) => acc + d.photos.length + d.videos.length, 0),
    [dayTimeline],
  )
  const totalAllItems = useMemo(
    () => activeFolders.reduce((acc, f) => acc + f.photos.length + f.videos.length, 0),
    [activeFolders],
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">FACE MEMORY &amp; INTRUDER VAULT</p>
          <h1 className="mt-1 text-3xl font-semibold">Unknown Persons Folders</h1>
          <p className="mt-2 text-sm text-slate-400">
            Every distinct unknown face automatically gets a separate folder (<strong>Unknown User 1</strong>,{' '}
            <strong>Unknown User 2</strong>, …). If the same face returns minutes or days later — even after other
            people appeared in between — it is automatically grouped into that exact person’s folder with separate{' '}
            <strong>Photos</strong> &amp; <strong>Videos</strong>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {([
            ['all', 'Photos & Videos'],
            ['photos', 'Photos Only'],
            ['videos', 'Videos Only'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMediaTab(key)}
              className={`rounded-md px-3 py-1.5 font-medium ${
                mediaTab === key ? 'bg-cyan text-ink' : 'border border-white/15 text-slate-300 hover:bg-white/5'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Folder Cards */}
      {bioMsg && (
        <div className="rounded-lg border border-coral/40 bg-coral/10 px-4 py-2.5 text-xs text-coral">
          {bioMsg}
        </div>
      )}
      {folders.length === 0 ? (
        <div className="glass rounded-xl p-10 text-center text-slate-400">
          <UserX size={36} className="mx-auto text-slate-500" />
          <p className="mt-3 text-base font-medium text-white">No unknown-person folders yet</p>
          <p className="mt-1 text-xs">
            Enroll your Owner Face in Device Guard and turn on Live App &amp; Face Monitor. Whenever an unauthorised
            face uses your phone, SentinelAI automatically creates <strong>Unknown User 1, 2, …</strong> folders here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedId('all')}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                selectedId === 'all'
                  ? 'border-cyan bg-cyan/15 text-cyan'
                  : 'border-white/10 bg-white/[.03] text-slate-300 hover:bg-white/[.06]'
              }`}
            >
              <FolderOpen size={15} />
              All Folders ({folders.length})
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {folders.map((folder) => {
              const isSelected = selectedId === folder.id
              const sampleSrc = folder.has_sample_photo
                ? `/guard/unknown-users/${folder.id}/photo`
                : folder.sample_incident_id
                  ? `/guard/incidents/${folder.sample_incident_id}/evidence`
                  : null
              return (
                <div
                  key={folder.id}
                  onClick={() => setSelectedId(isSelected ? 'all' : folder.id)}
                  className={`glass cursor-pointer rounded-xl border p-4 transition ${
                    isSelected ? 'border-cyan/70 bg-cyan/[.08]' : 'border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {sampleSrc ? (
                      <SecureImage
                        src={sampleSrc}
                        alt={folder.label}
                        className="h-14 w-14 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
                        fallback={
                          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-white/10 text-slate-400">
                            <UserX size={20} />
                          </div>
                        }
                      />
                    ) : (
                      <div className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-white/10 text-slate-400">
                        <UserX size={20} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      {renamingId === folder.id ? (
                        <form
                          onClick={(e) => e.stopPropagation()}
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (renameText.trim()) renameFolder.mutate({ id: folder.id, label: renameText.trim() })
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            className="h-7 px-2 text-xs"
                            autoFocus
                          />
                          <button
                            type="submit"
                            className="rounded bg-cyan p-1 text-ink"
                            aria-label="Save name"
                          >
                            <Check size={13} />
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate font-semibold text-white">{folder.label}</h3>
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => void guardedRun("Confirm Fingerprint to mark as Owner & learn angle", () => markSafeOwner.mutate(folder.id))}
                              className="inline-flex items-center gap-1 rounded border border-lime/40 bg-lime/10 px-1.5 py-0.5 text-[10px] font-semibold text-lime hover:bg-lime/20"
                              title="It's me (Owner) — teach this lighting/angle to my profile and clear folder"
                            >
                              <ShieldCheck size={11} /> It&apos;s Me
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(folder.id)
                                setRenameText(folder.label)
                              }}
                              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-cyan"
                              title="Rename folder"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void guardedRun("Confirm Fingerprint to delete Unknown User folder", () => deleteFolder.mutate(folder.id))}
                              className="rounded p-1 text-slate-400 hover:bg-coral/15 hover:text-coral"
                              title="Delete folder"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )}
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Seen {folder.total_sightings} time{folder.total_sightings === 1 ? '' : 's'}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                        <span className="inline-flex items-center gap-1 rounded bg-white/[.06] px-2 py-0.5 text-cyan">
                          <Camera size={11} /> {folder.photo_count} Photo{folder.photo_count === 1 ? '' : 's'}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-white/[.06] px-2 py-0.5 text-lime">
                          <Video size={11} /> {folder.video_count} Video{folder.video_count === 1 ? '' : 's'}
                        </span>
                      </div>
                      <p className="mt-2 text-[10px] text-slate-500">
                        Last seen: {formatLocalDateTime(folder.last_seen_at)}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Search by Day, Time, App, or Unknown User */}
      {folders.length > 0 && (
        <IssueSearchBar
          value={searchFilter}
          onChange={setSearchFilter}
          placeholder="Search folder (e.g. Unknown User 1), app opened (WhatsApp), date, or time..."
          totalCount={totalAllItems}
          filteredCount={totalMatchingItems}
        />
      )}

      {/* Day-wise Timeline with Separate Photos & Videos Sections */}
      {dayTimeline.length > 0 ? (
        <div className="space-y-5">
          {dayTimeline.map((day) => {
            const showPhotos = mediaTab !== 'videos' && day.photos.length > 0
            const showVideos = mediaTab !== 'photos' && day.videos.length > 0
            if (!showPhotos && !showVideos) return null
            const firstTs = day.photos[0]?.created_at || day.videos[0]?.created_at || day.date
            return (
              <section key={day.date} className="glass rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <CalendarDays size={17} className="text-cyan" />
                    <h2 className="text-base font-semibold text-white">{formatLocalDate(firstTs)}</h2>
                    <span className="rounded bg-white/[.06] px-2 py-0.5 text-[11px] text-slate-400">{day.date}</span>
                  </div>
                  <div className="flex gap-2 text-xs text-slate-400">
                    <span>{day.photos.length} Photo(s)</span>
                    <span>·</span>
                    <span>{day.videos.length} Video(s)</span>
                  </div>
                </div>

                {/* Separate Photos Section */}
                {showPhotos && (
                  <div className="space-y-2.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan">
                      <Camera size={14} /> Captured Face Photos ({day.photos.length})
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {day.photos.map((item) => (
                        <div key={item.id} className="rounded-lg border border-white/10 bg-white/[.03] p-3 space-y-2">
                          <SecureImage
                            src={`/guard/incidents/${item.id}/evidence`}
                            alt={`${item.folderLabel} capture`}
                            className="h-44 w-full rounded-md object-cover"
                            fallback={
                              <div className="grid h-44 w-full place-items-center rounded-md bg-white/5 text-xs text-slate-500">
                                Photo unavailable
                              </div>
                            }
                          />
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-amber-300">{item.folderLabel}</span>
                            <span className="text-[11px] text-slate-400">{formatLocalTime(item.created_at)}</span>
                          </div>
                          <p className="text-xs text-slate-300">
                            {item.app_name ? `App used: ${item.app_name}` : item.device_label}
                          </p>
                          <div className="flex items-center justify-between pt-1">
                            {item.latitude && item.longitude ? (
                              <a
                                href={`https://maps.google.com/?q=${item.latitude},${item.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-cyan hover:underline"
                              >
                                <MapPin size={12} /> GPS Location
                              </a>
                            ) : (
                              <span className="text-[11px] text-slate-500">No GPS</span>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteIncident.mutate(item.id)}
                              className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:border-coral/40 hover:text-coral"
                            >
                              <Trash2 size={11} /> Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Separate Videos / Screen Recordings Section */}
                {showVideos && (
                  <div className="space-y-2.5 pt-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-lime">
                      <Video size={14} /> Non-Owner Screen &amp; Activity Videos ({day.videos.length})
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {day.videos.map((item) => (
                        <div key={item.id} className="rounded-lg border border-white/10 bg-white/[.03] p-3 space-y-2">
                          <SecureVideo
                            src={`/guard/incidents/${item.id}/evidence`}
                            className="h-56 w-full rounded-md bg-black object-contain"
                            fallback={
                              <div className="grid h-56 w-full place-items-center rounded-md bg-white/5 text-xs text-slate-500">
                                Video unavailable
                              </div>
                            }
                          />
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-lime">{item.folderLabel}</span>
                            <span className="text-[11px] text-slate-400">{formatLocalTime(item.created_at)}</span>
                          </div>
                          <p className="text-xs text-slate-300">
                            {item.app_name ? `Screen activity (${item.app_name})` : item.device_label}
                          </p>
                          <div className="flex items-center justify-between pt-1">
                            {item.latitude && item.longitude ? (
                              <a
                                href={`https://maps.google.com/?q=${item.latitude},${item.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-cyan hover:underline"
                              >
                                <MapPin size={12} /> GPS Location
                              </a>
                            ) : (
                              <span className="text-[11px] text-slate-500">No GPS</span>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteIncident.mutate(item.id)}
                              className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:border-coral/40 hover:text-coral"
                            >
                              <Trash2 size={11} /> Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      ) : folders.length > 0 ? (
        <div className="glass rounded-xl p-8 text-center text-sm text-slate-400">
          <Edit3 size={28} className="mx-auto text-slate-500" />
          <p className="mt-2">No captures match the current filter or media tab.</p>
        </div>
      ) : null}
    </div>
  )
}
