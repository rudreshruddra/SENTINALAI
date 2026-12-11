import { useQuery } from '@tanstack/react-query'
import { Check, CheckCircle2, Copy, Download, Laptop, RefreshCw, Share2, ShieldCheck, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { API_ORIGIN, api } from '../lib/api'
import { isAndroidNativeApp } from '../lib/backgroundShield'
import { formatLocalDateTime } from '../lib/time'

type ChangelogEntry = { sha: string; message: string; date: string }

type ApkInfo = {
  available: boolean
  version_ts: number
  version_name?: string
  release_notes?: string
  changelog?: ChangelogEntry[]
  size_bytes: number
  download_url: string
  share_url?: string
  source?: string
}

export function Updates() {
  const isAndroid = isAndroidNativeApp()
  const [checkedMsg, setCheckedMsg] = useState('')
  const [copied, setCopied] = useState(false)
  const installedBuildTs = typeof __APP_BUILD_TS__ === 'number' ? __APP_BUILD_TS__ : 0

  const apkInfo = useQuery({
    queryKey: ['apk-info'],
    queryFn: async () => (await api.get<ApkInfo>('/public/apk-info')).data,
  })

  const rawDownload = apkInfo.data?.download_url || '/download/sentinelai.apk'
  const downloadHref = rawDownload.startsWith('http') ? rawDownload : `${API_ORIGIN}${rawDownload}`
  const shareUrl = apkInfo.data?.share_url || 'https://sentinelai-backend-wlsj.onrender.com/download/sentinelai.apk'

  // True version check: compare real compiled APK timestamp vs server release timestamp (never fake on click)
  const hasAndroidUpdate = Boolean(
    apkInfo.data?.available &&
      apkInfo.data.version_ts > 0 &&
      apkInfo.data.version_ts > installedBuildTs + 180,
  )
  const buildDate = apkInfo.data?.version_ts ? formatLocalDateTime(apkInfo.data.version_ts) : 'Waiting for cloud release...'
  const installedDate = installedBuildTs ? formatLocalDateTime(installedBuildTs) : 'Unknown'
  const sizeMb = apkInfo.data?.size_bytes ? (apkInfo.data.size_bytes / 1_000_000).toFixed(2) : '0.00'

  const handleCheck = async () => {
    const res = await apkInfo.refetch()
    if (res.data?.available && res.data.version_ts > installedBuildTs + 180) {
      setCheckedMsg(`New update available: ${res.data.version_name || 'SentinelAI Android'} (${(res.data.size_bytes / 1_000_000).toFixed(2)} MB). Download and install the APK to update.`)
    } else if (res.data?.available) {
      setCheckedMsg('Your installed SentinelAI build matches the latest release.')
    } else {
      setCheckedMsg('Cloud release is currently building on GitHub Actions. Check again in 1–2 minutes.')
    }
  }

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCheckedMsg(`Copy this share link: ${shareUrl}`)
    }
  }

  const handleNativeShare = async () => {
    const text = `Download SentinelAI 24/7 Intelligent Device Security for Android (latest updated APK): ${shareUrl}`
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'SentinelAI Android App (Latest APK)',
          text,
          url: shareUrl,
        })
        return
      } catch {
        // User dismissed native share sheet
      }
    }
    await handleCopyShare()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-cyan">SYSTEM UPDATES</p>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              24/7 Cloud OTA · Signed Release Channel
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-bold text-white">Software &amp; App Updates</h1>
          <p className="mt-1 text-sm text-slate-400">
            OS-style update center for your SentinelAI web workspace, Android mobile app, and shareable APK installer.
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
                    Your browser automatically loads the latest SentinelAI cloud version on every deploy.
                  </p>
                </div>
              </div>
            ) : hasAndroidUpdate ? (
              <div className="space-y-3">
                <p className="font-semibold text-lime">
                  Update available — {apkInfo.data?.version_name || 'Latest Build'} ({sizeMb} MB)
                </p>
                <p className="text-xs text-slate-400">
                  Installed build: {installedDate} · Latest server build: {buildDate}
                </p>
                <a
                  href={downloadHref}
                  target="_blank"
                  rel="noreferrer"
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
                  <p className="mt-1 text-xs text-slate-400">
                    Installed build: {installedDate} · Latest release: {buildDate}
                  </p>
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
              <h2 className="text-base font-semibold text-white">
                {apkInfo.data?.version_name || 'Wireless OTA Installer'}
              </h2>
            </div>
          </div>
          <div className="mt-4 space-y-2 text-xs text-slate-300">
            <p>
              Package status:{' '}
              <strong className={apkInfo.data?.available ? 'text-emerald-300' : 'text-amber-300'}>
                {apkInfo.data?.available ? 'Ready (24/7 Cloud Signed APK)' : 'Building on GitHub...'}
              </strong>
            </p>
            <p>Package size: <strong className="text-white">{sizeMb} MB</strong></p>
            <p>Last build time: <strong className="text-white">{buildDate}</strong></p>
            {apkInfo.data?.release_notes && (
              <p className="rounded-md border border-white/10 bg-black/30 p-2.5 text-[11px] text-slate-400">
                {apkInfo.data.release_notes}
              </p>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={downloadHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-cyan px-3.5 py-2 text-xs font-semibold text-ink hover:opacity-90"
            >
              <Download size={14} /> Download Latest SentinelAI.apk
            </a>
          </div>
        </div>
      </div>

      {/* What's New / Recent Updates Included */}
      <div className="glass rounded-xl p-5">
        <p className="text-xs font-semibold uppercase tracking-widest text-cyan">WHAT&apos;S NEW IN THIS UPDATE</p>
        <h2 className="mt-1 text-base font-semibold text-white">Updates Included in {apkInfo.data?.version_name || 'Latest Release'}</h2>
        <p className="mt-1 text-xs text-slate-400">
          Every change below is automatically bundled into the latest 24/7 cloud APK. Install the latest APK to activate new mobile features on this device.
        </p>
        <div className="mt-3 space-y-2">
          {(apkInfo.data?.changelog && apkInfo.data.changelog.length > 0) ? (
            apkInfo.data.changelog.map((item) => (
              <div key={item.sha} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-200">
                  <span className="rounded bg-cyan/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan">{item.sha}</span>
                  <span>{item.message}</span>
                </div>
                {item.date && <span className="text-[11px] text-slate-500">{formatLocalDateTime(item.date)}</span>}
              </div>
            ))
          ) : (
            <div className="rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-xs text-slate-300">
              {apkInfo.data?.release_notes || '24/7 Cloud Backend sync, Recents Owner PIN lock, accurate local timestamps, and wireless OTA installer.'}
            </div>
          )}
        </div>
      </div>

      {/* Share Updated APK with Others */}
      <div className="glass rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-lime">SHARE WITH OTHERS</p>
            <h2 className="mt-1 text-base font-semibold text-white">Share Latest SentinelAI Android APK</h2>
            <p className="mt-1 text-xs text-slate-400">
              Send this permanent link to family, friends, or your other Android phones. It always downloads the newest 24/7 cloud APK — works anywhere on 4G/5G/Wi-Fi without USB or a laptop.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="inline-flex items-center gap-2 rounded-lg bg-lime px-4 py-2 text-xs font-bold text-ink hover:opacity-90"
            >
              <Share2 size={14} /> Share App Link
            </button>
            <button
              type="button"
              onClick={() => void handleCopyShare()}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              {copied ? <Check size={14} className="text-emerald-300" /> : <Copy size={14} />}
              {copied ? 'Link Copied!' : 'Copy Download Link'}
            </button>
          </div>
        </div>
        <div className="mt-3 rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-xs text-cyan break-all">
          {shareUrl}
        </div>
      </div>
    </div>
  )
}
