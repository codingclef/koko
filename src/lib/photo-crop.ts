export type Point = { x: number; y: number }
export type Crop = Point & { zoom: number }
export type Size = { width: number; height: number }
export const INITIAL: Crop = { x: 0, y: 0, zoom: 1 }
export const MASK = 242 / 314
export const MAX_INPUT_SIZE = 20 * 1024 * 1024
const MAX_PIXELS = 50_000_000
const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n))

// Convert between source pixels and fractions of the mask edge. No pointer or
// export coordinates depend on the viewport, device pixel ratio, or rotation.
export function layout(size: Size, zoom: number) {
  const scale = zoom / Math.min(size.width, size.height)
  return { width: size.width * scale, height: size.height * scale }
}

export function adjust(size: Size, crop: Crop, zoom: number, from: Point, to: Point) {
  zoom = Math.max(1, Math.min(6, zoom))
  const rect = layout(size, zoom)
  const factor = zoom / crop.zoom
  return {
    zoom,
    x: limit(to.x + (crop.x - from.x) * factor, (rect.width - 1) / 2),
    y: limit(to.y + (crop.y - from.y) * factor, (rect.height - 1) / 2),
  }
}

export function gesture(points: Point[]) {
  const [a, b = a] = points
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x-b.x, a.y-b.y) }
}

function bounded(width: number, height: number) {
  return width >= 1 && height >= 1 && width <= 16384 && height <= 16384 && width * height <= MAX_PIXELS
}

// Reject overlarge raster dimensions before decoding. File.type and filename
// are hints, never sufficient (e.g. a phone may deliver JPEG bytes for HEIC).
export function inspectPhoto(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (i: number) => view.getUint16(i)
  const u32 = (i: number) => view.getUint32(i)
  if (bytes.length < 24) return false
  if (u16(0) === 0xffd8) {
    let i = 2
    while (i + 9 < bytes.length && bytes[i++] === 0xff) {
      while (bytes[i] === 0xff) i++
      if (i + 8 >= bytes.length) return false
      const marker = bytes[i++]
      if (marker >= 0xc0 && marker <= 0xc3) return bounded(u16(i+5), u16(i+3))
      const length = u16(i)
      if (length < 2 || marker === 0xda) break
      i += length
    }
    return false
  }
  if (u32(0) === 0x89504e47 && u32(12) === 0x49484452) return bounded(u32(16), u32(20))
  if (u32(0) === 0x52494646 && u32(8) === 0x57454250 && bytes.length >= 30) {
    const le = (i: number) => view.getUint16(i, true)
    if (u32(12) === 0x56503858 && !(bytes[20] & 2))
      return bounded(1 + le(24) + (bytes[26]<<16), 1 + le(27) + (bytes[29]<<16))
    if (u32(12) === 0x56503820) return bounded(le(26) & 16383, le(28) & 16383)
    if (u32(12) === 0x5650384c) {
      const wh = view.getUint32(21, true)
      return bounded((wh & 16383)+1, ((wh >>> 14) & 16383)+1)
    }
  }
  if (u32(4) === 0x66747970 &&
      /^(heic|heix|mif1|hevc|hevx)$/.test(String.fromCharCode(...bytes.subarray(8,12)))) {
    // HEIF can contain a grid, full image and thumbnails. Inspect every ispe
    // property, not just the thumbnail; unsupported decoders still fail closed.
    let seen = false
    for (let i=8; i+16<=bytes.length; i++) {
      if (bytes[i]!==105 || u32(i)!==0x69737065 || u32(i-4)!==20) continue
      if (!bounded(u32(i+8),u32(i+12))) return false
      seen = true
    }
    return seen
  }
  return false
}

export async function decodePhoto(file: File) {
  if (file.size > MAX_INPUT_SIZE || file.size < 24) throw new Error('size')
  if (!inspectPhoto(new Uint8Array(await file.arrayBuffer()))) throw new Error('format')
  const url = URL.createObjectURL(file)
  const image = new Image()
  image.src = url
  try {
    // The browser applies EXIF (including mirrored orientations) once, both
    // here and when this exact HTMLImageElement is drawn into the export.
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!bounded(width, height)) throw new Error('size')
    return { image, url, width, height }
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('format')
  }
}

export type Source = Awaited<ReturnType<typeof decodePhoto>>

export async function exportPhoto(source: Source, crop: Crop, profile: boolean): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' })
  if (!ctx) throw new Error('canvas')
  ctx.fillStyle = '#171717'
  ctx.fillRect(0, 0, 256, 256)
  // Do not upload hidden corners. The actual 64px tile uses a 16px radius.
  ctx.beginPath()
  ctx.roundRect(0, 0, 256, 256, profile ? 128 : 64)
  ctx.clip()
  ctx.imageSmoothingQuality = 'high'
  const rect = layout(source, crop.zoom)
  ctx.drawImage(source.image, 256*(0.5+crop.x-rect.width/2), 256*(0.5+crop.y-rect.height/2),
    256*rect.width, 256*rect.height)
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob?.type === 'image/jpeg' && blob.size <= 80*1024 ? resolve(blob) : reject(new Error('jpeg')),
    'image/jpeg', 0.9))
}

