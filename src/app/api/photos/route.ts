import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { PHOTO_RELEASE_READY } from '@/lib/photo-cleanup-safety.mjs'
import { photoReadNotFound, serveR3PhotoRead } from '@/lib/photo-r3-read-proxy.mjs'

export const runtime = 'nodejs'

async function handlePhoto(req: NextRequest) {
  if (!PHOTO_RELEASE_READY || process.env.KOKO_PHOTOS_ENABLED !== '1' ||
      req.headers.get('sec-fetch-site') === 'cross-site' || req.signal.aborted) return photoReadNotFound()
  try {
    const { PHOTO_UUID, createPhotoClient, photoStorage, photoResponse } = await import('@/lib/photo-storage')
    const { getAuthenticatedPhotoUser } = await import('@/lib/api-auth')
    const actor = await getAuthenticatedPhotoUser(req)
    if (!actor || !PHOTO_UUID.test(actor.sessionId)) return photoReadNotFound()
    const query = new URL(req.url).searchParams
    const [kind, subject] = [query.get('kind'), query.get('id')]
    if ((kind !== 'profile' && kind !== 'cover') || !subject || !PHOTO_UUID.test(subject) ||
        query.get('family') !== actor.familyId || req.headers.get('x-photo-viewer') !== actor.id ||
        ['kind', 'id', 'family'].some(key => query.getAll(key).length !== 1)) return photoReadNotFound()

    const client = createPhotoClient(req.signal)
    const storage = photoStorage(client)
    const scope = { p_actor: actor.id, p_session: actor.sessionId, p_family: actor.familyId, p_kind: kind, p_subject: subject } as const
    const verifyAgain = async () => {
      const next = await getAuthenticatedPhotoUser(req)
      return next?.sessionId === actor.sessionId ? next : null
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      // Reuse the identity verified above for the reader's first check; its final check stays fresh.
      let verified: typeof actor | null = actor
      const authorizeRead = async () => {
        const first = verified
        verified = null
        return first ?? verifyAgain()
      }
      const response = await serveR3PhotoRead(req, {
        readState: async () => {
          const { data, error } = await client.rpc('photo_v3_read', scope)
          return error || !data ? null : { command: 'SELECT', rowCount: data.length, rows: data }
        },
        confirmState: async (_, expected) => {
          const { data, error } = await client.rpc('photo_v3_confirm', {
            ...scope, p_revision: expected.revision, p_file: expected.file, p_editable: expected.edit, p_shared: expected.share,
          })
          return error ? null : { command: 'SELECT', rowCount: 1, rows: [{ accepted: data }] }
        },
        getPrivateBucketEnrollment: storage.enrollment,
        readPhotoBytes: storage.downloadActive,
        // Revalidation does not resend bytes. The committed proof covers the active JPEG upload.
        inspectPhoto: async (object, enrollment) => {
          const proof = await storage.proveActive(object, enrollment)
          return proof ? { mime: 'image/jpeg', byteCount: proof.byte_count } : null
        },
      }, authorizeRead)
      if (req.method === 'GET' && query.get('editor') === '1' && !response.headers.has('x-photo-validator') &&
          await storage.enrollment() && await verifyAgain()) {
        const { data, error } = await client.rpc('photo_v3_first_edit', scope)
        if (!error && data && !req.signal.aborted && (data === 'new' || PHOTO_UUID.test(data))) {
          return photoResponse(204, { 'x-photo-revision': data, 'x-photo-shared': '0' })
        }
      }
      return response
    }

    const expected = req.headers.get('x-photo-revision')
    if (!expected || (!PHOTO_UUID.test(expected) && !(req.method === 'PUT' && expected === 'new'))) return photoReadNotFound()
    const enrollment = await storage.enrollment()
    if (!enrollment) return photoReadNotFound()

    if (req.method === 'PUT') {
      const { PhotoRejected, readPhoto, sanitizePhoto } = await import('@/lib/photo-codec')
      let bytes: Uint8Array<ArrayBuffer>
      try {
        bytes = Uint8Array.from(await sanitizePhoto(await readPhoto(req)))
      } catch (error) {
        if (error instanceof PhotoRejected) return photoResponse(error.status)
        throw error
      }
      const digest = createHash('sha256').update(bytes).digest('hex')
      const { data: object, error } = await client.rpc('photo_v3_reserve', {
        ...scope, p_expected: expected === 'new' ? null : expected, p_enrollment: enrollment,
        p_bytes: bytes.byteLength, p_digest: digest,
      })
      if (error?.code === '42501') return photoReadNotFound()
      if (error?.code === '54000') return photoResponse(429)
      if (error || !object || !PHOTO_UUID.test(object)) return photoResponse(409)
      // Keep the reservation even when the request or Storage outcome is uncertain.
      if (await storage.enrollment() !== enrollment || !await storage.upload(object, bytes)) return photoResponse(503)
      const observed = await storage.download(object)
      if (!observed || observed.size !== bytes.byteLength ||
          createHash('sha256').update(new Uint8Array(await observed.arrayBuffer())).digest('hex') !== digest ||
          await storage.enrollment() !== enrollment || !await verifyAgain()) return photoResponse(503)
      const { data, error: commitError } = await client.rpc('photo_v3_commit', {
        ...scope, p_object: object, p_enrollment: enrollment, p_observed_bytes: observed.size, p_observed_digest: digest,
      })
      return photoResponse(!commitError && data ? 204 : 409)
    }

    if (req.method === 'DELETE') {
      const { data, error } = await client.rpc('photo_v3_retire', { ...scope, p_expected: expected })
      if (error?.code === '42501' || (!error && !data)) return photoReadNotFound()
      return photoResponse(!error && data ? 204 : 409)
    }
    const share = req.headers.get('x-photo-share')
    if (kind !== 'profile' || (share !== '0' && share !== '1')) return photoReadNotFound()
    const { data, error } = await client.rpc('photo_v3_share', {
      p_actor: actor.id, p_session: actor.sessionId, p_family: actor.familyId, p_subject: subject,
      p_expected: expected, p_share: share === '1',
    })
    if (error?.code === '42501' || (!error && !data)) return photoReadNotFound()
    return photoResponse(!error && data ? 204 : 409)
  } catch {
    return photoReadNotFound()
  }
}

export { handlePhoto as GET, handlePhoto as HEAD, handlePhoto as PUT, handlePhoto as PATCH, handlePhoto as DELETE }
