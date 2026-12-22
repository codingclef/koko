/**
 * @jest-environment node
 */
import { POST } from '@/app/api/push/test/route'
import { NextRequest } from 'next/server'

const mockGetAuthenticatedUser = jest.fn()
const mockIsAppAdmin = jest.fn()
const mockFrom = jest.fn()
const mockDispatchPushNotifications = jest.fn()

jest.mock('@/lib/api-auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => mockGetAuthenticatedUser(...args),
  isAppAdmin: (...args: unknown[]) => mockIsAppAdmin(...args),
}))

jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => mockFrom(...args) },
}))

jest.mock('@/lib/push-utils', () => ({
  dispatchPushNotifications: (...args: unknown[]) => mockDispatchPushNotifications(...args),
}))

function makeRequest(body?: object) {
  return new NextRequest('http://localhost/api/push/test', {
    method: 'POST',
    body: body ? JSON.stringify(body) : undefined,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeSubscriptionQuery(result: { data: unknown; error: unknown }) {
  const p = Promise.resolve(result)
  const chain: Record<string, unknown> = {}
  ;['select', 'eq'].forEach((method) => {
    chain[method] = jest.fn().mockReturnValue(chain)
  })
  ;(chain as { then: unknown }).then = p.then.bind(p)
  ;(chain as { catch: unknown }).catch = p.catch.bind(p)
  return chain
}

const sampleSubs = [{ id: 'sub-1', endpoint: 'https://push.example', p256dh: 'p256dh', auth: 'auth' }]

beforeEach(() => {
  jest.clearAllMocks()
  mockGetAuthenticatedUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' })
  mockIsAppAdmin.mockResolvedValue(false)
  mockFrom.mockReturnValue(makeSubscriptionQuery({ data: sampleSubs, error: null }))
  mockDispatchPushNotifications.mockResolvedValue({ sent: 1, removed: 0, failed: 0 })
})

describe('POST /api/push/test', () => {
  it('인증 사용자가 없으면 401을 반환한다', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(null)

    const res = await POST(makeRequest({ userId: 'user-1' }))

    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('다른 사용자의 테스트 알림은 앱 관리자만 보낼 수 있다', async () => {
    const res = await POST(makeRequest({ userId: 'user-2' }))

    expect(res.status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('userId를 생략하면 본인 구독에 dispatchPushNotifications로 테스트 알림을 보낸다', async () => {
    const res = await POST(makeRequest())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sent: 1, removed: 0, failed: 0 })
    expect(mockFrom).toHaveBeenCalledWith('push_subscriptions')
    expect(mockDispatchPushNotifications).toHaveBeenCalledWith(
      sampleSubs,
      expect.stringContaining('Koko 알림 테스트')
    )
  })

  it('앱 관리자는 다른 사용자 구독에도 테스트 알림을 보낼 수 있다', async () => {
    mockIsAppAdmin.mockResolvedValue(true)

    const res = await POST(makeRequest({ userId: 'user-2' }))

    expect(res.status).toBe(200)
    expect(mockDispatchPushNotifications).toHaveBeenCalledTimes(1)
  })

  it('구독이 없으면 404를 반환한다', async () => {
    mockFrom.mockReturnValue(makeSubscriptionQuery({ data: [], error: null }))

    const res = await POST(makeRequest({ userId: 'user-1' }))

    expect(res.status).toBe(404)
    expect(mockDispatchPushNotifications).not.toHaveBeenCalled()
  })
})
