import { createHash } from 'node:crypto'

// Candidate static names and casts are not a SQL endpoint. Never accept text or object paths from the caller.
const LOAD_STATE = 'select revision, file_id, editable, shared from koko_photo_vnext.read_state($1::uuid,$2::uuid,$3::text,$4::uuid)'
const CONFIRM_STATE = 'select koko_photo_vnext.confirm_visible_photo($1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,$6::uuid,$7::boolean,$8::boolean) as accepted'
// Connect only to an already-authorized server-side read transport. Only these two pinned
// SELECT texts can reach it. Do not supply a browser/general SQL tool as the transport.
export function bindPrivateR3Queries(query) {
  return Object.freeze({
    readState: (scope) => query(LOAD_STATE,[...scope]),
    confirmState: (scope,expected) => query(CONFIRM_STATE,[...scope,expected.revision,expected.file,expected.edit,expected.share]),
  })
}
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const MAX_BYTES = 81920
const JPEG = 'image/jpeg'
export const PHOTO_PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0, no-transform',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  Vary: 'Authorization',
}
export const photoReadNotFound = () => new Response(null, { status: 404, headers: PHOTO_PRIVATE_HEADERS })

const id = (v) => typeof v === 'string' && UUID.test(v)
function row(result, keys) {
  // Narrow internal adapter wrapper expects stock node-postgres SELECT response.
  // Unexpected shape/error/multiplicity must never be interpreted as authorised.
  if (!result || result.command !== 'SELECT' || result.rowCount !== 1 ||
      !Array.isArray(result.rows) || result.rows.length !== 1) return null
  const r = result.rows[0]
  if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).length !== keys.length ||
      !keys.every((k) => Object.hasOwn(r,k))) return null
  return r
}
function getActor(actor) {
  if (!actor || !id(actor.id) || !id(actor.familyId) || !['member','admin'].includes(actor.appRole)) return null
  return { id:actor.id, family:actor.familyId, role:actor.appRole }
}
function sameActor(a,b) {
  return b !== null && a.id === b.id && a.family === b.family && a.role === b.role
}
function snapshot(result, kind, actorId, subject) {
  const s = row(result,['revision','file_id','editable','shared'])
  if (!s || !id(s.revision) || (s.file_id !== null && !id(s.file_id)) ||
      typeof s.editable !== 'boolean' || typeof s.shared !== 'boolean') return null
  if (kind === 'cover' && s.shared) return null
  if (kind === 'profile' && (s.editable !== (actorId === subject) || (!s.editable && !s.shared))) return null
  if (s.file_id === null && s.shared) return null
  // Snapshot by value; later phases may mutate upstream objects or release a pooled transport.
  return { revision:s.revision, file:s.file_id, edit:s.editable, share:s.shared }
}
const plausibleSize = (size) => Number.isSafeInteger(size) && size >= 1 && size <= MAX_BYTES

export async function serveR3PhotoRead(req, binding, authorize) {
  try {
    if (!binding || (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.headers.get('sec-fetch-site') === 'cross-site' || req.signal.aborted) return photoReadNotFound()
    const a = getActor(await authorize(req))
    if (!a) return photoReadNotFound()

    const q = new URL(req.url).searchParams
    const [kind, subject, family] = [q.get('kind'),q.get('id'),q.get('family')]
    if ((kind !== 'cover' && kind !== 'profile') || !id(subject) || family !== a.family ||
        req.headers.get('x-photo-viewer') !== a.id ||
        ['kind','id','family'].some((k) => q.getAll(k).length !== 1)) return photoReadNotFound()

    const scope = [a.id,a.family,kind,subject]
    // Independent reads run together. Enrollment failure only matters when an active object exists.
    const [state, enrollment] = await Promise.all([
      binding.readState(scope),
      binding.getPrivateBucketEnrollment().catch(() => null),
    ])
    const first = snapshot(state,kind,a.id,subject)
    if (!first || req.signal.aborted) return photoReadNotFound()
    if (first.file === null) {
      // No visible image, no validator and no editor ticket. R3 comparison deliberately applies only to active objects.
      if (!sameActor(a,getActor(await authorize(req)))) return photoReadNotFound()
      const latest = snapshot(await binding.readState(scope),kind,a.id,subject)
      if (req.signal.aborted || !latest || latest.file !== null || latest.revision !== first.revision ||
          latest.edit !== first.edit || latest.share !== first.share) return photoReadNotFound()
      return new Response(null,{status:204,headers:PHOTO_PRIVATE_HEADERS})
    }

    // A real enclosing binding must prove explicit approved private STANDARD/JPEG/80 KiB/DISABLED enrollment
    // and resolve this DB-minted UUID to the single canonical key. Exact provider transport is not added here.
    if (!id(enrollment)) return photoReadNotFound()
    const isHead = req.method === 'HEAD'
    const validator = createHash('sha256').update(first.revision).digest('hex')
    // The browser already holds bytes for this exact revision; skip the download but not any check below.
    const reuse = !isHead && req.headers.get('x-photo-known-validator') === validator
    let content = null
    if (isHead || reuse) {
      const meta = await binding.inspectPhoto(first.file,enrollment)
      if (!meta || meta.mime !== JPEG || !plausibleSize(meta.byteCount)) return photoReadNotFound()
    } else {
      const blob = await binding.readPhotoBytes(first.file,enrollment)
      if (!(blob instanceof Blob) || blob.type !== JPEG || !plausibleSize(blob.size)) return photoReadNotFound()
      content = blob
    }

    const [latestEnrollment, latestActor] = await Promise.all([binding.getPrivateBucketEnrollment(), authorize(req)])
    if (latestEnrollment !== enrollment || !sameActor(a,getActor(latestActor)) || req.signal.aborted) return photoReadNotFound()
    // Last awaited action before emitting bytes or a lease. Enforce a fresh independent DB statement,
    // never an old snapshot/replica, a public RPC, or a client-supplied SQL key.
    const final = row(await binding.confirmState(scope,first),['accepted'])
    if (!final || final.accepted !== true || req.signal.aborted) return photoReadNotFound()

    // Construct sensitive headers only after strict boolean confirmation.
    const headers = new Headers(PHOTO_PRIVATE_HEADERS)
    if (first.edit) {
      headers.set('x-photo-revision',first.revision)
      headers.set('x-photo-shared',first.share ? '1' : '0')
    }
    headers.set('x-photo-validator',validator)
    if (isHead || reuse) return new Response(null,{status:204,headers})
    headers.set('Content-Type',JPEG)
    return new Response(content,{status:200,headers})
  } catch {
    // Unknown SQL/provider/role/status and transport errors are uniform private with no lease/body.
    return photoReadNotFound()
  }
}
