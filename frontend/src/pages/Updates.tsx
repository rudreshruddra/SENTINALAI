import { useQuery } from '@tanstack/react-query'
import { Check, CheckCircle2, Copy, Download, Laptop, RefreshCw, Share2, ShieldCheck, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { API_ORIGIN, api } from '../lib/api'
import { isAndroidNativeApp, shareNativeAppLink } from '../lib/backgroundShield'
import { formatLocalDateTime } from '../lib/time'

const LATEST_HIGHLIGHTS: { tag: 'NEW' | 'FIXED' | 'IMPROVED'; title: string; detail: string }[] = [
  {
    tag: 'NEW',
    title: 'Google Account Picker Sign-In, Country Phone Checkup, Hardware Fingerprint Lock & 5-Angle Biometric Profile',
    detail: 'Sign in directly with Continue with Google, Phone + Country Code SMS/OTP, or Passwordless "Try Another Way" options; unlock with your real hardware Fingerprint sensor (Android KeyStore / Windows Hello); enroll a 5-Angle + Live Motion Anti-Spoof Biometric Profile; and teach ZolGuard lighting/angles anytime with "It\'s Me" on Subject Vault folders.',
  },
  {
    tag: 'IMPROVED',
    title: 'High-Precision Face Recognition (Full & Half Face), Front/Back Camera Switch & Geotag Stamped Threat Photos',
    detail: 'Upgraded camera resolution to 960x720 with auto-exposure warmup, upright sensor rotation normalization, mirror/angle/half-face tolerance so the Primary Holder is never false-flagged, added Front/Back/Both camera switching across Biometric Capture, Settings, Evidence & 24/7 Device Guard, and stamped GPS lat/lon + timestamp + Subject ID/app/device geotag details directly onto captured photos.',
  },
  {
    tag: 'NEW',
    title: 'Post-Login Email & Phone Number Verification Gate (All Accounts)',
    detail: 'Even already-existing accounts are now asked right after logging in to verify and link both their Official Email (6-digit OTP) and Phone Number (SMS OTP or Email-Linked OTP) before entering the workspace, and live camera detection starts strictly after Primary Holder setup is completed.',
  },
  {
    tag: 'NEW',
    title: 'Official Email + Real 6-Digit Email OTP Account Verification',
    detail: 'Creating a new account requires a valid official email, a strong password, and real 6-digit OTP verification delivered directly to your email inbox before signing in.',
  },
  {
    tag: 'NEW',
    title: 'Subject Vault Folders (Subject 1..N) + Face Memory & Day Search',
    detail: 'Every distinct unrecognized face automatically gets its own vault folder (Subject 1, 2, …). If the same person returns minutes or days later — even after someone else appeared in between — their photos and unauthorized screen videos are archived in that exact same folder, grouped day-wise with separate Photos & Videos tabs and a Date/Time Search Bar.',
  },
  {
    tag: 'NEW',
    title: 'Continuous 1-Minute Unauthorized Live Monitoring + Screen Recording',
    detail: 'Checks the front camera every ~45–60s whenever the phone is unlocked (inside ZolGuard or across any app), logs every unrecognized sighting continuously, and records screen activity video ONLY for unauthorized subjects (never for the Primary Holder or granted guests). Security settings stay locked ON until disabled with Primary authentication.',
  },
  {
    tag: 'FIXED',
    title: 'Temporary Guest Pass Master PIN Protection & Real Device Share Menu',
    detail: 'Revoking a Temporary Guest Pass or opening protected Primary Holder tabs now strictly requires the Master Security PIN first, and Share App Link opens your phone’s real Android Share Sheet (WhatsApp, Telegram, Gmail, Messages, etc.).',
  },
  {
    tag: 'NEW',
    title: 'USB-Paired Live Mirroring (Laptop ↔ USB Phone Only)',
    detail: 'When your phone is plugged into your laptop with USB debugging, everything you type or update — including AI Assistant drafts, AI chats, Threats searches, Contacts drafts, adds, and deletes — mirrors live between laptop and that USB phone, while non-USB phones stay 100% independent.',
  },
  {
    tag: 'NEW',
    title: '24/7 Live Device Monitor & Silent Master-PIN Face Check',
    detail: 'Monitors which apps are opened across your phone even when ZolGuard is closed, and silently verifies the user’s face even if someone knows both your phone password and Master Security PIN — saving unauthorized photos + GPS to Evidence & Map and raising a Critical Threat alert.',
  },
  {
    tag: 'NEW',
    title: '24/7 Cloud Connection (No Laptop or USB Needed)',
    detail: 'Your mobile app and web dashboard now run 24/7 on the cloud — works on 4G/5G or any Wi-Fi even when your laptop is completely shut down.',
  },
  {
    tag: 'NEW',
    title: 'One-Tap Wireless Updates & Shareable App Link',
    detail: 'Updates now install smoothly right over your existing app without uninstalling, and you can share the permanent APK link with family or friends.',
  },
  {
    tag: 'NEW',
    title: 'Master PIN Lock When Reopening from Recents',
    detail: 'Switching apps or sliding ZolGuard to Recents automatically re-locks the app so reopening always requires your Master Security PIN.',
  },
  {
    tag: 'NEW',
    title: 'Automatic Live GPS Capture on Intruder Detection',
    detail: 'Whenever an unauthorized person fails PIN or biometric verification, ZolGuard automatically captures and saves their live GPS coordinates on the map.',
  },
  {
    tag: 'NEW',
    title: '24/7 Always-On Background Protection (Android)',
    detail: 'Keeps monitoring device security and live GPS even when the ZolGuard app is closed, and auto-resumes after phone restart.',
  },
  {
    tag: 'IMPROVED',
    title: 'Instant 0ms Deletes & Live 2-Way Sync (Phone ↔ Laptop)',
    detail: 'Deleting snapshots, revoking access, or changing settings responds immediately and updates live on all your other signed-in devices.',
  },
  {
    tag: 'FIXED',
    title: 'Android 14/15/16 Launch Stability & Accurate Local Time',
    detail: 'Fixed launch crashes before Location permission is granted, and fixed timestamps across Threats, Evidence, Safety, and Logs to show your exact local time.',
  },
]

function humanizeCommitMessage(raw: string): string {
  const cleaned = raw
    .replace(/^(feat|fix|perf|chore|refactor|docs|style|test)(\([^)]*\))?:\s*/i, '')
    .trim()
  if (!cleaned) return 'General stability and security improvements.'
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1) + (cleaned.endsWith('.') ? '' : '.')
}

type ChangelogEntry = { sha: string; message: string; date: string }

type ApkInfo = {
  available: boolean
  version_ts: number
  version_code?: number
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
  const installedVersionName = typeof __APP_VERSION_NAME__ === 'string' ? __APP_VERSION_NAME__ : 'Installed Build'
  const installedVersionCode = typeof __APP_VERSION_CODE__ === 'number' ? __APP_VERSION_CODE__ : 0

  const apkInfo = useQuery({
    queryKey: ['apk-info'],
    queryFn: async () => (await api.get<ApkInfo>('/public/apk-info')).data,
  })

  const rawDownload = apkInfo.data?.download_url || '/download/sentinelai.apk'
  const downloadHref = rawDownload.startsWith('http') ? rawDownload : `${API_ORIGIN}${rawDownload}`
  const shareUrl = apkInfo.data?.share_url || 'https://sentinelai-backend-wlsj.onrender.com/download/sentinelai.apk'

  // Compare Android versionCode when available so OTA never triggers a lower-versionCode downgrade
  const isNewerThanInstalled = (info?: ApkInfo | null): boolean => {
    if (!info?.available) return false
    if (info.version_code && installedVersionCode > 0) {
      return info.version_code > installedVersionCode
    }
    return info.version_ts > 0 && info.version_ts > installedBuildTs + 180
  }
  const hasAndroidUpdate = isNewerThanInstalled(apkInfo.data)
  const buildDate = apkInfo.data?.version_ts ? formatLocalDateTime(apkInfo.data.version_ts) : 'Waiting for cloud release...'
  const installedDate = installedBuildTs ? formatLocalDateTime(installedBuildTs) : 'Unknown'
  const sizeMb = apkInfo.data?.size_bytes ? (apkInfo.data.size_bytes / 1_000_000).toFixed(2) : '0.00'
  const pendingChanges = (apkInfo.data?.changelog ?? []).filter((entry) => {
    if (!entry.date || !installedBuildTs) return true
    const entryTs = Math.floor(new Date(entry.date).getTime() / 1000)
    return Number.isNaN(entryTs) || entryTs > installedBuildTs + 60
  })

  const handleCheck = async () => {
    const res = await apkInfo.refetch()
    if (isNewerThanInstalled(res.data)) {
      setCheckedMsg(`New update available: ${res.data?.version_name || 'ZolGuard Android'} (${((res.data?.size_bytes || 0) / 1_000_000).toFixed(2)} MB). Download and install the APK to update.`)
    } else if (res.data?.available) {
      setCheckedMsg('Your installed ZolGuard build matches or is newer than the latest cloud release.')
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
    const text = `Download ZolGuard 24/7 Intelligent Device Security for Android (latest updated APK): ${shareUrl}`
    const mode = await shareNativeAppLink('ZolGuard Android App (Latest APK)', text, shareUrl)
    if (mode === 'clipboard') {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    }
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
            OS-style update center for your ZolGuard web workspace, Android mobile app, and shareable APK installer.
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
                {isAndroid ? 'ZolGuard Android App' : 'Desktop / Web Workspace'}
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
                    Your browser automatically loads the latest ZolGuard cloud version on every deploy.
                  </p>
                </div>
              </div>
            ) : hasAndroidUpdate ? (
              <div className="space-y-3">
                <p className="font-semibold text-lime">
                  Update available — {apkInfo.data?.version_name || 'Latest Build'} ({sizeMb} MB)
                </p>
                <div className="grid gap-1.5 rounded-md border border-white/10 bg-black/40 p-2.5 text-xs">
                  <p className="text-slate-300">
                    <span className="text-slate-400">Currently Installed:</span>{' '}
                    <strong className="text-white">{installedVersionName}</strong> ({installedDate})
                  </p>
                  <p className="text-lime">
                    <span className="text-slate-400">New Update Version:</span>{' '}
                    <strong>{apkInfo.data?.version_name || 'Latest Build'}</strong> ({buildDate} · {sizeMb} MB)
                  </p>
                </div>

                {/* Point-to-point preview shown BEFORE installing the update */}
                <div className="rounded-md border border-lime/30 bg-lime/[.06] p-3 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-lime">
                    Changes You Will Get After Installing This Update (Point by Point):
                  </p>
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-slate-200">
                    {(pendingChanges.length > 0
                      ? pendingChanges.map((entry) => humanizeCommitMessage(entry.message))
                      : LATEST_HIGHLIGHTS.slice(0, 5).map((h) => `${h.title}: ${h.detail}`)
                    ).map((text, idx) => (
                      <li key={idx}>{text}</li>
                    ))}
                  </ol>
                </div>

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
                  <p className="font-semibold">
                    Your Android app is up to date ({apkInfo.data?.version_name || installedVersionName})
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Installed: {installedVersionName} ({installedDate}) · Latest server build: {buildDate}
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
              <Download size={14} /> Download Latest ZolGuard.apk
            </a>
          </div>
        </div>
      </div>

      {/* What's New / Recent Updates Included (Human-Readable) */}
      <div className="glass rounded-xl p-5 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-cyan">WHAT&apos;S NEW IN THIS UPDATE</p>
          <h2 className="mt-1 text-base font-semibold text-white">
            Latest Updates Included in {apkInfo.data?.version_name || 'ZolGuard Latest'}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Plain-English summary of every feature, security upgrade, and bug fix included in the latest ZolGuard release.
          </p>
        </div>

        <div className="space-y-2.5">
          {LATEST_HIGHLIGHTS.map((item, idx) => (
            <div key={idx} className="rounded-lg border border-white/10 bg-black/30 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                    item.tag === 'NEW'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : item.tag === 'FIXED'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-cyan/20 text-cyan'
                  }`}
                >
                  {item.tag}
                </span>
                <h3 className="text-sm font-semibold text-white">{item.title}</h3>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-300">{item.detail}</p>
            </div>
          ))}
        </div>

        {apkInfo.data?.changelog && apkInfo.data.changelog.length > 0 && (
          <details className="rounded-lg border border-white/10 bg-black/20 p-3 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-300 hover:text-white">
              Recent Release History ({apkInfo.data.changelog.length} latest updates)
            </summary>
            <ul className="mt-2.5 space-y-2">
              {apkInfo.data.changelog.map((entry) => (
                <li key={entry.sha} className="flex flex-wrap items-start justify-between gap-2 border-t border-white/5 pt-2">
                  <span className="text-slate-200">• {humanizeCommitMessage(entry.message)}</span>
                  {entry.date && <span className="text-[11px] text-slate-500">{formatLocalDateTime(entry.date)}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {/* Share Updated APK with Others */}
      <div className="glass rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-lime">SHARE WITH OTHERS</p>
            <h2 className="mt-1 text-base font-semibold text-white">Share Latest ZolGuard Android APK</h2>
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
