// Device copy of photos this account already received. It never grants access:
// a cached photo is shown only while the app is visible and online, and the
// server is asked again at the same moment. Remove on logout, account or family
// change, deletion, denial and replacement.
const DB_NAME = 'koko-photo-cache-v1'
const STORE = 'photos'
const MAX_BYTES = 81920
const VALIDATOR = /^[a-f0-9]{64}$/

export type CachedPhoto = { validator: string; revision: string | null; shared: boolean; bytes: ArrayBuffer }

let opening: Promise<IDBDatabase> | undefined
// Bumped by every delete/clear so a slower write cannot bring a removed photo back.
let generation = 0

export function photoCacheKey(user: string, family: string, kind: string, id: string, editor: boolean) {
  return `${photoCachePrefix(user, family)}${kind}|${id}|${editor ? 'e' : 'v'}`
}

export function photoCachePrefix(user: string, family: string) {
  return `${user}|${family}|`
}

function open() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Unavailable'))
  if (opening) return opening
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE) }
    request.onsuccess = () => {
      const db = request.result
      const reset = () => { if (opening === promise) opening = undefined }
      // Let logout delete the database across tabs, and recover if WebKit closes an idle handle.
      db.onversionchange = () => { db.close(); reset() }
      db.onclose = reset
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Blocked'))
  }).catch((error) => { if (opening === promise) opening = undefined; throw error })
  opening = promise
  return promise
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void) {
  const db = await open()
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

// IndexedDB may return a buffer from another realm, where `instanceof` fails.
const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === '[object ArrayBuffer]'

function valid(value: unknown): value is CachedPhoto {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<CachedPhoto>
  return typeof row.validator === 'string' && VALIDATOR.test(row.validator) &&
    (row.revision === null || typeof row.revision === 'string') && typeof row.shared === 'boolean' &&
    isArrayBuffer(row.bytes) && row.bytes.byteLength >= 4 && row.bytes.byteLength <= MAX_BYTES
}

export async function readCachedPhoto(key: string): Promise<CachedPhoto | null> {
  try {
    const row = await run<unknown>('readonly', store => store.get(key))
    if (valid(row)) return row
    if (row !== undefined) await deleteCachedPhotos([key])
  } catch { /* A missing cache only means a normal network load. */ }
  return null
}

export async function writeCachedPhoto(key: string, photo: Omit<CachedPhoto, 'bytes'>, blob: Blob) {
  const started = generation
  try {
    // Read bytes before opening the transaction; WebKit can auto-commit across awaits.
    const bytes = await blob.arrayBuffer()
    const row = { ...photo, bytes }
    if (!valid(row) || started !== generation) return
    await run('readwrite', store => { if (started === generation) store.put(row, key) })
  } catch { /* Caching is optional. */ }
}

export async function deleteCachedPhotos(keys: string[]) {
  generation++
  try {
    await run('readwrite', store => { for (const key of keys) store.delete(key) })
  } catch { /* Nothing stored or storage unavailable. */ }
}

/** Remove every photo saved for another account or family on this device. */
export async function prunePhotoCache(keepPrefix: string) {
  generation++
  try {
    await run('readwrite', store => {
      const cursor = store.openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        if (typeof row.key !== 'string' || !row.key.startsWith(keepPrefix)) row.delete()
        row.continue()
      }
    })
  } catch { /* Retried on the next app start. */ }
}

/** Logout requirement: resolves only after the whole device copy is gone. */
export async function clearPhotoCache(timeoutMs = 3000) {
  generation++
  const db = await opening?.catch(() => undefined)
  db?.close()
  opening = undefined
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Photo cache clear timed out')), timeoutMs)
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => { clearTimeout(timer); resolve() }
    request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error('Photo cache clear failed')) }
  })
}
