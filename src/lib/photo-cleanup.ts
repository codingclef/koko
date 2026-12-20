import { PHOTO_BUCKET_ID, PHOTO_RELEASE_READY } from '@/lib/photo-cleanup-safety.mjs'
import { createPhotoClient, PHOTO_UUID, photoStorage } from '@/lib/photo-storage'

export type StorageLogRow = {
  event_message?: unknown
  source?: unknown
  timestamp?: unknown
  log_attributes?: Record<string, unknown> | null
}

export type PhotoCleanupResult = {
  checked: number
  requested: number
  purged: number
  pending: number
}

const SUPABASE_HOST_RE = /^([a-z0-9-]+)\.supabase\.co$/i

export function extractSupabaseProjectRef(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null
  try {
    const match = new URL(supabaseUrl).hostname.match(SUPABASE_HOST_RE)
    return match ? match[1] : null
  } catch {
    return null
  }
}

function parseJsonRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Verifies that Supabase Storage logs contain BOTH:
 * 1. An ObjectRemoved:Delete lifecycle event for the exact object path, AND
 * 2. A COMPLETED webhook event for the exact same object (and matching sbReqId when present).
 */
export function hasVerifiedStorageDeletion(
  rows: readonly StorageLogRow[],
  projectRef: string,
  objectId: string,
): boolean {
  if (!projectRef || !PHOTO_UUID.test(objectId)) return false
  const objectName = `v1/${objectId}.jpg`
  const objectPath = `${projectRef}/${PHOTO_BUCKET_ID}/${objectName}`
  const expectedLifecyclePrefix = `[Lifecycle]: ObjectRemoved:Delete ${objectPath}`
  const expectedCompletedMessage = `[Webhook]: ObjectRemoved:Delete ${objectPath} - COMPLETED`

  const lifecycleReqIds = new Set<string>()
  let hasLifecycle = false

  for (const row of rows) {
    if (row.source && row.source !== 'storage_logs') continue
    const msg = typeof row.event_message === 'string' ? row.event_message : ''
    const attrs = row.log_attributes && typeof row.log_attributes === 'object' ? row.log_attributes : null
    if (
      msg === expectedLifecyclePrefix &&
      attrs?.event === 'ObjectRemoved:Delete' &&
      attrs?.objectPath === objectPath
    ) {
      hasLifecycle = true
      if (typeof attrs.sbReqId === 'string' && attrs.sbReqId.length > 0) {
        lifecycleReqIds.add(attrs.sbReqId)
      }
    }
  }

  if (!hasLifecycle) return false

  for (const row of rows) {
    if (row.source && row.source !== 'storage_logs') continue
    const msg = typeof row.event_message === 'string' ? row.event_message : ''
    const attrs = row.log_attributes && typeof row.log_attributes === 'object' ? row.log_attributes : null
    if (
      msg !== expectedCompletedMessage ||
      attrs?.event !== 'Webhook' ||
      attrs?.objectPath !== objectPath
    ) {
      continue
    }
    const outer = parseJsonRecord(attrs.payload)
    const event = outer?.event && typeof outer.event === 'object'
      ? (outer.event as Record<string, unknown>)
      : null
    const inner = event?.payload && typeof event.payload === 'object'
      ? (event.payload as Record<string, unknown>)
      : null
    if (
      event?.type !== 'ObjectRemoved:Delete' ||
      inner?.bucketId !== PHOTO_BUCKET_ID ||
      inner?.name !== objectName
    ) {
      continue
    }
    const completedReqId = typeof inner.sbReqId === 'string' ? inner.sbReqId : null
    if (lifecycleReqIds.size > 0 && (!completedReqId || !lifecycleReqIds.has(completedReqId))) {
      continue
    }
    return true
  }

  return false
}

async function queryStorageDeletionLogs(
  projectRef: string,
  token: string,
  objectId: string,
  sinceIso: string,
  untilIso: string,
  signal: AbortSignal,
): Promise<StorageLogRow[]> {
  if (!PHOTO_UUID.test(objectId)) return []
  const objectPath = `${projectRef}/${PHOTO_BUCKET_ID}/v1/${objectId}.jpg`
  const sql = `select timestamp, source, event_message, log_attributes from logs where source = 'storage_logs' and event_message like '%${objectPath}%' order by timestamp asc limit 20`
  const url = new URL(`https://api.supabase.com/v1/projects/${projectRef}/analytics/endpoints/logs`)
  url.searchParams.set('sql', sql)
  url.searchParams.set('iso_timestamp_start', sinceIso)
  url.searchParams.set('iso_timestamp_end', untilIso)

  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!res.ok) return []
  const body = (await res.json()) as { result?: unknown; data?: unknown } | unknown[]
  const rows = Array.isArray(body) ? body : (body?.result ?? body?.data)
  return Array.isArray(rows) ? (rows as StorageLogRow[]) : []
}

export async function cleanupRetiredPhotos(
  signal: AbortSignal,
  limit = 20,
): Promise<PhotoCleanupResult> {
  if (!PHOTO_RELEASE_READY || process.env.KOKO_PHOTOS_ENABLED !== '1') {
    return { checked: 0, requested: 0, purged: 0, pending: 0 }
  }
  const token = process.env.KOKO_PHOTO_LOG_READ_TOKEN?.trim()
  const projectRef = extractSupabaseProjectRef(process.env.NEXT_PUBLIC_SUPABASE_URL)
  if (!token || !projectRef) {
    throw new Error('Photo cleanup log verification is not configured')
  }

  const client = createPhotoClient(signal)
  const storage = photoStorage(client)
  const enrollment = await storage.enrollment()
  if (!enrollment) {
    throw new Error('Private photo bucket enrollment is not active')
  }

  const { data: candidates, error } = await client.rpc('photo_v3_cleanup_candidates', { p_limit: limit })
  if (error || !Array.isArray(candidates)) {
    throw new Error('Failed to load retired photo cleanup candidates')
  }

  let requested = 0
  let purged = 0
  let pending = 0
  const bucket = client.storage.from(PHOTO_BUCKET_ID)

  for (const row of candidates) {
    if (signal.aborted || !PHOTO_UUID.test(row.id)) {
      pending++
      continue
    }
    const objectName = `v1/${row.id}.jpg`
    const { error: removeError } = await bucket.remove([objectName])
    if (removeError) {
      pending++
      continue
    }
    requested++

    const startMs = Math.max(0, Date.parse(row.reserved_at) - 60_000)
    const sinceIso = Number.isFinite(startMs)
      ? new Date(startMs).toISOString()
      : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const untilIso = new Date(Date.now() + 60_000).toISOString()

    const logs = await queryStorageDeletionLogs(projectRef, token, row.id, sinceIso, untilIso, signal)
    if (hasVerifiedStorageDeletion(logs, projectRef, row.id)) {
      const { data: marked, error: markError } = await client.rpc('photo_v3_mark_purged', { p_object: row.id })
      if (!markError && marked) {
        purged++
        continue
      }
    }
    pending++
  }

  return { checked: candidates.length, requested, purged, pending }
}
