import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const PHOTO_BUCKET = 'koko-photos-v1'
export const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

export function photoPath(id: string) {
  if (!UUID.test(id)) throw new Error('Invalid object version')
  return `v1/${id}.jpg`
}

// The pinned SDK forwards bucket metadata. Versioning must never be turned
// on for this dedicated bucket; old Storage releases omit the status entirely.
export async function bucketReady(client = supabaseAdmin) {
  const { data, error } = await client.storage.getBucket(PHOTO_BUCKET)
  if (error || !data || data.id !== PHOTO_BUCKET || data.public !== false ||
      data.file_size_limit !== 81920 || data.allowed_mime_types?.length !== 1 ||
      data.allowed_mime_types[0] !== 'image/jpeg') return false
  const metadata = data as unknown as Record<string, unknown>
  return ['versioning_status','versioningStatus','versioning'].every(key =>
    metadata[key] === undefined || metadata[key] === 'DISABLED' || metadata[key] === false)
}

async function absent(client: typeof supabaseAdmin, path: string) {
  try {
    const { data, error } = await client.storage.from(PHOTO_BUCKET).exists(path)
    // exists() also returns false on 400; that is not proof of absence.
    return data === false && !!error && 'status' in error && error.status === 404
  } catch {
    return false
  }
}

// Only the worker's DB claim determines object keys. Unknown Storage outcomes
// leave the lease in place for retry, never attempt a SQL object deletion.
export async function cleanupPhotos() {
  // One deadline for the entire drain, including RPCs, SDK retries and response
  // bodies. Never change the singleton used by unrelated requests.
  const deadline = AbortSignal.timeout(7500)
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: (url, options) => fetch(url, {
          ...options, cache: 'no-store',
          signal: options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline,
        }),
      },
    })
  const { data: files, error } = await client.rpc('photo_cleanup', { p_done: [] })
  if (error || !files || files.length > 32) throw new Error('Photo queue unavailable')
  if (files.length === 0) return 0
  if (!await bucketReady(client)) throw new Error('Bucket not ready')
  const result = await client.storage.from(PHOTO_BUCKET).remove(files.map(photoPath))
  if (result.error) throw new Error('Photo cleanup incomplete')
  const removed = new Set((result.data ?? []).filter(item =>
    !item.bucket_id || item.bucket_id === PHOTO_BUCKET).map(item => item.name))
  const confirmed = files.filter(id => removed.has(photoPath(id)))
  const unknown = files.filter(id => !removed.has(photoPath(id)))
  for (let i = 0; i < unknown.length; i += 4) {
    deadline.throwIfAborted()
    const batch = unknown.slice(i, i + 4)
    const absentNow = await Promise.all(batch.map(id => absent(client, photoPath(id))))
    confirmed.push(...batch.filter((_, index) => absentNow[index]))
  }
  if (!confirmed.length || !await bucketReady(client)) throw new Error('Unconfirmed cleanup')
  const ack = await client.rpc('photo_cleanup', { p_done: confirmed })
  if (ack.error) throw new Error('Photo cleanup acknowledgement failed')
  if (confirmed.length !== files.length) throw new Error('Partial cleanup')
  return confirmed.length
}

