/** @jest-environment node */
import { NextRequest } from 'next/server'

const authLoaded = jest.fn()
const storageLoaded = jest.fn()

jest.mock('@/lib/api-auth', () => {
  authLoaded()
  return { getAuthenticatedPhotoUser: jest.fn() }
})
jest.mock('@/lib/photo-storage', () => {
  storageLoaded()
  return {}
})

it('keeps all photo endpoints closed before loading Auth or Storage when server flag is disabled', async () => {
  const previous = process.env.KOKO_PHOTOS_ENABLED
  const previousPublic = process.env.NEXT_PUBLIC_KOKO_PHOTOS
  delete process.env.KOKO_PHOTOS_ENABLED
  process.env.NEXT_PUBLIC_KOKO_PHOTOS = '1'
  try {
    const route = await import('@/app/api/photos/route')
    for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE'] as const) {
      const req = new NextRequest('http://localhost/api/photos?kind=profile&editor=1', { method })
      const response = await route[method](req)
      expect(response.status).toBe(404)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0, no-transform')
      expect(response.headers.get('x-photo-revision')).toBeNull()
    }
    expect(authLoaded).not.toHaveBeenCalled()
    expect(storageLoaded).not.toHaveBeenCalled()
  } finally {
    if (previous === undefined) delete process.env.KOKO_PHOTOS_ENABLED
    else process.env.KOKO_PHOTOS_ENABLED = previous
    if (previousPublic === undefined) delete process.env.NEXT_PUBLIC_KOKO_PHOTOS
    else process.env.NEXT_PUBLIC_KOKO_PHOTOS = previousPublic
  }
})
