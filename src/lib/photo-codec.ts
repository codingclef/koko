import sharp from 'sharp'

const MAX_INPUT = 256 * 1024
export const MAX_PHOTO = 80 * 1024

export class PhotoRejected extends Error {
  constructor(readonly status: number) { super('Invalid photo') }
}

// Content-Length is optional on streams. Enforce an independent, cumulative limit.
export async function readPhoto(request: Request) {
  if (request.headers.get('content-type') !== 'image/jpeg' ||
      request.headers.has('content-encoding') || !request.body) throw new PhotoRejected(415)
  if (Number(request.headers.get('content-length')) > MAX_INPUT) throw new PhotoRejected(413)
  const reader = request.body.getReader()
  const bytes = Buffer.alloc(MAX_INPUT)
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.byteLength > MAX_INPUT) {
        await reader.cancel().catch(() => {})
        throw new PhotoRejected(413)
      }
      bytes.set(value, length)
      length += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  return bytes.subarray(0, length)
}

export async function sanitizePhoto(bytes: Buffer) {
  if (bytes.length > MAX_INPUT) throw new PhotoRejected(413)
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw new PhotoRejected(415)
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 256 * 256 })
    const meta = await image.metadata()
    if (meta.format !== 'jpeg' || meta.width !== 256 || meta.height !== 256 ||
        (meta.pages ?? 1) !== 1) throw new PhotoRejected(422)
    // No withMetadata()/keepMetadata(): discard EXIF, GPS, ICC and comments.
    const output = await image.autoOrient().toColourspace('srgb').jpeg({ quality: 88 }).toBuffer()
    if (output.length > MAX_PHOTO) throw new PhotoRejected(413)
    return output
  } catch (error) {
    if (error instanceof PhotoRejected) throw error
    throw new PhotoRejected(422)
  }
}

