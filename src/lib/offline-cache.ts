import type { Calendar, CalendarEvent } from '@/lib/calendar'
import type { ReminderGroup, ReminderItem, ReminderList, ReminderListWithPreview } from '@/lib/reminder-lists'
import { isDeviceLogoutPending } from '@/lib/device-logout-state'

const REVOKED_PG_CODES = new Set(['42501', 'PGRST301', 'PGRST302', 'PGRST303'])

/** Returns true when an error indicates revoked access, expired auth, or missing session. */
export function isAccessRevokedError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof Error && error.message === 'No active session') {
    return true
  }
  if (typeof error === 'object') {
    if ('status' in error) {
      const status = (error as { status?: unknown }).status
      if (status === 401 || status === 403) return true
    }
    if ('code' in error) {
      const code = (error as { code?: unknown }).code
      if (typeof code === 'string' && REVOKED_PG_CODES.has(code)) return true
    }
  }
  return false
}

// Device-local read-only snapshot for offline PWA viewing.
// Scoped by userId|familyId, bounded by a 7-day TTL, pruned on account/family change,
// and wiped unconditionally on device logout or server access revocation (401/403).
const DB_NAME = 'koko-offline-read-v1'
const STORE = 'snapshots'
export const OFFLINE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_EVENT_RANGES = 12
const MAX_REMINDER_DETAILS = 20

interface StoredEnvelope<T> {
  savedAt: number
  data: T
}

export interface OfflineBootstrapSnapshot {
  familyId: string
  appRole: 'admin' | 'member'
  calendars: Calendar[]
  savedAt: number
}

export interface OfflineEventsSnapshot {
  events: CalendarEvent[]
  savedAt: number
}

export interface OfflineReminderListsSnapshot {
  lists: ReminderListWithPreview[]
  groups: ReminderGroup[]
  savedAt: number
}

export interface OfflineReminderDetailSnapshot {
  list: ReminderList
  items: ReminderItem[]
  savedAt: number
}

let opening: Promise<IDBDatabase> | undefined
// Incremented on every clear/prune so an in-flight write cannot resurrect removed data.
let generation = 0

function bootstrapKey(userId: string) {
  return `bootstrap|${userId}`
}

function scopePrefix(userId: string, familyId: string) {
  return `scope|${userId}|${familyId}|`
}

function eventsRangePrefix(userId: string, familyId: string) {
  return `${scopePrefix(userId, familyId)}events|`
}

function eventsRangeKey(userId: string, familyId: string, rangeKey: string) {
  return `${eventsRangePrefix(userId, familyId)}${rangeKey}`
}

function reminderListsKey(userId: string, familyId: string) {
  return `${scopePrefix(userId, familyId)}reminder-lists`
}

function reminderDetailPrefix(userId: string, familyId: string) {
  return `${scopePrefix(userId, familyId)}reminder-detail|`
}

function reminderDetailKey(userId: string, familyId: string, listId: string) {
  return `${reminderDetailPrefix(userId, familyId)}${listId}`
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'))
  if (opening) return opening
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE)
      }
    }
    request.onsuccess = () => {
      const db = request.result
      const reset = () => { if (opening === promise) opening = undefined }
      db.onversionchange = () => { db.close(); reset() }
      db.onclose = reset
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Offline cache blocked'))
  }).catch((error) => {
    if (opening === promise) opening = undefined
    throw error
  })
  opening = promise
  return promise
}

async function runTx<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void) {
  const db = await openDb()
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

function isFreshEnvelope<T>(value: unknown, now = Date.now()): value is StoredEnvelope<T> {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<StoredEnvelope<T>>
  return (
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt) &&
    candidate.savedAt <= now + 60_000 &&
    now - candidate.savedAt <= OFFLINE_CACHE_TTL_MS &&
    'data' in candidate
  )
}

async function readEnvelope<T>(key: string, now = Date.now()): Promise<StoredEnvelope<T> | null> {
  if (isDeviceLogoutPending()) return null
  try {
    const row = await runTx<unknown>('readonly', (store) => store.get(key))
    if (isFreshEnvelope<T>(row, now)) return row
    if (row !== undefined) {
      await runTx('readwrite', (store) => { store.delete(key) }).catch(() => {})
    }
  } catch {
    // Missing or unreadable cache simply falls back to normal online/error state.
  }
  return null
}

async function writeEnvelope<T>(key: string, data: T, prefixToTrim?: string, maxEntries?: number, now = Date.now()) {
  if (isDeviceLogoutPending()) return
  const started = generation
  const envelope: StoredEnvelope<T> = { savedAt: now, data }
  try {
    await runTx('readwrite', (store) => {
      if (started !== generation || isDeviceLogoutPending()) return
      store.put(envelope, key)
    })
    if (prefixToTrim && maxEntries && started === generation) {
      await trimPrefixEntries(prefixToTrim, maxEntries, started)
    }
  } catch {
    // Offline caching is best-effort and must never break normal app flows.
  }
}

async function trimPrefixEntries(prefix: string, maxEntries: number, expectedGeneration: number) {
  const matching: Array<{ key: string; savedAt: number }> = []
  await runTx('readonly', (store) => {
    const cursorReq = store.openCursor()
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (!cursor) return
      if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
        const val = cursor.value as Partial<StoredEnvelope<unknown>> | undefined
        matching.push({ key: cursor.key, savedAt: typeof val?.savedAt === 'number' ? val.savedAt : 0 })
      }
      cursor.continue()
    }
  })

  if (matching.length <= maxEntries || expectedGeneration !== generation) return
  matching.sort((a, b) => a.savedAt - b.savedAt)
  const keysToDelete = matching.slice(0, matching.length - maxEntries).map((item) => item.key)
  await runTx('readwrite', (store) => {
    if (expectedGeneration !== generation) return
    for (const key of keysToDelete) store.delete(key)
  })
}

export async function readOfflineBootstrap(userId: string, now = Date.now()): Promise<OfflineBootstrapSnapshot | null> {
  const env = await readEnvelope<{ familyId: string; appRole: 'admin' | 'member'; calendars: Calendar[] }>(
    bootstrapKey(userId),
    now
  )
  if (!env || !env.data?.familyId || !Array.isArray(env.data.calendars)) return null
  return {
    familyId: env.data.familyId,
    appRole: env.data.appRole === 'admin' ? 'admin' : 'member',
    calendars: env.data.calendars,
    savedAt: env.savedAt,
  }
}

export async function writeOfflineBootstrap(
  userId: string,
  snapshot: { familyId: string; appRole: 'admin' | 'member'; calendars: Calendar[] },
  now = Date.now()
): Promise<void> {
  await writeEnvelope(bootstrapKey(userId), snapshot, undefined, undefined, now)
}

/** Prune stale account/family entries first, then persist the current bootstrap snapshot. */
export async function saveOfflineBootstrapAndPrune(
  userId: string,
  snapshot: { familyId: string; appRole: 'admin' | 'member'; calendars: Calendar[] },
  now = Date.now()
): Promise<void> {
  await pruneOfflineCache(userId, snapshot.familyId)
  await writeOfflineBootstrap(userId, snapshot, now)
}

export async function readOfflineEventsRange(
  userId: string,
  familyId: string,
  rangeKey: string,
  now = Date.now()
): Promise<OfflineEventsSnapshot | null> {
  const env = await readEnvelope<CalendarEvent[]>(eventsRangeKey(userId, familyId, rangeKey), now)
  if (!env || !Array.isArray(env.data)) return null
  return { events: env.data, savedAt: env.savedAt }
}

export async function writeOfflineEventsRange(
  userId: string,
  familyId: string,
  rangeKey: string,
  events: CalendarEvent[],
  now = Date.now()
): Promise<void> {
  await writeEnvelope(
    eventsRangeKey(userId, familyId, rangeKey),
    events,
    eventsRangePrefix(userId, familyId),
    MAX_EVENT_RANGES,
    now
  )
}

export async function readOfflineReminderLists(
  userId: string,
  familyId: string,
  now = Date.now()
): Promise<OfflineReminderListsSnapshot | null> {
  const env = await readEnvelope<{ lists: ReminderListWithPreview[]; groups: ReminderGroup[] }>(
    reminderListsKey(userId, familyId),
    now
  )
  if (!env || !Array.isArray(env.data?.lists) || !Array.isArray(env.data?.groups)) return null
  return { lists: env.data.lists, groups: env.data.groups, savedAt: env.savedAt }
}

export async function writeOfflineReminderLists(
  userId: string,
  familyId: string,
  data: { lists: ReminderListWithPreview[]; groups: ReminderGroup[] },
  now = Date.now()
): Promise<void> {
  await writeEnvelope(reminderListsKey(userId, familyId), data, undefined, undefined, now)
}

export async function readOfflineReminderDetail(
  userId: string,
  familyId: string,
  listId: string,
  now = Date.now()
): Promise<OfflineReminderDetailSnapshot | null> {
  const env = await readEnvelope<{ list: ReminderList; items: ReminderItem[] }>(
    reminderDetailKey(userId, familyId, listId),
    now
  )
  if (!env || !env.data?.list || !Array.isArray(env.data?.items)) return null
  return { list: env.data.list, items: env.data.items, savedAt: env.savedAt }
}

export async function writeOfflineReminderDetail(
  userId: string,
  familyId: string,
  listId: string,
  data: { list: ReminderList; items: ReminderItem[] },
  now = Date.now()
): Promise<void> {
  await writeEnvelope(
    reminderDetailKey(userId, familyId, listId),
    data,
    reminderDetailPrefix(userId, familyId),
    MAX_REMINDER_DETAILS,
    now
  )
}

/** Remove every cached record belonging to another account or family on this device. */
export async function pruneOfflineCache(userId: string, familyId: string | null): Promise<void> {
  generation++
  const keepBootstrap = bootstrapKey(userId)
  const keepScope = familyId ? scopePrefix(userId, familyId) : null
  try {
    await runTx('readwrite', (store) => {
      const cursorReq = store.openCursor()
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor) return
        const key = cursor.key
        const keep =
          typeof key === 'string' &&
          (key === keepBootstrap || (keepScope !== null && key.startsWith(keepScope)))
        if (!keep) cursor.delete()
        cursor.continue()
      }
    })
  } catch {
    // Retried on the next app start.
  }
}

/** Logout & revocation requirement: resolves only after the whole device copy is gone. */
export async function clearOfflineCache(timeoutMs = 3000): Promise<void> {
  generation++
  const db = await opening?.catch(() => undefined)
  db?.close()
  opening = undefined
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Offline cache clear timed out')), timeoutMs)
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => { clearTimeout(timer); resolve() }
    request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error('Offline cache clear failed')) }
    // Do not reject on `onblocked`: other tabs close asynchronously via `onversionchange`;
    // `timeoutMs` bounds the wait if another tab fails to close.
  })
}

export async function registerOfflineServiceWorker(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || isDeviceLogoutPending()) return
  try {
    await navigator.serviceWorker.register('/sw.js')
  } catch {
    // Service worker registration is best-effort.
  }
}
