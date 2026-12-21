/** @jest-environment node */
import { createHash } from 'node:crypto'
import { serveR3PhotoRead } from '@/lib/photo-r3-read-proxy.mjs'

const actor = { id: '11111111-1111-4111-8111-111111111111', familyId: '22222222-2222-4222-8222-222222222222', appRole: 'member' as const }
const subject = '33333333-3333-4333-8333-333333333333'
const revision = '44444444-4444-4444-8444-444444444444'
const file = '55555555-5555-4555-8555-555555555555'
const enrollment = '66666666-6666-4666-8666-666666666666'
const validator = createHash('sha256').update(revision).digest('hex')
const jpeg = new Blob([new Uint8Array([255, 216, 1, 255, 217])], { type: 'image/jpeg' })

function binding(overrides: Partial<Parameters<typeof serveR3PhotoRead>[1] & object> = {}) {
  return {
    readState: jest.fn(async () => ({ command: 'SELECT', rowCount: 1, rows: [{ revision, file_id: file, editable: false, shared: false }] })),
    confirmState: jest.fn(async () => ({ command: 'SELECT', rowCount: 1, rows: [{ accepted: true }] })),
    getPrivateBucketEnrollment: jest.fn(async () => enrollment),
    readPhotoBytes: jest.fn(async () => jpeg),
    inspectPhoto: jest.fn(async () => ({ mime: 'image/jpeg', byteCount: jpeg.size })),
    ...overrides,
  }
}

function request(method = 'GET', headers: Record<string, string> = {}) {
  const query = new URLSearchParams({ family: actor.familyId, kind: 'cover', id: subject })
  return new Request(`http://localhost/api/photos?${query}`, { method, headers: { 'x-photo-viewer': actor.id, ...headers } })
}

it('이미 받은 revision이면 모든 권한 확인 후 바이트 없이 204를 반환한다', async () => {
  const b = binding()
  const authorize = jest.fn(async () => actor)
  const response = await serveR3PhotoRead(request('GET', { 'x-photo-known-validator': validator }), b, authorize)
  expect(response.status).toBe(204)
  expect(response.headers.get('x-photo-validator')).toBe(validator)
  expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0, no-transform')
  expect(b.readPhotoBytes).not.toHaveBeenCalled()
  expect(b.inspectPhoto).toHaveBeenCalledWith(file, enrollment)
  expect(b.confirmState).toHaveBeenCalledTimes(1)
  expect(authorize).toHaveBeenCalledTimes(2)
})

it('다른 revision을 알고 있으면 새 사진 바이트를 보낸다', async () => {
  const b = binding()
  const response = await serveR3PhotoRead(request('GET', { 'x-photo-known-validator': 'a'.repeat(64) }), b, async () => actor)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/jpeg')
  expect(b.readPhotoBytes).toHaveBeenCalledTimes(1)
})

it('재사용 경로에서도 최종 권한 확인이 실패하면 비공개 404를 반환한다', async () => {
  const denied = binding({ confirmState: jest.fn(async () => ({ command: 'SELECT', rowCount: 1, rows: [{ accepted: false }] })) })
  const known = { 'x-photo-known-validator': validator }
  expect((await serveR3PhotoRead(request('GET', known), denied, async () => actor)).status).toBe(404)

  const switched = jest.fn().mockResolvedValueOnce(actor).mockResolvedValueOnce({ ...actor, familyId: enrollment })
  const response = await serveR3PhotoRead(request('GET', known), binding(), switched)
  expect(response.status).toBe(404)
  expect(response.headers.get('x-photo-validator')).toBeNull()

  const moved = binding({ getPrivateBucketEnrollment: jest.fn().mockResolvedValueOnce(enrollment).mockResolvedValueOnce(subject) })
  expect((await serveR3PhotoRead(request('GET', known), moved, async () => actor)).status).toBe(404)

  const missingProof = binding({ inspectPhoto: jest.fn(async () => null) })
  expect((await serveR3PhotoRead(request('GET', known), missingProof, async () => actor)).status).toBe(404)

  const badMime = binding({ inspectPhoto: jest.fn(async () => ({ mime: 'image/png', byteCount: 100 })) })
  expect((await serveR3PhotoRead(request('GET', known), badMime, async () => actor)).status).toBe(404)
})

it('HEAD 재확인은 사진 바이트를 다시 읽지 않는다', async () => {
  const b = binding()
  const response = await serveR3PhotoRead(request('HEAD'), b, async () => actor)
  expect(response.status).toBe(204)
  expect(b.readPhotoBytes).not.toHaveBeenCalled()
  expect(b.inspectPhoto).toHaveBeenCalledTimes(1)
})

it('사진이 없으면 Storage 등록 확인이 실패해도 빈 상태를 반환한다', async () => {
  const b = binding({
    readState: jest.fn(async () => ({ command: 'SELECT', rowCount: 1, rows: [{ revision, file_id: null, editable: false, shared: false }] })),
    getPrivateBucketEnrollment: jest.fn(async () => { throw new Error('Storage unavailable') }),
  })
  const response = await serveR3PhotoRead(request(), b, async () => actor)
  expect(response.status).toBe(204)
  expect(response.headers.get('x-photo-validator')).toBeNull()
})
