/**
 * @jest-environment node
 */
jest.mock('next/server', () => {
  const actual = jest.requireActual('next/server')
  return {
    ...actual,
    after: (callback: () => unknown) => callback(),
  }
})

import { POST } from '@/app/api/events/route'
import { PATCH, DELETE } from '@/app/api/events/[id]/route'
import { NextRequest } from 'next/server'

const mockSendEventNotification = jest.fn()
jest.mock('@/lib/push-utils', () => ({
  sendEventNotification: (...args: unknown[]) => mockSendEventNotification(...args),
}))

const mockGetClaims = jest.fn()
const mockRpc = jest.fn()
const mockReadFollowingRule = jest.fn()
const mockFrom = jest.fn()

jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    auth: { getClaims: (token: unknown) => mockGetClaims(token) },
    rpc: (fn: unknown, args: unknown) => fn === 'get_app_access'
      ? Promise.resolve({ data: { email: 'actor@test.com', app_role: 'member', family_id: 'fam-1' }, error: null })
      : fn === 'get_following_event_rule_authorized'
        ? mockReadFollowingRule(args)
        : mockRpc(fn, args),
    from: (table: unknown) => mockFrom(table),
  },
}))

const ACTOR_USER_ID = 'actor-user'
const FAMILY_ID     = 'fam-1'
const SERIES_ID     = 'series-1'
const EVENT_ID      = 'evt-1'

let mockStoredRule: Record<string, unknown> | null = {
  freq: 'weekly', interval: 1, end_date: null,
  lunar_month: null, lunar_day: null, lunar_leap: null,
}
function makeFirstEventChain() {
  return {
    select: () => ({
      eq: () => ({
        order: () => ({
          limit: () => ({
            single: () => Promise.resolve({ data: { family_id: FAMILY_ID, calendar_id: null }, error: null }),
          }),
        }),
      }),
    }),
  }
}

function makeRequest(method: string, url: string, body?: Record<string, unknown>, token = 'valid-token') {
  return new NextRequest(url, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  })
}

// Complete editor envelope exactly as a currently open editor would supply it.
const REV = '2026-04-10T12:00:00.123456Z'
const PREVIOUS_SERIES = 'ab000000-0000-4000-a000-000000000001'
function checkedRequest(method: string, url: string, raw: Record<string, unknown>) {
  const day = String(raw.localStartDate ?? raw.anchorOccurrenceDate)
  const start = String(raw.startAt ?? day + 'T09:00:00.000Z')
  return makeRequest(method, url, {
    expectedSeriesId: PREVIOUS_SERIES, expectedRevision: REV,
    expectedRule: { ...(mockStoredRule ?? {}), id: PREVIOUS_SERIES, days_of_week: null, day_of_month: null },
    localStartDate: day, localEndDate: day, startAt: start, endAt: raw.endAt ?? start,
    followingIntent: { startDateChanged: day !== raw.anchorOccurrenceDate, clockChanged: false, durationChanged: false },
    ...raw,
  })
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
  mockGetClaims.mockResolvedValue({
    data: { claims: { sub: ACTOR_USER_ID, email: 'actor@test.com' } },
    error: null,
  })
  mockSendEventNotification.mockResolvedValue(undefined)
  mockFrom.mockImplementation(makeFirstEventChain)
  mockReadFollowingRule.mockImplementation(async () => ({ data: mockStoredRule, error: null }))
  mockStoredRule = {
    freq: 'weekly', interval: 1, end_date: null,
    lunar_month: null, lunar_day: null, lunar_leap: null,
  }
})

// ── POST: recurring ──────────────────────────────────────────

describe('POST /api/events (recurring)', () => {
  const recurringBody = {
    calendarId: null,
    title: '주간 회의',
    description: null,
    startAt: '2026-04-17T09:00:00.000Z',
    endAt: '2026-04-17T10:00:00.000Z',
    isAllDay: false,
    reminderMinutes: [],
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [5] },
  }

  beforeEach(() => {
    mockFrom.mockReturnValue(makeFirstEventChain())
  })

  it('create_recurring_series_authorized RPC를 호출한다', async () => {
    mockRpc.mockResolvedValue({ data: [{ series_id: SERIES_ID, event_count: 52 }], error: null })
    const res = await POST(makeRequest('POST', 'http://localhost/api/events', recurringBody))
    expect(res.status).toBe(201)
    expect(mockRpc).toHaveBeenCalledWith(
      'create_recurring_series_authorized',
      expect.objectContaining({
        p_actor_user_id: ACTOR_USER_ID,
        p_freq: 'weekly',
        p_interval: 1,
        p_days_of_week: [5],
      })
    )
  })

  it('RPC 결과로 seriesId와 eventCount를 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: [{ series_id: SERIES_ID, event_count: 52 }], error: null })
    const res = await POST(makeRequest('POST', 'http://localhost/api/events', recurringBody))
    const json = await res.json() as { seriesId: string; eventCount: number }
    expect(json.seriesId).toBe(SERIES_ID)
    expect(json.eventCount).toBe(52)
  })

  it('no_family 에러는 403을 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'no_family' } })
    const res = await POST(makeRequest('POST', 'http://localhost/api/events', recurringBody))
    expect(res.status).toBe(403)
  })

  it('매년 반복 종료일 +20년은 허용하고 +20년 초과는 400을 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: [{ series_id: SERIES_ID, event_count: 21 }], error: null })
    const ok = await POST(makeRequest('POST', 'http://localhost/api/events', {
      ...recurringBody,
      recurrence: { freq: 'yearly', interval: 1, endDate: '2046-04-17' },
    }))
    expect(ok.status).toBe(201)

    const over = await POST(makeRequest('POST', 'http://localhost/api/events', {
      ...recurringBody,
      recurrence: { freq: 'yearly', interval: 1, endDate: '2046-04-18' },
    }))
    expect(over.status).toBe(400)
  })

  it('매주 반복 종료일 +2년 초과와 시작일 이전 종료일은 400을 반환한다', async () => {
    const over = await POST(makeRequest('POST', 'http://localhost/api/events', {
      ...recurringBody,
      recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [5], endDate: '2028-04-18' },
    }))
    expect(over.status).toBe(400)

    const before = await POST(makeRequest('POST', 'http://localhost/api/events', {
      ...recurringBody,
      recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [5], endDate: '2026-04-16' },
    }))
    expect(before.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('recurrence 없으면 create_event_authorized RPC를 사용한다', async () => {
    mockRpc.mockResolvedValue({ data: [{ id: EVENT_ID, family_id: FAMILY_ID }], error: null })
    const bodyWithoutRecurrence = { ...recurringBody, recurrence: undefined }
    await POST(makeRequest('POST', 'http://localhost/api/events', bodyWithoutRecurrence))
    expect(mockRpc).toHaveBeenCalledWith('create_event_authorized', expect.anything())
  })
})

// ── PATCH: regular event conversion ──────────────────────────

describe('PATCH /api/events/[id] (regular -> recurring)', () => {
  const conversionBody = {
    calendarId: null,
    title: '주간 회의',
    description: '회의 메모',
    startAt: '2099-04-17T09:00:00.000Z',
    endAt: '2099-04-17T10:00:00.000Z',
    localStartDate: '2099-04-17',
    localEndDate: '2099-04-17',
    isAllDay: false,
    reminderMinutes: [10],
    labelColor: null,
    recurrence: { freq: 'weekly', interval: 1 },
  }

  it('scope 없는 recurrence 객체는 원자 전환 RPC를 호출한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true,
        family_id: FAMILY_ID,
        new_calendar_id: null,
        new_title: '주간 회의',
        new_start_at: '2099-04-17T09:00:00.000Z',
        series_id: SERIES_ID,
        event_count: 53,
      },
      error: null,
    })

    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, conversionBody),
      makeParams(EVENT_ID)
    )

    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'convert_event_to_recurring_series_authorized',
      expect.objectContaining({
        p_actor_user_id: ACTOR_USER_ID,
        p_event_id: EVENT_ID,
        p_local_start_date: '2099-04-17',
        p_local_end_date: '2099-04-17',
        p_freq: 'weekly',
        p_interval: 1,
        p_days_of_week: [],
        p_today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      })
    )
    expect(mockSendEventNotification).toHaveBeenCalledTimes(1)
    expect(mockSendEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'updated', eventTitle: '주간 회의' })
    )
  })

  it('이미 반복 전환된 stale 요청은 409를 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'already_recurring' } })

    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, conversionBody),
      makeParams(EVENT_ID)
    )

    expect(res.status).toBe(409)
    expect(mockSendEventNotification).not.toHaveBeenCalled()
  })

  it('여러 날 일정 전환은 RPC 호출 전에 400을 반환한다', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        localEndDate: '2099-04-18',
        endAt: '2099-04-18T10:00:00.000Z',
      }),
      makeParams(EVENT_ID)
    )

    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('timestamp와 local date가 다르면 RPC 호출 전에 400을 반환한다', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        localStartDate: '2099-04-18',
        localEndDate: '2099-04-18',
      }),
      makeParams(EVENT_ID)
    )

    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('주간 반복 요일에 시작 요일이 없으면 400을 반환한다', async () => {
    const startDay = new Date(`${conversionBody.localStartDate}T00:00:00Z`).getUTCDay()
    const otherDay = (startDay + 1) % 7
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [otherDay] },
      }),
      makeParams(EVENT_ID)
    )

    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })
  it('매년 반복 전환은 종료일 +20년을 허용하고 초과는 400을 반환한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true, family_id: FAMILY_ID, new_calendar_id: null,
        new_title: '주간 회의', new_start_at: '2099-04-17T09:00:00.000Z',
        series_id: SERIES_ID, event_count: 21,
      },
      error: null,
    })
    const ok = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        recurrence: { freq: 'yearly', interval: 1, endDate: '2119-04-17' },
      }),
      makeParams(EVENT_ID)
    )
    expect(ok.status).toBe(204)

    const over = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        recurrence: { freq: 'yearly', interval: 1, endDate: '2119-04-18' },
      }),
      makeParams(EVENT_ID)
    )
    expect(over.status).toBe(400)
  })

  it('매주 반복 전환은 종료일 +2년 초과를 400으로 거부한다', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        ...conversionBody,
        recurrence: { freq: 'weekly', interval: 1, endDate: '2101-04-18' },
      }),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/events/[id] (series scope)', () => {
  it('이후 수정은 검증된 시리즈·회차로 원자적 분할을 요청한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-17T09:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({ actor: ACTOR_USER_ID, expected_series: PREVIOUS_SERIES, expected_revision: REV, cutoff: '2026-04-17', rule_patch: null })
    )
  })

  it('scope=single이면 update_series_authorized를 호출한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-18T09:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'single',
      anchorOccurrenceDate: '2026-04-17',
      startAt: '2026-04-18T09:00:00.000Z',
      endAt: '2026-04-18T10:00:00.000Z',
    }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'update_series_authorized',
      expect.objectContaining({
        p_scope: 'single',
        p_start_at: '2026-04-18T09:00:00.000Z',
        p_end_at: '2026-04-18T10:00:00.000Z',
      })
    )
  })

  it('scope=all이면 update_series_authorized를 호출한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '전체 회의', new_start_at: '2026-04-17T11:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      title: '전체 회의',
      scope: 'all',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
      startTime: '11:00:00',
      endTime: '12:00:00',
    }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'update_series_authorized',
      expect.objectContaining({
        p_scope: 'all',
        p_anchor_occurrence_date: '2026-04-17',
        p_start_time: '11:00:00',
        p_end_time: '12:00:00',
      })
    )
  })

  it('반복 일정의 reminderMinutes만 변경하면 알림을 보내지 않는다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: false, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-17T09:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      reminderMinutes: [30],
      scope: 'all',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
    }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockSendEventNotification).not.toHaveBeenCalled()
  })

  it('반복 일정의 labelColor만 변경하면 알림을 보내지 않는다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: false, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-17T09:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      labelColor: '#10b981',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockSendEventNotification).not.toHaveBeenCalled()
  })

  it('반복 일정의 제목 변경은 알림을 보낸다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '새 회의', new_start_at: '2026-04-17T09:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      title: '새 회의',
      scope: 'all',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
    }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockSendEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'updated', eventTitle: '새 회의' })
    )
  })

  it('scope=following인 종일 일정은 localStartDate 기준으로 날짜 유지 여부를 판단한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-17T00:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      localEndDate: '2026-04-17',
      startAt: '2026-04-16T15:00:00.000Z',
      endAt: '2026-04-16T15:00:00.000Z',
      isAllDay: true,
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({ cutoff: '2026-04-17', first_day: '2026-04-17',
        wanted: expect.objectContaining({ isAllDay: true, startAt: '2026-04-16T15:00:00.000Z', clockChanged: false }) })
    )
  })

  it('following scope에서 날짜 이동을 요청하면 안전한 분할을 요청한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true,
        family_id: FAMILY_ID,
        new_calendar_id: null,
        new_title: '회의',
        new_start_at: '2026-04-18T09:00:00.000Z',
        series_id: 'series-2',
        old_series_id: SERIES_ID,
      },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-18',
      startAt: '2026-04-18T09:00:00.000Z',
      endAt: '2026-04-18T10:00:00.000Z',
      recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [6] },
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({ cutoff: '2026-04-17', first_day: '2026-04-18', rule_patch: expect.objectContaining({ freq: 'weekly', interval: 1, daysOfWeek: [6], endDate: null }),
        wanted: expect.objectContaining({ startAt: '2026-04-18T09:00:00.000Z', endAt: '2026-04-18T10:00:00.000Z' }) })
    )
    expect(mockSendEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'updated', eventStartAt: '2026-04-18T09:00:00.000Z' })
    )
  })

  it('following scope에서 반복 규칙 변경을 요청하면 안전한 분할을 요청한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true,
        family_id: FAMILY_ID,
        new_calendar_id: null,
        new_title: '회의',
        new_start_at: '2026-04-17T09:00:00.000Z',
        series_id: 'series-2',
        old_series_id: SERIES_ID,
      },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      startAt: '2026-04-17T09:00:00.000Z',
      endAt: '2026-04-17T10:00:00.000Z',
      recurrence: { freq: 'weekly', interval: 2, daysOfWeek: [5], endDate: '2026-06-12' },
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({ cutoff: '2026-04-17', first_day: '2026-04-17', rule_patch: expect.objectContaining({ freq: 'weekly', interval: 2, daysOfWeek: [5], endDate: '2026-06-12' }),
        wanted: expect.objectContaining({ startAt: '2026-04-17T09:00:00.000Z', endAt: '2026-04-17T10:00:00.000Z' }) })
    )
  })

  it('following scope에서 반복 종료일 제거를 요청하면 end date update flag와 null을 전달한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true,
        family_id: FAMILY_ID,
        new_calendar_id: null,
        new_title: '회의',
        new_start_at: '2026-04-17T09:00:00.000Z',
        series_id: 'series-2',
        old_series_id: SERIES_ID,
      },
      error: null,
    })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-17',
      startAt: '2026-04-17T09:00:00.000Z',
      recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [5] },
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({
        rule_patch: expect.objectContaining({ endDate: null }),
      })
    )
  })

  it('following 날짜 이동 split이 생성할 occurrence가 없으면 400을 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'no_future_occurrences' } })
    const body = {
      title: '회의',
      scope: 'following',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-18',
      startAt: '2026-04-18T09:00:00.000Z',
      recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [6], endDate: '2026-04-17' },
    }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(400)
    expect(mockSendEventNotification).not.toHaveBeenCalled()
  })

  it('following split에서 상한을 넘는 종료일은 RPC 호출 전에 400을 반환한다', async () => {
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        title: '회의',
        scope: 'following',
        anchorOccurrenceDate: '2026-04-17',
        localStartDate: '2026-04-17',
        startAt: '2026-04-17T09:00:00.000Z',
        recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [5], endDate: '2028-04-18' },
      }),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('following split에서 freq 없이 형식이 잘못된 종료일은 400을 반환한다', async () => {
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        title: '회의',
        scope: 'following',
        anchorOccurrenceDate: '2026-04-17',
        localStartDate: '2026-04-17',
        startAt: '2026-04-17T09:00:00.000Z',
        recurrence: { endDate: 'not-a-date' },
      }),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('following split에서 매년 반복 종료일 +20년은 허용한다', async () => {
    mockRpc.mockResolvedValue({
      data: {
        is_changed: true, family_id: FAMILY_ID, new_calendar_id: null,
        new_title: '회의', new_start_at: '2026-04-17T09:00:00.000Z',
        series_id: 'series-2', old_series_id: SERIES_ID,
      },
      error: null,
    })
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
        title: '회의',
        scope: 'following',
        anchorOccurrenceDate: '2026-04-17',
        localStartDate: '2026-04-17',
        startAt: '2026-04-17T09:00:00.000Z',
        recurrence: { freq: 'yearly', interval: 1, endDate: '2046-04-17' },
      }),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_following_event_edit_authorized',
      expect.objectContaining({ rule_patch: expect.objectContaining({ endDate: '2046-04-17' }) })
    )
  })

  it('all scope에서 날짜 이동을 요청하면 400을 반환한다', async () => {
    const body = {
      title: '회의',
      scope: 'all',
      anchorOccurrenceDate: '2026-04-17',
      localStartDate: '2026-04-18',
      startAt: '2026-04-18T09:00:00.000Z',
    }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('scope 없으면 update_event_authorized를 사용한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: false, family_id: FAMILY_ID, new_calendar_id: null, new_title: '회의', new_start_at: '2026-04-17T09:00:00Z' },
      error: null,
    })
    const body = { title: '회의' }
    const res = await PATCH(
      makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('update_event_authorized', expect.anything())
  })

  it('not_found는 404를 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'not_found' } })
    const body = { title: '회의', scope: 'following', anchorOccurrenceDate: '2026-04-17' }
    const res = await PATCH(
      checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, body),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(404)
  })
})

// ── DELETE: series scope ──────────────────────────────────────

describe('DELETE /api/events/[id] (series scope)', () => {
  const seriesDeleteResult = {
    family_id: FAMILY_ID, calendar_id: null, title: '주간 회의',
    start_at: '2026-04-17T09:00:00Z', series_id: SERIES_ID, scope: 'following',
  }

  it('scope=all이면 delete_series_authorized를 호출한다', async () => {
    mockRpc.mockResolvedValue({ data: seriesDeleteResult, error: null })
    const res = await DELETE(
      makeRequest('DELETE', `http://localhost/api/events/${EVENT_ID}?scope=all`),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'delete_series_authorized',
      expect.objectContaining({ p_scope: 'all', p_event_id: EVENT_ID })
    )
  })

  it('scope=single이면 delete_series_authorized(single)을 호출한다', async () => {
    mockRpc.mockResolvedValue({ data: { ...seriesDeleteResult, scope: 'single' }, error: null })
    const res = await DELETE(
      makeRequest('DELETE', `http://localhost/api/events/${EVENT_ID}?scope=single`),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'delete_series_authorized',
      expect.objectContaining({ p_scope: 'single' })
    )
  })

  it('scope=following이면 delete_series_authorized(following)을 호출한다', async () => {
    mockRpc.mockResolvedValue({ data: { ...seriesDeleteResult, scope: 'following' }, error: null })
    const res = await DELETE(
      makeRequest('DELETE', `http://localhost/api/events/${EVENT_ID}?scope=following&anchorOccurrenceDate=2026-04-24`),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith(
      'delete_series_authorized',
      expect.objectContaining({
        p_scope: 'following',
        p_anchor_occurrence_date: '2026-04-24',
      })
    )
  })

  it('scope 없으면 delete_event_authorized (hard delete)를 사용한다', async () => {
    mockRpc.mockResolvedValue({
      data: { family_id: FAMILY_ID, calendar_id: null, title: '회의', start_at: '2026-04-17T09:00:00Z' },
      error: null,
    })
    const res = await DELETE(
      makeRequest('DELETE', `http://localhost/api/events/${EVENT_ID}`),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('delete_event_authorized', expect.anything())
  })

  it('forbidden은 403을 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'forbidden' } })
    const res = await DELETE(
      makeRequest('DELETE', `http://localhost/api/events/${EVENT_ID}?scope=all`),
      makeParams(EVENT_ID)
    )
    expect(res.status).toBe(403)
  })
})

describe('lunar yearly recurrence API', () => {
  const lunarRule = {
    freq: 'lunar_yearly', interval: 1, end_date: null,
    lunar_month: 8, lunar_day: 15, lunar_leap: false,
  }

  it('POST 음력 매년은 날짜 목록을 계산해 새 RPC를 호출한다', async () => {
    mockRpc.mockResolvedValue({ data: [{ series_id: SERIES_ID, event_count: 5 }], error: null })
    const res = await POST(makeRequest('POST', 'http://localhost/api/events', {
      calendarId: null, title: '추석', description: null,
      startAt: '2026-09-25T00:00:00.000Z', endAt: '2026-09-25T00:00:00.000Z',
      isAllDay: true, reminderMinutes: [],
      recurrence: { freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false, endDate: '2030-12-31' },
    }))
    expect(res.status).toBe(201)
    expect(mockRpc).toHaveBeenCalledWith('create_lunar_recurring_series_authorized',
      expect.objectContaining({
        p_lunar_month: 8, p_lunar_day: 15, p_lunar_leap: false,
        p_occurrence_dates: ['2026-09-25', '2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12'],
      }))
  })

  it('POST 음력 간격이 1이 아니면 400을 반환한다', async () => {
    const res = await POST(makeRequest('POST', 'http://localhost/api/events', {
      calendarId: null, title: '추석', description: null,
      startAt: '2026-09-25T00:00:00.000Z', endAt: '2026-09-25T00:00:00.000Z',
      isAllDay: true, reminderMinutes: [],
      recurrence: { freq: 'lunar_yearly', interval: 2 },
    }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('PATCH 변환 음력 매년은 convert lunar RPC를 호출한다', async () => {
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '추석', new_start_at: '2027-09-15T00:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const res = await PATCH(makeRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      calendarId: null, title: '추석', description: null,
      startAt: '2027-09-15T00:00:00.000Z', endAt: '2027-09-15T00:00:00.000Z',
      localStartDate: '2027-09-15', localEndDate: '2027-09-15',
      isAllDay: true, reminderMinutes: [],
      recurrence: { freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false, endDate: '2030-12-31' },
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('convert_lunar_event_to_recurring_series_authorized',
      expect.objectContaining({
        p_occurrence_dates: ['2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12'],
      }))
  })

  it('음력 시리즈 following 날짜 이동은 400으로 거부한다', async () => {
    mockStoredRule = { ...lunarRule }
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석', scope: 'following', anchorOccurrenceDate: '2027-09-15',
      localStartDate: '2027-09-16',
      startAt: '2027-09-16T00:00:00.000Z', endAt: '2027-09-16T00:00:00.000Z', isAllDay: true,
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('음력 시리즈 규칙 편집은 저장된 기준일로 split lunar RPC를 호출한다', async () => {
    mockStoredRule = { ...lunarRule }
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '추석', new_start_at: '2027-09-15T00:00:00Z', series_id: 'series-2' },
      error: null,
    })
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석', scope: 'following', anchorOccurrenceDate: '2027-09-15',
      localStartDate: '2027-09-15',
      startAt: '2027-09-15T00:00:00.000Z', endAt: '2027-09-15T00:00:00.000Z', isAllDay: true,
      recurrence: { freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false, endDate: '2030-12-31' },
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('apply_following_event_edit_authorized',
      expect.objectContaining({
        rule_patch: expect.objectContaining({ lunarMonth: 8 }),
        lunar_dates: ['2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12'],
      }))
  })

  it('양력에서 음력으로 전환하며 날짜를 옮기는 것은 허용한다', async () => {
    mockStoredRule = { freq: 'yearly', interval: 1, end_date: null, lunar_month: null, lunar_day: null, lunar_leap: null }
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '추석', new_start_at: '2027-09-15T00:00:00Z', series_id: 'series-2' },
      error: null,
    })
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석', scope: 'following', anchorOccurrenceDate: '2027-09-10',
      localStartDate: '2027-09-15',
      startAt: '2027-09-15T00:00:00.000Z', endAt: '2027-09-15T00:00:00.000Z', isAllDay: true,
      recurrence: { freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false, endDate: '2030-12-31' },
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('apply_following_event_edit_authorized',
      expect.anything())
  })

  it('음력에서 양력으로 전환하며 날짜를 옮기면 양력 split RPC를 호출한다', async () => {
    mockStoredRule = { ...lunarRule }
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '추석', new_start_at: '2027-09-20T00:00:00Z', series_id: 'series-2' },
      error: null,
    })
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석', scope: 'following', anchorOccurrenceDate: '2027-09-15',
      localStartDate: '2027-09-20',
      startAt: '2027-09-20T00:00:00.000Z', endAt: '2027-09-20T00:00:00.000Z', isAllDay: true,
      recurrence: { freq: 'yearly', interval: 1, endDate: '2030-12-31' },
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('apply_following_event_edit_authorized',
      expect.objectContaining({ rule_patch: expect.objectContaining({freq: 'yearly'}), first_day: '2027-09-20' }))
  })

  it('음력 시리즈 제목만 바꾸는 following 편집은 기존 회차를 보존하는 분할을 요청한다', async () => {
    mockStoredRule = { ...lunarRule }
    mockRpc.mockResolvedValue({
      data: { is_changed: true, family_id: FAMILY_ID, new_calendar_id: null, new_title: '추석 모임', new_start_at: '2027-09-15T00:00:00Z', series_id: SERIES_ID },
      error: null,
    })
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석 모임', scope: 'following', anchorOccurrenceDate: '2027-09-15',
      localStartDate: '2027-09-15',
      startAt: '2027-09-15T00:00:00.000Z', endAt: '2027-09-15T00:00:00.000Z', isAllDay: true,
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(204)
    expect(mockRpc).toHaveBeenCalledWith('apply_following_event_edit_authorized',
      expect.objectContaining({ rule_patch: null, lunar_dates: null, wanted: expect.objectContaining({ title: '추석 모임' }) }))
    expect(mockRpc).not.toHaveBeenCalledWith(
      'split_lunar_recurring_series_following_authorized', expect.anything())
  })

  it('저장된 규칙 조회가 실패하면 500을 반환하고 RPC를 호출하지 않는다', async () => {
    mockStoredRule = { ...lunarRule }
    mockReadFollowingRule.mockResolvedValueOnce({ data: null, error: { message: 'lookup failed' } })
    const res = await PATCH(checkedRequest('PATCH', `http://localhost/api/events/${EVENT_ID}`, {
      title: '추석', scope: 'following', anchorOccurrenceDate: '2027-09-15',
      localStartDate: '2027-09-15',
      startAt: '2027-09-15T00:00:00.000Z', endAt: '2027-09-15T00:00:00.000Z', isAllDay: true,
      recurrence: { freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false, endDate: '2030-12-31' },
    }), makeParams(EVENT_ID))
    expect(res.status).toBe(500)
    expect(mockRpc).not.toHaveBeenCalled()
  })
})


it('이후 회차의 권한이 없으면 반복 규칙이나 변경을 처리하지 않는다', async () => {
  mockReadFollowingRule.mockResolvedValueOnce({ data: null, error: { message: 'forbidden' } })
  const response = await PATCH(
    checkedRequest('PATCH', 'http://localhost/api/events/evt-1', {
      scope: 'following', startAt: '2026-12-18T00:00:00.000Z',
      localStartDate: '2026-12-18', anchorOccurrenceDate: '2026-12-17',
    }),
    makeParams(EVENT_ID),
  )
  expect(response.status).toBe(403)
  expect(mockReadFollowingRule).toHaveBeenCalledWith({
    p_actor_user_id: ACTOR_USER_ID, p_event_id: EVENT_ID, p_anchor_date: '2026-12-17',
  })
  expect(mockRpc).not.toHaveBeenCalled()
  expect(mockSendEventNotification).not.toHaveBeenCalled()
})

it.each([null, { freq: 'unknown' }])('저장된 반복 규칙이 없거나 잘못되면 변경하지 않는다: %p', async (data) => {
  mockReadFollowingRule.mockResolvedValueOnce({ data, error: null })
  const response = await PATCH(
    checkedRequest('PATCH', 'http://localhost/api/events/evt-1', {
      scope: 'following', startAt: '2026-12-18T00:00:00.000Z',
      localStartDate: '2026-12-18', anchorOccurrenceDate: '2026-12-17',
    }),
    makeParams(EVENT_ID),
  )
  expect(response.status).toBe(500)
  expect(mockRpc).not.toHaveBeenCalled()
  expect(mockSendEventNotification).not.toHaveBeenCalled()
})

it('구버전 요청은 자동 보정하지 않고 409를 반환한다', async () => {
  const r = await PATCH(makeRequest('PATCH', 'http://localhost/api/events/evt-1',
    {scope: 'following',anchorOccurrenceDate: '2026-04-17', title:'임시'}),
    makeParams(EVENT_ID))
  expect(r.status).toBe(409)
  expect(mockRpc).not.toHaveBeenCalled()
  expect(mockSendEventNotification).not.toHaveBeenCalled()
})
