import axios from 'axios'
import { useEffect, useState } from 'react'
import { API_ORIGIN, getToken } from '../lib/api'

const blobCache = new Map<string, string>()

function resolveUrl(src: string): string {
  if (!src) return ''
  if (src.startsWith('blob:') || src.startsWith('data:') || src.startsWith('http://') || src.startsWith('https://')) {
    return src
  }
  return `${API_ORIGIN}${src.startsWith('/') ? '' : '/'}${src}`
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
        timeout: 15000,
      })
      .then(({ data }) => {
        if (!active) return
        if (!data || data.size === 0) {
          setFailed(true)
          return
        }
        const objUrl = URL.createObjectURL(data)
        blobCache.set(fullUrl, objUrl)
        setDisplaySrc(objUrl)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [fullUrl, isDirect])

  if (!fullUrl || failed) {
    return <>{fallback ?? null}</>
  }
  if (!displaySrc) {
    return <div className={`${className || ''} animate-pulse bg-white/10`} aria-label={alt} />
  }
  return <img src={displaySrc} alt={alt} className={className} onError={() => setFailed(true)} />
}
