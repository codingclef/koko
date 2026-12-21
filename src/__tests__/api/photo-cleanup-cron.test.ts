/** @jest-environment node */
import { NextRequest } from 'next/server'

const mockIsAuthorizedCronRequest = jest.fn()
const mockCleanupRetiredPhotos = jest.fn()

jest.mock('@/lib/cron-auth', () => ({
  isAuthorizedCronRequest: (...args: unknown[]) => mockIsAuthorizedCronRequest(...args),
}))

jest.mock('@/lib/photo-cleanup', () => ({
  cleanupRetiredPhotos: (...args: unknown[]) => mockCleanupRetiredPhotos(...args),
}))

describe('/api/cron/photo-cleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('returns 401 when cron request is unauthorized', async () => {
    mockIsAuthorizedCronRequest.mockReturnValue(false)
    const { GET } = await import('@/app/api/cron/photo-cleanup/route')
    const res = await GET(new NextRequest('http://localhost/api/cron/photo-cleanup'))
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(mockCleanupRetiredPhotos).not.toHaveBeenCalled()
  })

  it('returns 200 with cleanup summary when authorized', async () => {
    mockIsAuthorizedCronRequest.mockReturnValue(true)
    mockCleanupRetiredPhotos.mockResolvedValue({ checked: 2, requested: 2, purged: 1, pending: 1 })
    const { POST } = await import('@/app/api/cron/photo-cleanup/route')
    const res = await POST(new NextRequest('http://localhost/api/cron/photo-cleanup', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ checked: 2, requested: 2, purged: 1, pending: 1 })
  })

  it('returns 503 when cleanup throws', async () => {
    mockIsAuthorizedCronRequest.mockReturnValue(true)
    mockCleanupRetiredPhotos.mockRejectedValue(new Error('not configured'))
    const { GET } = await import('@/app/api/cron/photo-cleanup/route')
    const res = await GET(new NextRequest('http://localhost/api/cron/photo-cleanup'))
    expect(res.status).toBe(503)
  })
})
