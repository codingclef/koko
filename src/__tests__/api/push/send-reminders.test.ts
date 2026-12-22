/**
 * @jest-environment node
 */
import { POST } from '@/app/api/cron/send-reminders/route'
import { NextRequest } from 'next/server'

const mockSendNotification = jest.fn()

jest.mock('@/lib/webpush', () => ({
  __esModule: true,
  default: { sendNotification: (...args: unknown[]) => mockSendNotification(...args) },
}))

let mockClaimResult: { data: unknown; error: unknown } = { data: [], error: null }
let mockAckResult: { data: unknown; error: unknown } = { data: 0, error: null }

const mockRpc: jest.Mock = jest.fn((name: string, args?: { p_subscription_ids: string[] }) =>
  Promise.resolve(name === 'get_active_push_subscription_ids'
    ? { data: args?.p_subscription_ids ?? [], error: null }
    : name === 'claim_due_reminders' ? mockClaimResult : mockAckResult)
)
const mockFrom: jest.Mock = jest.fn()

jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (arg: unknown) => mockFrom(arg),
  },
}))

function makeRequest(secret = 'test-secret') {
  return new NextRequest('http://localhost/api/cron/send-reminders', {
    method: 'POST',
    body: '{}',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
    },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub-key'
  process.env.VAPID_PRIVATE_KEY = 'priv-key'
  process.env.CRON_SECRET = 'test-secret'
  mockClaimResult = { data: [], error: null }
  mockAckResult = { data: 0, error: null }
})

describe('POST /api/cron/send-reminders', () => {
  it('CRON_SECRET 불일치 시 401을 반환한다', async () => {
    const res = await POST(makeRequest('wrong-secret'))
    expect(res.status).toBe(401)
  })

  it('CRON_SECRET이 없으면 Bearer undefined도 거부한다', async () => {
    delete process.env.CRON_SECRET
    const res = await POST(makeRequest('undefined'))
    expect(res.status).toBe(401)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('발송 대상이 없으면 sent: 0을 반환한다', async () => {
    mockClaimResult = { data: [], error: null }
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sent).toBe(0)
    expect(mockRpc).toHaveBeenCalledWith('claim_due_reminders')
  })

  it('RPC 에러 시 500을 반환한다', async () => {
    mockClaimResult = { data: null, error: { message: 'rpc error' } }
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
  })

  it('리마인더가 있고 구독이 있으면 web-push를 호출한다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '회의',
        event_start: '2026-04-05T10:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }

    // family_members 조회
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    // push_subscriptions 조회
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    // update last_used_at (dispatchPushNotifications 내부)
    mockFrom.mockImplementationOnce(() => ({
      update: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ error: null }),
    }))

    mockSendNotification.mockResolvedValue({ statusCode: 201 })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sent).toBe(1)
    expect(mockSendNotification).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('acknowledge_reminders', {
      p_reminder_ids: ['r1'],
    })
  })

  it('리마인더 본문은 Asia/Tokyo 기준으로 일정 시간을 표시한다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '椅子届け',
        event_start: '2026-04-22T23:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }

    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      update: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ error: null }),
    }))
    mockSendNotification.mockResolvedValue({ statusCode: 201 })

    await POST(makeRequest())

    const payload = JSON.parse(mockSendNotification.mock.calls[0][1] as string)
    expect(payload.body).toBe('4월 23일 08:00 일정이 있습니다')
    expect(payload.url).toBe('/calendar?date=2026-04-23')
  })

  it('종일 일정 리마인더 본문에는 시간을 표시하지 않는다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '楽天トラベルキャンセル〆',
        event_start: '2026-04-23T15:00:00Z',
        is_all_day: true,
        family_id: 'f1',
      }],
      error: null,
    }

    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      update: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ error: null }),
    }))
    mockSendNotification.mockResolvedValue({ statusCode: 201 })

    await POST(makeRequest())

    const payload = JSON.parse(mockSendNotification.mock.calls[0][1] as string)
    expect(payload.body).toBe('4월 24일 종일 일정이 있습니다')
    expect(payload.url).toBe('/calendar?date=2026-04-24')
  })

  it('만료된 구독(410)은 삭제된다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '회의',
        event_start: '2026-04-05T10:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }

    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    // delete stale subs (dispatchPushNotifications 내부)
    mockFrom.mockImplementationOnce(() => ({
      delete: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ error: null }),
    }))

    const err = Object.assign(new Error('Gone'), { statusCode: 410 })
    mockSendNotification.mockRejectedValue(err)

    const res = await POST(makeRequest())
    const body = await res.json()
    expect(body.sent).toBe(0)
    expect(body.removed).toBe(1)
    expect(mockRpc).toHaveBeenCalledWith('acknowledge_reminders', {
      p_reminder_ids: ['r1'],
    })
  })

  it('모든 전송이 일시 실패하면 ack하지 않고 재시도 대상으로 남긴다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '회의',
        event_start: '2026-04-05T10:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    mockSendNotification.mockRejectedValue(new Error('temporary failure'))

    const res = await POST(makeRequest())
    const body = await res.json()

    expect(body).toEqual({ sent: 0, removed: 0, retry: 1 })
    expect(mockRpc).not.toHaveBeenCalledWith('acknowledge_reminders', expect.anything())
  })

  it('수신 가능한 구독이 없으면 재시도하지 않고 ack한다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_title: '회의',
        event_start: '2026-04-05T10:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [] }),
    }))

    const res = await POST(makeRequest())

    expect(await res.json()).toEqual({ sent: 0, removed: 0, retry: 0 })
    expect(mockRpc).toHaveBeenCalledWith('acknowledge_reminders', {
      p_reminder_ids: ['r1'],
    })
  })

  it('같은 시각의 전용 캘린더 알람은 해당 멤버에게 한 번 발송한다', async () => {
    const claim = {
      reminder_id: 'r1',
      event_title: '개인 일정',
      event_start: '2027-03-31T00:30:00+09:00',
      is_all_day: false,
      family_id: 'f1',
      calendar_id: 'private',
      claim_token: 'shared-claim',
    }
    mockClaimResult = { data: [claim, { ...claim, reminder_id: 'r2' }], error: null }
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', calendar_id: 'private' }] }),
    }))
    const subscriptionQuery = jest.fn().mockResolvedValue({
      data: [
        { id: 'member', endpoint: 'https://member', p256dh: 'k', auth: 'a', user_id: 'u1' },
        { id: 'nonmember', endpoint: 'https://nonmember', p256dh: 'k', auth: 'a', user_id: 'u2' },
      ],
    })
    mockFrom.mockImplementationOnce(() => ({ select: jest.fn().mockReturnThis(), in: subscriptionQuery }))
    mockFrom.mockImplementationOnce(() => ({
      update: jest.fn().mockReturnThis(), in: jest.fn().mockResolvedValue({ error: null }),
    }))
    mockSendNotification.mockResolvedValue({ statusCode: 201 })

    const res = await POST(makeRequest())

    expect(await res.json()).toEqual({ sent: 1, removed: 0, retry: 0 })
    expect(mockFrom).not.toHaveBeenCalledWith('family_members')
    expect(subscriptionQuery).toHaveBeenCalledWith('user_id', ['u1'])
    expect(mockSendNotification).toHaveBeenCalledTimes(1)
    expect(mockSendNotification.mock.calls[0][0].endpoint).toBe('https://member')
    expect(mockRpc).toHaveBeenCalledWith('acknowledge_reminders', {
      p_reminder_ids: ['r1', 'r2'],
      p_claim_tokens: ['shared-claim'],
    })
  })

  it('claim 결과에 event_id가 있으면 딥링크 URL에 event 파라미터를 포함한다', async () => {
    mockClaimResult = {
      data: [{
        reminder_id: 'r1',
        event_id: 'evt-42',
        event_title: '회의',
        event_start: '2026-04-22T23:00:00Z',
        is_all_day: false,
        family_id: 'f1',
      }],
      error: null,
    }
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [{ user_id: 'u1', family_id: 'f1' }] }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }],
      }),
    }))
    mockFrom.mockImplementationOnce(() => ({
      update: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ error: null }),
    }))
    mockSendNotification.mockResolvedValue({ statusCode: 201 })

    await POST(makeRequest())

    const payload = JSON.parse(mockSendNotification.mock.calls[0][1] as string)
    expect(payload.url).toBe('/calendar?date=2026-04-23&event=evt-42')
  })
})
