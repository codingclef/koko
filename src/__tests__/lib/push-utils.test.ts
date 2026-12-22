/**
 * @jest-environment node
 */
import { buildCalendarDeepLinkUrl, dispatchPushNotifications, sendEventNotification } from '@/lib/push-utils'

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

describe('buildCalendarDeepLinkUrl', () => {
  it('REMINDER_TIME_ZONE 기준으로 날짜와 eventId를 포함한 딥링크 URL을 생성한다', () => {
    // 2026-04-16T15:00:00Z === 2026-04-17 00:00:00 Asia/Tokyo
    expect(buildCalendarDeepLinkUrl('2026-04-16T15:00:00.000Z', 'evt-1')).toBe('/calendar?date=2026-04-17&event=evt-1')
    expect(buildCalendarDeepLinkUrl('2026-04-16T15:00:00.000Z')).toBe('/calendar?date=2026-04-17')
    expect(buildCalendarDeepLinkUrl('invalid-date', 'evt-1')).toBe('/')
  })
})

describe('sendEventNotification', () => {
  function setupEventNotificationMocks(
    actorLookup: {
      data?: { display_name: string } | null
      error?: unknown
      reject?: Error
    } = { data: null, error: null },
    eventLookup?: {
      data?: { is_all_day: boolean } | null
      error?: unknown
      reject?: Error
    }
  ) {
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
    const actorSelect = {
      eq: jest.fn().mockReturnThis(),
      maybeSingle: actorLookup.reject
        ? jest.fn().mockRejectedValue(actorLookup.reject)
        : jest.fn().mockResolvedValue({ data: actorLookup.data ?? null, error: actorLookup.error ?? null }),
    }
    const subUpdate = { in: jest.fn().mockResolvedValue({ error: null }) }

    mockFrom
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(memberSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(prefSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(subSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(actorSelect) })

    if (eventLookup) {
      const eventSelect = {
        eq: jest.fn().mockReturnThis(),
        maybeSingle: eventLookup.reject
          ? jest.fn().mockRejectedValue(eventLookup.reject)
          : jest.fn().mockResolvedValue({ data: eventLookup.data ?? null, error: eventLookup.error ?? null }),
      }
      mockFrom.mockReturnValueOnce({ select: jest.fn().mockReturnValue(eventSelect) })
    }

    mockFrom.mockReturnValueOnce({ update: jest.fn().mockReturnValue(subUpdate) })
    mockRpc.mockResolvedValue({ data: ['sub-1'], error: null })
  }

  it('시간 일정은 REMINDER_TIME_ZONE 기준 날짜와 24시간제 시각을 본문에 포함한다', async () => {
    setupEventNotificationMocks({ data: null, error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'created',
      eventId: 'evt-1',
      eventTitle: '아침 진료',
      // 2026-04-16T15:00:00Z === 2026-04-17 00:00 KST/JST
      eventStartAt: '2026-04-16T15:00:00.000Z',
      eventIsAllDay: false,
    })

    expect(mockSend).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; body: string; url: string }
    expect(payload.title).toBe('새 일정이 추가됐어요')
    expect(payload.body).toBe('아침 진료 · 4월 17일 00:00')
    expect(payload.url).toBe('/calendar?date=2026-04-17&event=evt-1')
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
    const actorSelect = {
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    }
    const subUpdate = { in: jest.fn().mockResolvedValue({ error: null }) }

    mockFrom
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(memberSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(prefSelect) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue({ in: subIn }) })
      .mockReturnValueOnce({ select: jest.fn().mockReturnValue(actorSelect) })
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

  it('종일 일정은 본문에 종일 표시를 포함한다', async () => {
    setupEventNotificationMocks({ data: null, error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'created',
      eventId: 'evt-all-day',
      eventTitle: 'BCG예방접종',
      // 2026-01-20T00:00:00+09:00 === 2026-01-19T15:00:00Z
      eventStartAt: '2026-01-19T15:00:00.000Z',
      eventIsAllDay: true,
    })

    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { body: string }
    expect(payload.body).toBe('BCG예방접종 · 1월 20일 종일')
  })

  it('eventIsAllDay가 생략된 수정 알림은 events 테이블에서 is_all_day를 조회해 시간 정보를 포함한다', async () => {
    setupEventNotificationMocks({ data: null, error: null }, { data: { is_all_day: false }, error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'updated',
      eventId: 'evt-partial',
      eventTitle: '소아과 검진',
      // 2026-01-20T05:30:00Z === 2026-01-20 14:30 KST/JST
      eventStartAt: '2026-01-20T05:30:00.000Z',
    })

    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { body: string }
    expect(payload.body).toBe('소아과 검진 · 1월 20일 14:30')
  })

  it('작성자 display_name이 있으면 액션별 제목에 이름을 포함한다', async () => {
    const cases = [
      { action: 'created' as const, eventId: 'evt-1', title: '지민님이 새 일정을 추가했어요', url: '/calendar?date=2026-04-17&event=evt-1' },
      { action: 'updated' as const, eventId: 'evt-2', title: '지민님이 일정을 변경했어요', url: '/calendar?date=2026-04-17&event=evt-2' },
      { action: 'deleted' as const, eventId: 'evt-3', title: '지민님이 일정을 삭제했어요', url: '/calendar?date=2026-04-17' },
    ]

    for (const c of cases) {
      mockSend.mockClear()
      setupEventNotificationMocks({ data: { display_name: '  지민  ' }, error: null })

      await sendEventNotification({
        familyId: 'fam-1',
        calendarId: null,
        actorUserId: 'member-1',
        action: c.action,
        eventId: c.eventId,
        eventTitle: '가족 식사',
        eventStartAt: '2026-04-16T15:00:00.000Z',
        eventIsAllDay: true,
      })

      const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; url: string }
      expect(payload.title).toBe(c.title)
      expect(payload.url).toBe(c.url)
    }
  })

  it('display_name이 공백이거나 조회가 실패해도 기본 제목으로 알림을 발송한다', async () => {
    setupEventNotificationMocks({ data: { display_name: '   ' }, error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'updated',
      eventTitle: '병원 예약',
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    const payload1 = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; body: string; url: string }
    expect(payload1.title).toBe('일정이 변경됐어요')
    expect(payload1.body).toBe('병원 예약 · 4월 17일')
    expect(payload1.url).toBe('/calendar?date=2026-04-17')

    mockSend.mockClear()
    setupEventNotificationMocks({ reject: new Error('lookup failed') })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: null,
      actorUserId: 'member-1',
      action: 'created',
      eventTitle: '병원 예약',
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    const payload2 = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; url: string }
    expect(payload2.title).toBe('새 일정이 추가됐어요')
    expect(payload2.url).toBe('/calendar?date=2026-04-17')
  })

  it('삭제 알림은 날짜 없이 제목만 본문에 포함하고 event 파라미터 없는 딥링크를 사용한다', async () => {
    setupEventNotificationMocks({ data: null, error: null })

    await sendEventNotification({
      familyId: 'fam-1',
      calendarId: 'cal-1',
      actorUserId: 'member-1',
      action: 'deleted',
      eventId: 'evt-deleted',
      eventTitle: '취소된 약속',
      eventStartAt: '2026-04-16T15:00:00.000Z',
    })

    const payload = JSON.parse(mockSend.mock.calls[0][1] as string) as { title: string; body: string; url: string }
    expect(payload.title).toBe('일정이 삭제됐어요')
    expect(payload.body).toBe('취소된 약속')
    expect(payload.url).toBe('/calendar?date=2026-04-17')
  })
})
