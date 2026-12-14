import axios from 'axios'
import { useEffect, useState } from 'react'
import { API_ORIGIN, getToken } from '../lib/api'

const blobCache = new Map<string, string>()
const MAX_BLOB_CACHE = 40

export function clearSecureMediaCache() {
  for (const url of blobCache.values()) {
    try {
      URL.revokeObjectURL(url)
    } catch {
      // ignore
    }
  }
  blobCache.clear()
}

function cacheBlobUrl(key: string, objUrl: string) {
  if (blobCache.size >= MAX_BLOB_CACHE) {
    const oldestKey = blobCache.keys().next().value
    if (oldestKey) {
      const oldUrl = blobCache.get(oldestKey)
      if (oldUrl) {
        try {
          URL.revokeObjectURL(oldUrl)
        } catch {
          // ignore
        }
      }
      blobCache.delete(oldestKey)
    }
  }
  blobCache.set(key, objUrl)
}

function resolveUrl(src: string): string {
  if (!src) return ''
  if (src.startsWith('blob:') || src.startsWith('data:') || src.startsWith('http://') || src.startsWith('https://')) {
    return src
  }
  return `${API_ORIGIN}${src.startsWith('/') ? '' : '/'}${src}`
}

function useAuthorizedBlobUrl(src?: string | null, fallbackMime?: string) {
  const fullUrl = src ? resolveUrl(src) : ''
  const isDirect = fullUrl.startsWith('blob:') || fullUrl.startsWith('data:')
  const [displaySrc, setDisplaySrc] = useState<string>(() => (isDirect ? fullUrl : blobCache.get(fullUrl) || ''))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    if (!fullUrl) {
      setDisplaySrc('')
      return
    }
    if (isDirect) {
      setDisplaySrc(fullUrl)
      return
    }
    const cached = blobCache.get(fullUrl)
    if (cached) {
      setDisplaySrc(cached)
      return
    }
    let active = true
    const token = getToken()
    axios
      .get<Blob>(fullUrl, {
        responseType: 'blob',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        timeout: 45000,
      })
      .then(({ data, headers }) => {
        if (!active) return
        if (!data || data.size === 0) {
          setFailed(true)
          return
        }
        const serverMime = typeof headers?.['content-type'] === 'string' ? headers['content-type'].split(';')[0].trim() : ''
        const typedBlob =
          data.type && data.type !== 'application/octet-stream'
            ? data
            : new Blob([data], { type: serverMime || fallbackMime || 'application/octet-stream' })
        const objUrl = URL.createObjectURL(typedBlob)
        cacheBlobUrl(fullUrl, objUrl)
        setDisplaySrc(objUrl)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [fullUrl, isDirect, fallbackMime])

  return { fullUrl, displaySrc, failed, setFailed }
}

export function SecureImage({
  src,
  alt,
  className,
  fallback,
}: {
  src?: string | null
  alt: string
  className?: string
  fallback?: React.ReactNode
}) {
  const { fullUrl, displaySrc, failed, setFailed } = useAuthorizedBlobUrl(src)
  if (!fullUrl || failed) {
    return <>{fallback ?? null}</>
  }
  if (!displaySrc) {
    return <div className={`${className || ''} animate-pulse bg-white/10`} aria-label={alt} />
  }
  return <img src={displaySrc} alt={alt} className={className} onError={() => setFailed(true)} />
}

export function SecureVideo({
  src,
  className,
  fallback,
}: {
  src?: string | null
  className?: string
  fallback?: React.ReactNode
}) {
  const { fullUrl, displaySrc, failed, setFailed } = useAuthorizedBlobUrl(src, 'video/mp4')
  if (!fullUrl || failed) {
    return <>{fallback ?? null}</>
  }
  if (!displaySrc) {
    return <div className={`${className || ''} animate-pulse bg-white/10`} />
  }
  return <video src={displaySrc} controls playsInline preload="metadata" className={className} onError={() => setFailed(true)} />
}
