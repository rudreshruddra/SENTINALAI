import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Download, Laptop, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { API_ORIGIN, api } from '../lib/api'
import { isAndroidNativeApp } from '../lib/backgroundShield'

type ApkInfo = {
  available: boolean
  version_ts: number
  size_bytes: number
  download_url: string
}

export function Updates() {
  const isAndroid = isAndroidNativeApp()
  const [checkedMsg, setCheckedMsg] = useState('')
  const [seenTs, setSeenTs] = useState<number>(() => Number(localStorage.getItem('sentinel_seen_apk_ts') || '0'))

  const apkInfo = useQuery({
    queryKey: ['apk-info'],
    queryFn: async () => (await api.get<ApkInfo>('/public/apk-info')).data,
  })

  const hasAndroidUpdate = Boolean(apkInfo.data?.available && apkInfo.data.version_ts > seenTs)
  const buildDate = apkInfo.data?.version_ts ? new Date(apkInfo.data.version_ts * 1000).toLocaleString() : 'Not built yet'
  const sizeMb = apkInfo.data?.size_bytes ? (apkInfo.data.size_bytes / 1_000_000).toFixed(2) : '0.00'

  const handleCheck = async () => {
    const res = await apkInfo.refetch()
    if (res.data?.available && res.data.version_ts > seenTs) {
      setCheckedMsg('A newer Android APK package is available to download.')
    } else {
      setCheckedMsg('You are up to date — no pending software updates.')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-cyan">SYSTEM UPDATES</p>
          <h1 className="mt-1 text-2xl font-bold text-white">Software &amp; App Updates</h1>
          <p className="mt-1 text-sm text-slate-400">
            OS-style update center for your SentinelAI web workspace and Android mobile app.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCheck()}
          disabled={apkInfo.isFetching}
          className="inline-flex items-center gap-2 rounded-lg bg-cyan px-4 py-2 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-60"
        >
          <RefreshCw size={15} className={apkInfo.isFetching ? 'animate-spin' : ''} />
          {apkInfo.isFetching ? 'Checking...' : 'Check for Updates'}
        </button>
      </div>

      {checkedMsg && (
        <div className="rounded-lg border border-cyan/35 bg-cyan/10 px-4 py-2.5 text-sm text-cyan">{checkedMsg}</div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="glass rounded-xl p-5">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-cyan/15 p-2.5 text-cyan">
              {isAndroid ? <Smartphone size={20} /> : <Laptop size={20} />}
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">Current Device</p>
              <h2 className="text-base font-semibold text-white">
                {isAndroid ? 'SentinelAI Android App' : 'Desktop / Web Workspace'}
              </h2>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-white/10 bg-black/30 p-3.5 text-sm">
            {!isAndroid ? (
              <div className="flex items-start gap-2.5 text-emerald-300">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">Web Dashboard is always up to date</p>
                  <p className="mt-1 text-xs text-slate-400">
                    Your laptop/browser automatically loads the latest SentinelAI version — no manual install required here.
                  </p>
                </div>
              </div>
            ) : hasAndroidUpdate ? (
              <div className="space-y-3">
                <p className="font-semibold text-lime">New Android update ready ({sizeMb} MB)</p>
                <p className="text-xs text-slate-400">Built: {buildDate}</p>
                <a
                  href={`${API_ORIGIN}${apkInfo.data!.download_url}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    localStorage.setItem('sentinel_seen_apk_ts', String(apkInfo.data!.version_ts))
                    setSeenTs(apkInfo.data!.version_ts)
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-lime px-4 py-2 text-xs font-bold text-ink hover:opacity-90"
                >
                  <Download size={14} /> Download &amp; Install Update Now
                </a>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 text-emerald-300">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">Your Android app is up to date</p>
                  <p className="mt-1 text-xs text-slate-400">Latest server build: {buildDate}</p>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="glass rounded-xl p-5">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-lime/15 p-2.5 text-lime">
              <ShieldCheck size={20} />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">Android Package (APK)</p>
              <h2 className="text-base font-semibold text-white">Wireless OTA Installer</h2>
            </div>
          </div>
          <div className="mt-4 space-y-2 text-xs text-slate-300">
            <p>Package status: <strong className="text-white">{apkInfo.data?.available ? 'Available' : 'Not built'}</strong></p>
            <p>Package size: <strong className="text-white">{sizeMb} MB</strong></p>
            <p>Last build time: <strong className="text-white">{buildDate}</strong></p>
          </div>
          {apkInfo.data?.available && (
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={`${API_ORIGIN}${apkInfo.data.download_url}`}
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  localStorage.setItem('sentinel_seen_apk_ts', String(apkInfo.data!.version_ts))
                  setSeenTs(apkInfo.data!.version_ts)
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-cyan/40 bg-cyan/15 px-3.5 py-2 text-xs font-semibold text-cyan hover:bg-cyan/25"
              >
                <Download size={14} /> Download SentinelAI.apk
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
