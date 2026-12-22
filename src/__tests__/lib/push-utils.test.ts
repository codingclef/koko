/**
 * @jest-environment node
 */
import { dispatchPushNotifications, sendEventNotification } from '@/lib/push-utils'

const mockRpc = jest.fn()
const mockFrom = jest.fn()
const mockSend = jest.fn()
jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args), from: (...args: unknown[]) => mockFrom(...args) },
}))
jest.mock('@/lib/webpush', () => ({ __esModule: true, default: { sendNotification: (...args: unknown[]) => mockSend(...args) } }))

const subscriptions = ['active', 'revoked'].map((id) => ({ id, endpoint: `https://push.example/${id}`, p256dh: 'key', auth: 'auth' }))
beforeEach(() => {
  jest.clearAllMocks()
  mockRpc.mockResolvedValue({ data: ['active'], error: null })
  mockSend.mockResolvedValue({ statusCode: 201 })
  mockFrom.mockReturnValue({ update: jest.fn().mockReturnThis(), in: jest.fn().mockResolvedValue({ error: null }) })
})

it('권한이 회수된 구독은 발송/삭제하지 않고 활성 구독만 발송한다', async () => {
  expect(await dispatchPushNotifications(subscriptions, 'payload')).toEqual({ sent: 1, removed: 0, failed: 0 })
  expect(mockRpc).toHaveBeenCalledWith('get_active_push_subscription_ids', { p_subscription_ids: ['active', 'revoked'] })
  expect(mockSend).toHaveBeenCalledTimes(1)
  expect(mockSend.mock.calls[0][0].endpoint).toBe('https://push.example/active')
  expect(mockFrom().in).toHaveBeenCalledWith('id', ['active'])
})

it('전체 구독이 회수되면 발송이나 구독 변경을 하지 않는다', async () => {
  mockRpc.mockResolvedValue({ data: [], error: null })
  expect(await dispatchPushNotifications(subscriptions, 'payload')).toEqual({ sent: 0, removed: 0, failed: 0 })
  expect(mockSend).not.toHaveBeenCalled()
  expect(mockFrom).not.toHaveBeenCalled()
})

it('권한 조회 실패 시 발송을 중단한다', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'DB unavailable' } })
  await expect(dispatchPushNotifications(subscriptions, 'payload')).rejects.toThrow('Push recipient access lookup failed')
  expect(mockSend).not.toHaveBeenCalled()
  expect(mockFrom).not.toHaveBeenCalled()
})

it('구독이 없으면 추가 조회를 하지 않는다', async () => {
  expect(await dispatchPushNotifications([], 'payload')).toEqual({ sent: 0, removed: 0, failed: 0 })
  expect(mockRpc).not.toHaveBeenCalled()
})

it('공급자 오류에는 건수만 기록하고 만료 구독 정리 동작은 그대로 유지한다', async () => {
  mockRpc.mockResolvedValue({ data: ['active', 'revoked'], error: null })
  mockSend
    .mockRejectedValueOnce({ statusCode: 410, body: 'private-provider-body' })
    .mockRejectedValueOnce({ statusCode: 503, message: 'private-provider-message' })
  const remove = { delete: jest.fn().mockReturnThis(), in: jest.fn().mockResolvedValue({ error: null }) }
  mockFrom.mockReturnValueOnce(remove)
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(await dispatchPushNotifications(subscriptions, 'private-payload-marker'))
      .toEqual({ sent: 0, removed: 1, failed: 1 })
    expect(mockSend).toHaveBeenCalledTimes(2)
    expect(mockFrom.mock.calls).toEqual([['push_subscriptions']])
    expect(remove.delete).toHaveBeenCalledTimes(1)
    expect(remove.in).toHaveBeenCalledWith('id', ['active'])
    expect(log.mock.calls).toEqual([['[push-utils] delivery_failed', { count: 1 }]])
  } finally {
    log.mockRestore()
  }
})

describe('sendEventNotification', () => {
  it('UTC 자정 직전(KST 자정) 일정 날짜를 REMINDER_TIME_ZONE 기준으로 포맷한다', async () => {
    const memberSelect = {
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockResolvedValue({ data: [{ user_id: 'member-2' }], error: null }),
    }
    const prefSelect = {
      in: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: [], error: null }),
    }
    const subSelect = {
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub-1', endpoint: 'https://push.example/1', p256dh: 'key', auth: 'auth' }],
        error: null,
      }),
    }
    const subUpdate = { in: jest.fn().mockResolvedValue({ error: null }) }

    mockFrom
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(memberSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(prefSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(subSelect) })
      .mockReturnValueOnce({ update: jest.fn().mockReturnValue(subUpdate) })
    mockRpc.mockResolvedValue({ data: ['sub-1'], error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'created',
      eventTitle: '아침 진료',
      // 2026-04-16T15:00:00Z === 2026-04-17 00:00:00 KST/JST
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    expect(mockSend).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; body: string }
    expect(payload.title).toBe('새 일정이 추가됐어요')
    expect(payload.body).toBe('아침 진료 · 4월 17일')
  })

  it('notify_event_changes가 false인 사용자는 일정 변경 푸시 대상에서 제외한다', async () => {
    const memberSelect = {
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockResolvedValue({
        data: [{ user_id: 'member-2' }, { user_id: 'member-3' }],
        error: null,
      }),
    }
    const prefSelect = {
      in: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({
        data: [{ user_id: 'member-2' }],
        error: null,
      }),
    }
    const subIn = jest.fn().mockResolvedValue({
      data: [{ id: 'sub-3', endpoint: 'https://push.example/3', p256dh: 'key', auth: 'auth' }],
      error: null,
    })
    const subUpdate = { in: jest.fn().mockResolvedValue({ error: null }) }

    mockFrom
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(memberSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(prefSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue({ in: subIn }) })
      .mockReturnValueOnce({ update: jest.fn().mockReturnValue(subUpdate) })
    mockRpc.mockResolvedValue({ data: ['sub-3'], error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'updated',
      eventTitle: '가족 식사',
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    expect(subIn).toHaveBeenCalledWith('user_id', ['member-3'])
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  it('삭제 알림은 날짜 없이 제목만 본문에 포함한다', async () => {
    const memberSelect = {
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockResolvedValue({ data: [{ user_id: 'member-2' }], error: null }),
    }
    const prefSelect = {
      in: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: [], error: null }),
    }
    const subSelect = {
      in: jest.fn().mockResolvedValue({
        data: [{ id: 'sub-1', endpoint: 'https://push.example/1', p256dh: 'key', auth: 'auth' }],
        error: null,
      }),
    }
    const subUpdate = { in: jest.fn().mockResolvedValue({ error: null }) }

    mockFrom
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(memberSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(prefSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(subSelect) })
      .mockReturnValueOnce({ update: jest.fn().mockReturnValue(subUpdate) })
    mockRpc.mockResolvedValue({ data: ['sub-1'], error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: 'cal-1',
      actorUserId: 'member-1',
      action: 'deleted',
      eventTitle: '취소된 약속',
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; body: string }
    expect(payload.title).toBe('일정이 삭제됐어요')
    expect(payload.body).toBe('취소된 약속')
  })
})
