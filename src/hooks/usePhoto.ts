'use client'

import { createContext, useContext, useEffect, useState } from 'react'

export type PhotoTarget = { kind: 'cover' | 'profile'; id: string; tab: 'settings' | 'calendar' }
type Viewer = { family: string; user: string }
type Snapshot = { revision: string | null; shared: boolean; validator: string | null; blob: Blob | null }
type CacheEntry = { controller: AbortController; pending: Promise<Snapshot>; refs: number; timer?: number }
type Scope = Viewer & { visible: boolean; tab: string; cache: Map<string,CacheEntry>; refresh: (announce: boolean) => void }
export const Photos = createContext<Scope | null>(null)

async function request(scope: Viewer, url: string, init?: RequestInit) {
  const { getAuthHeaders } = await import('@/lib/api-client')
  return fetch(url, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { ...await getAuthHeaders(), ...init?.headers, 'x-photo-viewer': scope.user } })
}

async function read(scope: Viewer, url: string, signal: AbortSignal): Promise<Snapshot> {
  const response = await request(scope, url, { signal })
  if (response.status === 404) return { revision: null, shared: false, blob: null, validator: null }
  if (!response.ok) throw new Error('Unavailable')
  const blob = response.status === 200 ? await response.blob() : null
  if (blob && (blob.type !== 'image/jpeg' || blob.size > 81920)) throw new Error('Invalid')
  const validator = response.headers.get('x-photo-validator')
  if (blob && !validator) throw new Error('Missing lease')
  return { validator, revision: response.headers.get('x-photo-revision'),
    shared: response.headers.get('x-photo-shared') === '1', blob }
}

// Photo broadcasts are hints. A currently visible photo must independently
// renew its permission, including when a family changes elsewhere. Deduplicate
// per resource; do not download the image again on an unchanged HEAD.
function renew(scope: Scope, url: string, entry: CacheEntry, validator: string) {
  if (entry.controller.signal.aborted) return
  entry.timer = window.setTimeout(async () => {
    if (entry.controller.signal.aborted) return
    const watchdog = window.setTimeout(() => {
      if (entry.controller.signal.aborted) return
      entry.controller.abort()
      scope.refresh(false)
    }, 5000)
    try {
      const response = await request(scope, url, { method: 'HEAD', signal: entry.controller.signal })
      if (entry.controller.signal.aborted) return
      if (response.status !== 204 || response.headers.get('x-photo-validator') !== validator) {
        scope.refresh(false)
      } else {
        renew(scope, url, entry, validator)
      }
    } catch {
      if (!entry.controller.signal.aborted) scope.refresh(false)
    } finally {
      window.clearTimeout(watchdog)
    }
  }, 45000)
}

export function usePhoto({ tab, kind, id }: PhotoTarget) {
  const current = useContext(Photos)
  const scope = current?.visible && current.tab === tab ? current : null
  const url = scope ? '/api/photos?' + new URLSearchParams({ family: scope.family, kind, id }) : ''
  const [state, setState] = useState<{
    url: string; scope: Scope; src?: string; revision?: string | null; shared?: boolean; error?: boolean
  }>()
  useEffect(() => {
    if (!scope || document.hidden || navigator.onLine === false) return
    let entry = scope.cache.get(url)
    if (!entry) {
      const controller = new AbortController()
      entry = { controller, refs: 0, pending: read(scope, url, controller.signal) }
      const lease = entry
      lease.pending.then(({ blob, validator }) => {
        if (blob && validator) renew(scope, url, lease, validator)
      }).catch(() => {})
      scope.cache.set(url, entry)
    }
    entry.refs++
    let active = true
    let src: string | undefined
    entry.pending.then(({ blob, revision, shared }) => {
      if (!active) return
      if (blob) src = URL.createObjectURL(blob)
      setState({ url, scope, src, revision, shared })
    }).catch(() => {
      if (active) setState({ url, scope, error: true })
    })
    return () => {
      active = false
      if (src) URL.revokeObjectURL(src)
      if (--entry.refs === 0) {
        entry.controller.abort()
        window.clearTimeout(entry.timer)
        scope.cache.delete(url)
      }
    }
  }, [scope, url])
  const snapshot = state && state.scope === scope && state.url === url ? state : undefined
  const write = async (revision: string, value: boolean | Blob | null) => {
    if (!scope) throw new Error('Inactive')
    const upload = value instanceof Blob
    const response = await request(scope, url, {
      method: upload ? 'PUT' : value === null ? 'DELETE' : 'PATCH',
      headers: { 'x-photo-revision': revision,
        ...(upload ? { 'Content-Type': 'image/jpeg' } : { 'x-photo-share': value ? '1' : '0' }) },
      body: upload ? value : null,
    })
    if (!response.ok) {
      if ([401,404,409].includes(response.status)) scope.refresh(false)
      throw new Error(String(response.status))
    }
    scope.refresh(true)
  }
  return { ...snapshot, write, reload: () => scope?.refresh(false), enabled: current?.tab === tab }
}

