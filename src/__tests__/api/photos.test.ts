/** @jest-environment node */
import sharp from 'sharp'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { GET, PUT } from '@/app/api/photos/route'
import { sanitizePhoto, readPhoto } from '@/lib/photo-codec'
import { getAuthenticatedSessionUser } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { cleanupPhotos } from '@/lib/photo-storage'

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/api-auth', () => ({ getAuthenticatedSessionUser: jest.fn() }))
jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { rpc: jest.fn(), storage: { from: jest.fn(), getBucket: jest.fn() } },
}))

const user = '00000000-0000-4000-a000-000000000001'
const family = '00000000-0000-4000-a000-000000000002'
const id = '00000000-0000-4000-a000-000000000003'
const revision = '00000000-0000-4000-a000-000000000004'
const file = '00000000-0000-4000-a000-000000000005'
const state = { revision, edit: true, file }
const req = (body?: Uint8Array<ArrayBuffer>) => new NextRequest(
  `https://example.invalid/api/photos?kind=cover&id=${id}&family=${family}`, {
    method: body ? 'PUT' : 'GET', body,
    headers: { 'x-photo-viewer': user, 'x-photo-revision': revision, 'content-type': 'image/jpeg' },
  })
const rpc = supabaseAdmin.rpc as jest.Mock
const storage = supabaseAdmin.storage.from as jest.Mock
const auth = getAuthenticatedSessionUser as jest.Mock
const jpeg = (width=256) => sharp({ create: { width, height: 256, channels: 3, background: '#123456' } })
  .withExif({ IFD0: { Artist: 'synthetic' } }).jpeg().toBuffer()
const previous = process.env.NEXT_PUBLIC_KOKO_PHOTOS

beforeEach(() => {
  jest.resetAllMocks()
  const newClient = createClient as jest.Mock
  newClient.mockReturnValue(supabaseAdmin)
  process.env.NEXT_PUBLIC_KOKO_PHOTOS = '1'
  const bucket = supabaseAdmin.storage.getBucket as jest.Mock
  bucket.mockResolvedValue({ data: { id: 'koko-photos-v1', public: false, file_size_limit: 81920, allowed_mime_types: ['image/jpeg'] } })
  auth.mockResolvedValue({ id: user, appRole: 'member', familyId: family })
})
afterAll(() => {
  if (previous === undefined) delete process.env.NEXT_PUBLIC_KOKO_PHOTOS
  else process.env.NEXT_PUBLIC_KOKO_PHOTOS = previous
})

it('decodes to sRGB JPEG at fixed dimensions and strips metadata', async () => {
  const input = await jpeg()
  expect((await sharp(input).metadata()).exif).toBeDefined()
  const output = await sanitizePhoto(input)
  const meta = await sharp(output).metadata()
  expect(meta).toMatchObject({ format: 'jpeg', width: 256, height: 256, space: 'srgb' })
  expect(meta.exif).toBeUndefined()
  expect(output.length).toBeLessThanOrEqual(81920)
  await expect(sanitizePhoto(await jpeg(500))).rejects.toMatchObject({ status: 422 })
  await expect(sanitizePhoto(input.subarray(0, 110))).rejects.toMatchObject({ status: 422 })
  await expect(readPhoto(req(new Uint8Array(262145)))).rejects.toMatchObject({ status: 413 })
})

it('never touches storage for a missing session or a non-owner', async () => {
  auth.mockResolvedValueOnce(null)
  expect((await GET(req())).status).toBe(401)
  rpc.mockResolvedValue({ data: { revision, edit: false } })
  expect((await PUT(req(new Uint8Array(await jpeg())))).status).toBe(404)
  expect(storage).not.toHaveBeenCalled()
})

it('rechecks exact authorization after the download and never returns a path', async () => {
  const download = jest.fn().mockResolvedValue({ data: new Blob(['x'], { type: 'image/jpeg' }) })
  storage.mockReturnValue({ download })
  rpc.mockResolvedValueOnce({ data: state }).mockResolvedValueOnce({ data: null })
  expect((await GET(req())).status).toBe(404)
  rpc.mockResolvedValue({ data: state })
  const response = await GET(req())
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  expect(JSON.stringify([...response.headers])).not.toContain(file)
  expect(await response.text()).toBe('x')
})

it('does not replace the existing pointer after an upload error', async () => {
  const upload = jest.fn().mockResolvedValue({ error: true })
  storage.mockReturnValue({ upload })
  rpc.mockResolvedValueOnce({ data: state }).mockResolvedValueOnce({ data: { file } })
  expect((await PUT(req(new Uint8Array(await jpeg())))).status).toBe(503)
  expect(rpc.mock.calls.map(call => call[1].p_op)).toEqual(['read', 'stage'])
  expect(upload).toHaveBeenCalledWith('v1/'+file+'.jpg', expect.any(Buffer), expect.objectContaining({ upsert: false }))
})

it('only acknowledges an exact successful Storage API batch', async () => {
  const remove = jest.fn().mockResolvedValueOnce({ error: true }).mockResolvedValue({ error: null, data: [{ name: 'v1/'+file+'.jpg' }] })
  storage.mockReturnValue({ remove })
  rpc.mockResolvedValue({ data: [file] })
  await expect(cleanupPhotos()).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(await cleanupPhotos()).toBe(1)
  expect(remove).toHaveBeenCalledWith(['v1/'+file+'.jpg'])
  expect(rpc).toHaveBeenLastCalledWith('photo_cleanup', { p_done: [file] })
})

it('fails closed if a bucket is public', async () => {
  const bucket = supabaseAdmin.storage.getBucket as jest.Mock
  bucket.mockResolvedValueOnce({ data: { id: 'koko-photos-v1', public: true } })
  rpc.mockResolvedValue({ data: state })
  expect((await PUT(req(new Uint8Array(await jpeg())))).status).toBe(503)
  expect(storage).not.toHaveBeenCalled()
})

it('refuses to serve files from a misconfigured private bucket', async () => {
  const bucket = supabaseAdmin.storage.getBucket as jest.Mock
  bucket.mockResolvedValueOnce({ data: { id: 'koko-photos-v1', public: false, file_size_limit: 81920,
    allowed_mime_types: ['image/jpeg'], versioning_status: 'ENABLED' } })
  rpc.mockResolvedValue({ data: state })
  expect((await GET(req())).status).toBe(503)
  expect(storage).not.toHaveBeenCalled()
})

it('does not acknowledge unknown files in partial Storage responses; scoped 404 is conclusive', async () => {
  const remove = jest.fn().mockResolvedValue({ data: [{ name: 'v1/'+file+'.jpg' }] })
  const exists = jest.fn().mockResolvedValueOnce({ data: false, error: { status: 400 } })
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: false, error: { status: 404 } })
  storage.mockReturnValue({ remove, exists })
  rpc.mockResolvedValue({ data: [file, user, family, id] })
  await expect(cleanupPhotos()).rejects.toThrow('Partial')
  expect(rpc).toHaveBeenLastCalledWith('photo_cleanup', { p_done: [file,id] })
  expect(exists.mock.calls.map(args => args[0])).toEqual([user,family,id].map(s => 'v1/'+s+'.jpg'))
})


it('resolves ambiguous deletes with at most four parallel checks', async () => {
  const files = Array.from({ length: 32 }, (_, i) => file.slice(0, -2) + String(i).padStart(2, '0'))
  let inFlight = 0
  let peak = 0
  const exists = jest.fn(async () => {
    peak = Math.max(peak, ++inFlight)
    await Promise.resolve()
    inFlight--
    return { data: false, error: { status: 404 } }
  })
  storage.mockReturnValue({ remove: async () => ({ data: [] }), exists })
  rpc.mockResolvedValue({ data: files })
  expect(await cleanupPhotos()).toBe(32)
  expect(peak).toBe(4)
  expect(exists).toHaveBeenCalledTimes(32)
  expect(rpc).toHaveBeenLastCalledWith('photo_cleanup', { p_done: files })
})
