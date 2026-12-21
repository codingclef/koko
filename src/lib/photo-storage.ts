import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { isVerifiedPrivatePhotoBucket, MAX_PRIVATE_PHOTO_BYTES, PHOTO_BUCKET_ID } from '@/lib/photo-cleanup-safety.mjs'
import { PHOTO_PRIVATE_HEADERS } from '@/lib/photo-r3-read-proxy.mjs'
import type { Database } from '@/types/database'

export const PHOTO_UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const JPEG = 'image/jpeg'

export function createPhotoClient(signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, {
      ...options, cache: 'no-store', redirect: 'error',
      signal: options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline,
    }) },
  })
}

export function photoStorage(client: ReturnType<typeof createPhotoClient>) {
  const bucket = client.storage.from(PHOTO_BUCKET_ID)
  function path(id: string) {
    if (!PHOTO_UUID.test(id)) throw new Error('Invalid photo object')
    return `v1/${id}.jpg`
  }
  async function download(id: string) {
    const { data, error } = await bucket.download(path(id)).asStream()
    if (error || !data) return null
    const bytes = new Uint8Array(MAX_PRIVATE_PHOTO_BYTES)
    const reader = data.getReader()
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (size + value.byteLength > bytes.byteLength) {
          await reader.cancel().catch(() => {})
          return null
        }
        bytes.set(value, size)
        size += value.byteLength
      }
    } finally {
      reader.releaseLock()
    }
    if (size < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[size - 2] !== 255 || bytes[size - 1] !== 217) return null
    return new Blob([bytes.subarray(0, size)], { type: JPEG })
  }
  // DB proof that the object is the active, committed upload for this enrollment.
  async function proveActive(id: string, enrollment: string) {
    const { data, error } = await client.rpc('photo_v3_object_proof', { p_object: id, p_enrollment: enrollment })
    return !error && data?.length === 1 ? data[0] : null
  }
  return {
    async enrollment() {
      const { data, error } = await client.storage.getBucket(PHOTO_BUCKET_ID)
      if (error || !data || !isVerifiedPrivatePhotoBucket(data) || !Number.isFinite(Date.parse(data.created_at))) return null
      const { data: id, error: enrollmentError } = await client.rpc('photo_v3_storage_id', { p_bucket_created_at: data.created_at })
      return !enrollmentError && id && PHOTO_UUID.test(id) ? id : null
    },
    async upload(id: string, bytes: Uint8Array<ArrayBuffer>) {
      const { error } = await bucket.upload(path(id), bytes, { contentType: JPEG, cacheControl: '0', upsert: false })
      return !error
    },
    download,
    proveActive,
    async downloadActive(id: string, enrollment: string) {
      const proof = await proveActive(id, enrollment)
      if (!proof) return null
      const stored = await download(id)
      if (!stored || stored.size !== proof.byte_count ||
          createHash('sha256').update(new Uint8Array(await stored.arrayBuffer())).digest('hex') !== proof.content_sha256) return null
      return stored
    },
  }
}

export function photoResponse(status: number, headers?: Record<string, string>) {
  return new Response(null, { status, headers: { ...PHOTO_PRIVATE_HEADERS, ...headers } })
}
