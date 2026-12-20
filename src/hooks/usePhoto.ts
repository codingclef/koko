'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { createPhotoReadLease, PHOTO_RECHECK_MS } from '@/lib/photo-access-lease.mjs'

export type PhotoTarget = { kind: 'cover' | 'profile'; id: string; tab: 'settings' | 'calendar' }
type Viewer = { family: string; user: string }
type Snapshot = { revision: string | null; shared: boolean; validator: string | null; blob: Blob | null }
type CacheEntry = {
  controller: AbortController; pending: Promise<Snapshot>; refs: number; timer?: number
  lease: ReturnType<typeof createPhotoReadLease>; drops: Set<() => void>
}
export type PhotoReadScope = Viewer & { visible: boolean; tab: string; cache: Map<string,CacheEntry>; refresh: (announce: boolean) => void }
export const Photos = createContext<PhotoReadScope | null>(null)

function closeEntry(entry: CacheEntry) {
  if (entry.controller.signal.aborted) return
  entry.controller.abort()
  entry.lease.close()
  window.clearTimeout(entry.timer)
  for (const drop of entry.drops) drop()
  entry.drops.clear()
}

export function closePhotoScope(scope: PhotoReadScope) {
  for (const entry of scope.cache.values()) closeEntry(entry)
  scope.cache.clear()
}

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

// Realtime messages only trigger revalidation; the hard local deadline is independent.
function renew(scope: PhotoReadScope, url: string, entry: CacheEntry, validator: string, previousStart: number) {
  if (entry.controller.signal.aborted) return
  entry.timer = window.setTimeout(async () => {
    if (entry.controller.signal.aborted) return
    const startedAt = performance.now()
    if (!entry.lease.current()) {
      closeEntry(entry)
      return
    }
    try {
      const response = await request(scope, url, { method: 'HEAD', signal: entry.controller.signal })
      if (entry.controller.signal.aborted) return
      const currentValidator = response.headers.get('x-photo-validator')
      if (response.status !== 204 || !currentValidator || currentValidator !== validator) {
        closeEntry(entry)
        // Retry only on positive, scoped metadata for a new revision; a denied/missing
        // or unknown read stays blank until normal focus, realtime or manual retry.
        if (response.status === 204 && currentValidator && scope.cache.get(url) === entry)
          scope.refresh(false)
      } else if (entry.lease.acceptStartedAt(startedAt)) {
        renew(scope, url, entry, validator, startedAt)
      }
    } catch {
      closeEntry(entry)
    }
  }, Math.max(0, previousStart + PHOTO_RECHECK_MS - performance.now()))
}

export function usePhoto({ tab, kind, id }: PhotoTarget, editor = false) {
  const current = useContext(Photos)
  const scope = current?.visible && current.tab === tab ? current : null
  const url = scope ? '/api/photos?' + new URLSearchParams({ family: scope.family, kind, id, ...(editor ? { editor: '1' } : {}) }) : ''
  const [state, setState] = useState<{
    url: string; scope: PhotoReadScope; entry?: CacheEntry; src?: string; revision?: string | null; shared?: boolean; error?: boolean
  }>()
  useEffect(() => {
    if (!scope || document.hidden || navigator.onLine === false) return
    let entry = scope.cache.get(url)
    if (!entry) {
      const controller = new AbortController()
      const startedAt = performance.now()
      const lease = createPhotoReadLease(() => performance.now(),
        (callback: () => void, delay: number) => window.setTimeout(callback, delay),
        (timer: number) => window.clearTimeout(timer), () => closeEntry(created))
      const created: CacheEntry = { controller, refs: 0, pending: read(scope, url, controller.signal), lease, drops: new Set() }
      entry = created
      created.pending.then(({ blob, validator }) => {
        if (!controller.signal.aborted && blob && validator && lease.acceptStartedAt(startedAt)) {
          renew(scope, url, created, validator, startedAt)
        }
      }).catch(() => {})
      scope.cache.set(url, entry)
    }
    const used = entry
    used.refs++
    let active = true
    let src: string | undefined
    const drop = () => {
      if (src) URL.revokeObjectURL(src)
      src = undefined
      if (active) setState(prior => prior?.entry === used ? undefined : prior)
    }
    used.drops.add(drop)
    used.pending.then(({ blob, revision, shared }) => {
      if (!active || used.controller.signal.aborted || (blob && !used.lease.current())) return
      if (blob) src = URL.createObjectURL(blob)
      setState({ url, scope, entry: used, src, revision, shared })
    }).catch(() => {
      if (active && !used.controller.signal.aborted) setState({ url, scope, entry: used, error: true })
    })
    return () => {
      active = false
      drop()
      used.drops.delete(drop)
      if (--used.refs === 0) {
        closeEntry(used)
        if (scope.cache.get(url) === used) scope.cache.delete(url)
      }
    }
  }, [scope, url])
  const snapshot = state && state.scope === scope && state.url === url &&
    !state.entry?.controller.signal.aborted &&
    (!state.src || state.entry?.lease.current()) ? state : undefined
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
  return { ...snapshot, write, reload: () => scope?.refresh(false), enabled: Boolean(scope),
    editorKey: scope ? `${scope.user}:${scope.family}:${tab}:${id}` : undefined }
}
