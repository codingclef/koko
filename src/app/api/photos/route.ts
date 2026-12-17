import { createHash } from 'node:crypto'
import { after, type NextRequest } from 'next/server'
import { getAuthenticatedSessionUser } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { MAX_PHOTO, PhotoRejected, readPhoto, sanitizePhoto } from '@/lib/photo-codec'
import { bucketReady, cleanupPhotos, PHOTO_BUCKET, photoPath, UUID } from '@/lib/photo-storage'

export const runtime = 'nodejs'

const PRIVATE = {
  'Cache-Control': 'private, no-store, max-age=0, no-transform',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  Vary: 'Authorization',
}
const empty = (status: number) => new Response(null, { status, headers: PRIVATE })

type Result = {
  file?: string | null; revision?: string; edit?: boolean; share?: boolean
  error?: string; ok?: boolean
}

async function handle(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_KOKO_PHOTOS !== '1') return empty(404)
  if (req.headers.get('sec-fetch-site') === 'cross-site') return empty(403)
  const actor = await getAuthenticatedSessionUser(req)
  if (!actor?.appRole || !actor.familyId) return empty(401)
  const query = req.nextUrl.searchParams
  const kind = query.get('kind')
  const subject = query.get('id') ?? ''
  if (query.get('family') !== actor.familyId || req.headers.get('x-photo-viewer') !== actor.id ||
      !UUID.test(subject) || (kind !== 'cover' && kind !== 'profile')) return empty(404)

  const expected = req.headers.get('x-photo-revision') ?? ''
  const rpc = async (op: string, file?: string, share?: boolean): Promise<Result> => {
    const { data, error } = await supabaseAdmin.rpc('photo_access', {
      p_actor: actor.id, p_family: actor.familyId!, p_kind: kind, p_subject: subject,
      p_op: op, p_expected: op !== 'read' ? expected : undefined, p_file: file, p_share: share,
    })
    if (error) throw new Error('Access unavailable')
    if (!data) throw new PhotoRejected(404)
    const state = data as Result
    if (state.error) throw new PhotoRejected(state.error === 'limit' ? 429 : 409)
    return state
  }

  const before = await rpc('read')
  if (!before.revision || !UUID.test(before.revision)) return empty(503)
  if (req.method === 'GET' || req.method === 'HEAD') {
    const headers = new Headers(PRIVATE)
    if (before.edit) {
      headers.set('x-photo-revision', before.revision)
      headers.set('x-photo-shared', before.share ? '1' : '0')
    }
    if (!before.file) return new Response(null, { status: 204, headers })
    if (!await bucketReady()) return empty(503)
    headers.set('x-photo-validator', createHash('sha256').update(before.revision).digest('hex'))
    if (req.method === 'HEAD') return new Response(null, { status: 204, headers })
    const { data, error } = await supabaseAdmin.storage.from(PHOTO_BUCKET).download(photoPath(before.file))
    if (error || !data || data.size > MAX_PHOTO || data.type !== 'image/jpeg') return empty(503)
    // A member could have left, sharing could have been revoked or the photo
    // replaced during Storage I/O. Do not forward stale bytes.
    const after = await rpc('read')
    if (after.file !== before.file || after.revision !== before.revision || after.edit !== before.edit)
      return empty(409)
    headers.set('Content-Type', 'image/jpeg')
    return new Response(data, { headers })
  }

  if (!before.edit || !UUID.test(expected)) return empty(404)
  if (before.revision !== expected) return empty(409)
  let changed: Result
  if (req.method === 'PUT') {
    const bytes = await sanitizePhoto(await readPhoto(req))
    if (!await bucketReady()) return empty(503)
    const { file } = await rpc('stage')
    if (!file) return empty(503)
    const { error } = await supabaseAdmin.storage.from(PHOTO_BUCKET).upload(photoPath(file), bytes, {
      cacheControl: '0', contentType: 'image/jpeg', upsert: false,
    })
    if (error) return empty(503)
    changed = await rpc('commit', file)
  } else if (req.method === 'DELETE') {
    changed = await rpc('remove')
  } else if (req.method === 'PATCH' && kind === 'profile') {
    const flag = req.headers.get('x-photo-share')
    if (flag !== '1' && flag !== '0') return empty(400)
    changed = await rpc('share', undefined, flag === '1')
  } else {
    return empty(405)
  }
  if (!changed.ok) return empty(503)
  if (before.file && req.method !== 'PATCH') {
    // The durable queue remains authoritative if this best-effort drain fails.
    try {
      after(async () => { await cleanupPhotos().catch(() => {}) })
    } catch {
      // A missing post-response runtime must not convert a committed write
      // into a failed response. Cron can still claim the same retired objects.
    }
  }
  return empty(204)
}

async function photos(req: NextRequest) {
  try { return await handle(req) }
  catch (error) { return empty(error instanceof PhotoRejected ? error.status : 503) }
}
export { photos as GET, photos as HEAD, photos as PUT, photos as DELETE, photos as PATCH }

