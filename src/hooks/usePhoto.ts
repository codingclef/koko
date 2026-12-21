'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { createPhotoReadLease, PHOTO_RECHECK_MS } from '@/lib/photo-access-lease.mjs'
import { deleteCachedPhotos, photoCacheKey, readCachedPhoto, writeCachedPhoto } from '@/lib/photo-cache'

export type PhotoTarget = { kind: 'cover' | 'profile'; id: string; tab: 'settings' | 'calendar' }
type Viewer = { family: string; user: string }
type Known = { validator: string; blob: Blob }
type Snapshot = { revision: string | null; shared: boolean; validator: string | null; blob: Blob | null }
type CacheEntry = {
  key: string; relatedKeys: string[]; controller: AbortController; hydrated: Promise<Known | null>; pending: Promise<Snapshot>
  settled: boolean; refs: number; timer?: number
  lease: ReturnType<typeof createPhotoReadLease>; drops: Set<() => void>
}
export type PhotoReadScope = Viewer & { visible: boolean; tab: string; cache: Map<string,CacheEntry>; refresh: (announce: boolean) => void }
export const Photos = createContext<PhotoReadScope | null>(null)

// Object URLs for photos already shown while the app stays visible. They let a
// remounted sheet or tab paint at once while the server is asked again.
type Shown = Known & { url: string; revision: string | null; shared: boolean }
const shown = new Map<string, Shown>()

function show(key: string, photo: Known & { revision: string | null; shared: boolean }) {
  const prior = shown.get(key)
  const url = prior?.validator === photo.validator ? prior.url : URL.createObjectURL(photo.blob)
  shown.set(key, { ...photo, url })
  if (prior && prior.url !== url) URL.revokeObjectURL(prior.url)
}

function forget(key: string) {
  const prior = shown.get(key)
  if (!prior) return
  URL.revokeObjectURL(prior.url)
  shown.delete(key)
}

/** Hide every displayed photo; used when the page is hidden, offline or the account leaves. */
export function clearShownPhotos() {
  for (const { url } of shown.values()) URL.revokeObjectURL(url)
  shown.clear()
}

// `keepShown` is only for remounts and revalidation; denial, expiry and hiding remove the image.
function closeEntry(entry: CacheEntry, keepShown = false) {
  if (entry.controller.signal.aborted) return
  entry.controller.abort()
  entry.lease.close()
  window.clearTimeout(entry.timer)
  if (!keepShown) forget(entry.key)
  for (const drop of entry.drops) drop()
  entry.drops.clear()
}

export function closePhotoScope(scope: PhotoReadScope, keepShown = false) {
  for (const entry of scope.cache.values()) closeEntry(entry, keepShown)
  scope.cache.clear()
}

async function request(scope: Viewer, url: string, init?: RequestInit) {
  const { getAuthHeaders } = await import('@/lib/api-client')
  return fetch(url, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { ...await getAuthHeaders(), ...init?.headers, 'x-photo-viewer': scope.user } })
}

async function read(scope: Viewer, url: string, signal: AbortSignal, known: Known | null): Promise<Snapshot> {
  const response = await request(scope, url, { signal, headers: known ? { 'x-photo-known-validator': known.validator } : undefined })
  if (response.status === 404) return { revision: null, shared: false, blob: null, validator: null }
  if (!response.ok) throw new Error('Unavailable')
  let blob = response.status === 200 ? await response.blob() : null
  if (blob && (blob.type !== 'image/jpeg' || blob.size > 81920)) throw new Error('Invalid')
  const validator = response.headers.get('x-photo-validator')
  if (blob && !validator) throw new Error('Missing lease')
  // 204 with a validator: the server confirmed access to the exact revision we already hold.
  if (response.status === 204 && validator) {
    if (validator !== known?.validator) throw new Error('Stale')
    blob = known.blob
  }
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
        if (response.status === 404 || (response.status === 204 && !currentValidator)) {
          entry.relatedKeys.forEach(forget)
          void deleteCachedPhotos(entry.relatedKeys)
        }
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

function createEntry(scope: PhotoReadScope, url: string, key: string, relatedKeys: string[]) {
  const controller = new AbortController()
  const startedAt = performance.now()
  const lease = createPhotoReadLease(() => performance.now(),
    (callback: () => void, delay: number) => window.setTimeout(callback, delay),
    (timer: number) => window.clearTimeout(timer), () => closeEntry(entry))
  const visible = shown.get(key)
  const hydrated: Promise<Known | null> = (visible ? Promise.resolve(visible) : readCachedPhoto(key).then(cached => {
    if (!cached || controller.signal.aborted) return null
    const blob = new Blob([cached.bytes], { type: 'image/jpeg' })
    // The device copy may paint only under this request's lease, so it cannot outlive a failed check.
    if (!lease.acceptStartedAt(startedAt)) return null
    show(key, { validator: cached.validator, blob, revision: cached.revision, shared: cached.shared })
    return { validator: cached.validator, blob }
  })).catch(() => null)
  const pending = hydrated.then(known => read(scope, url, controller.signal, known)).then(snapshot => {
    entry.settled = true
    if (controller.signal.aborted) return snapshot
    const { blob, validator, revision, shared } = snapshot
    if (blob && validator) {
      const prior = shown.get(key)
      show(key, { validator, blob, revision, shared })
      if (!prior || prior.validator !== validator || prior.revision !== revision || prior.shared !== shared)
        void writeCachedPhoto(key, { validator, revision, shared }, blob)
      if (lease.acceptStartedAt(startedAt)) renew(scope, url, entry, validator, startedAt)
    } else {
      relatedKeys.forEach(forget)
      void deleteCachedPhotos(relatedKeys)
    }
    return snapshot
  }, error => {
    entry.settled = true
    lease.close()
    if (!controller.signal.aborted) forget(key)
    throw error
  })
  const entry: CacheEntry = { key, relatedKeys, controller, hydrated, pending, settled: false, refs: 0, lease, drops: new Set() }
  if (visible) lease.acceptStartedAt(startedAt)
  pending.catch(() => {})
  return entry
}

type HookState = {
  key: string; scope: PhotoReadScope; entry: CacheEntry
  provisional?: boolean; blob?: boolean; revision?: string | null; shared?: boolean; error?: boolean
}

export function usePhoto({ tab, kind, id }: PhotoTarget, editor = false) {
  const current = useContext(Photos)
  const scope = current?.visible && current.tab === tab ? current : null
  const url = scope ? '/api/photos?' + new URLSearchParams({ family: scope.family, kind, id, ...(editor ? { editor: '1' } : {}) }) : ''
  const key = scope ? photoCacheKey(scope.user, scope.family, kind, id, editor) : ''
  const [state, setState] = useState<HookState>()
  useEffect(() => {
    if (!scope || document.hidden || navigator.onLine === false) return
    let entry = scope.cache.get(url)
    if (!entry) {
      const relatedKeys = [true, false].map(edit => photoCacheKey(scope.user, scope.family, kind, id, edit))
      entry = createEntry(scope, url, key, relatedKeys)
      scope.cache.set(url, entry)
    }
    const used = entry
    used.refs++
    let active = true
    const drop = () => {
      if (active) setState(prior => prior?.entry === used ? undefined : prior)
    }
    used.drops.add(drop)
    used.hydrated.then(known => {
      if (active && known && !used.settled && !used.controller.signal.aborted)
        setState(prior => prior?.entry === used ? prior : { key, scope, entry: used, provisional: true })
    })
    used.pending.then(({ blob, revision, shared }) => {
      if (!active || used.controller.signal.aborted) return
      setState({ key, scope, entry: used, blob: Boolean(blob), revision, shared })
    }).catch(() => {
      if (active && !used.controller.signal.aborted) setState({ key, scope, entry: used, error: true })
    })
    return () => {
      active = false
      used.drops.delete(drop)
      if (--used.refs === 0) {
        closeEntry(used, true)
        if (scope.cache.get(url) === used) scope.cache.delete(url)
      }
    }
  }, [scope, url, key, kind, id])
  const live = state && state.scope === scope && state.key === key && !state.entry.controller.signal.aborted ? state : undefined
  const photo = scope && !document.hidden && navigator.onLine !== false ? shown.get(key) : undefined
  let view: { src?: string; revision?: string | null; shared?: boolean; error?: boolean } = {}
  if (live?.error) view = { error: true }
  else if (live && !live.provisional) {
    if (!live.blob) view = { revision: live.revision, shared: live.shared }
    else if (live.entry.lease.current() && photo) view = { src: photo.url, revision: live.revision, shared: live.shared }
  } else if (photo) view = { src: photo.url, revision: photo.revision, shared: photo.shared }
  const write = async (revision: string, value: boolean | Blob | null) => {
    if (!scope) throw new Error('Inactive')
    const upload = value instanceof Blob
    const response = await request(scope, url, {
      method: upload ? 'PUT' : value === null ? 'DELETE' : 'PATCH',
      headers: { 'x-photo-revision': revision,
        ...(upload ? { 'Content-Type': 'image/jpeg' } : { 'x-photo-share': value ? '1' : '0' }) },
      body: upload ? value : null,
    })
    if (response.ok || response.status === 404) {
      // The stored copy is replaced, removed or no longer visible to this account.
      const keys = [true, false].map(edit => photoCacheKey(scope.user, scope.family, kind, id, edit))
      keys.forEach(forget)
      void deleteCachedPhotos(keys)
    }
    if (!response.ok) {
      if ([401,404,409].includes(response.status)) scope.refresh(false)
      throw new Error(String(response.status))
    }
    scope.refresh(true)
  }
  return { ...view, write, reload: () => scope?.refresh(false), enabled: Boolean(scope),
    editorKey: scope ? `${scope.user}:${scope.family}:${tab}:${id}` : undefined }
}
