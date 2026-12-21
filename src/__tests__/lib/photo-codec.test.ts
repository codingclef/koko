/** @jest-environment node */
import sharp from 'sharp'
import { MAX_PHOTO, readPhoto, sanitizePhoto } from '@/lib/photo-codec'

it('re-encodes a 256px JPEG and drops embedded metadata', async () => {
  const input = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#29756b' } })
    .withMetadata({ orientation: 1 }).jpeg().toBuffer()
  expect((await sharp(input).metadata()).exif).toBeDefined()
  const output = await sanitizePhoto(input)
  expect(output.length).toBeLessThanOrEqual(MAX_PHOTO)
  const metadata = await sharp(output).metadata()
  expect(metadata).toMatchObject({ format: 'jpeg', width: 256, height: 256 })
  expect(metadata.exif).toBeUndefined()
})

it('rejects a body larger than the streaming limit without trusting a supplied length', async () => {
  const request = new Request('http://localhost/api/photos', {
    method: 'PUT', headers: { 'content-type': 'image/jpeg', 'content-length': '4' },
    body: new Uint8Array(256 * 1024 + 1),
  })
  await expect(readPhoto(request)).rejects.toMatchObject({ status: 413 })
})
