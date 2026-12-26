import {
  getCalendars,
  createCalendar,
  updateCalendar,
  deleteCalendar,
  getCalendarMembers,
  getCalendarMembersForCalendars,
  getFamilyMembers,
  getEventsByRange,
  getCalendarEventsForExport,
  getEventSuggestions,
  getReminders,
  moveEventToDate,
} from '@/lib/calendar'

function makeChain(result: { data: unknown; error: unknown }) {
  const p = Promise.resolve(result)
  const chain: Record<string, unknown> = {}
  ;['select', 'insert', 'update', 'delete', 'eq', 'neq', 'in', 'gte', 'lte', 'lt', 'or', 'order', 'is', 'ilike', 'limit', 'range'].forEach((m) => {
    chain[m] = jest.fn().mockReturnValue(chain)
  })
  chain.single = jest.fn().mockReturnValue(p)
  ;(chain as { then: unknown }).then = p.then.bind(p)
  ;(chain as { catch: unknown }).catch = p.catch.bind(p)
  ;(chain as { finally: unknown }).finally = p.finally.bind(p)
  return chain
}

const mockFrom = jest.fn()
const mockRpc = jest.fn()

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockFrom.mockImplementation(() => makeChain({ data: null, error: null }))
  mockRpc.mockResolvedValue({ data: null, error: null })
})

describe('moveEventToDate', () => {
  it('같은 날짜로 놓으면 원본을 그대로 반환한다', () => {
    const event = {
      start_at: '2026-09-07T09:30:00+09:00',
      end_at: '2026-09-07T10:30:00+09:00',
    } as Parameters<typeof moveEventToDate>[0]

    expect(moveEventToDate(event, new Date(2026, 8, 7))).toBe(event)
  })

  it('시작 시각과 기간을 유지하며 날짜만 옮긴다', () => {
    const event = {
      start_at: new Date(2026, 8, 7, 9, 30).toISOString(),
      end_at: new Date(2026, 8, 7, 11, 0).toISOString(),
    } as Parameters<typeof moveEventToDate>[0]

    const moved = moveEventToDate(event, new Date(2026, 9, 2))

    const movedStart = new Date(moved.start_at)
    const movedEnd = new Date(moved.end_at!)
    expect([movedStart.getFullYear(), movedStart.getMonth(), movedStart.getDate()]).toEqual([2026, 9, 2])
    expect([movedStart.getHours(), movedStart.getMinutes()]).toEqual([9, 30])
    expect(movedEnd.getTime() - movedStart.getTime()).toBe(90 * 60 * 1000)
  })

  it('여러 날 종일 일정은 표시 일수를 유지한다', () => {
    const event = {
      is_all_day: true,
      start_at: new Date(2026, 8, 29).toISOString(),
      end_at: new Date(2026, 9, 2).toISOString(),
    } as Parameters<typeof moveEventToDate>[0]

    const moved = moveEventToDate(event, new Date(2026, 10, 5))

    const movedStart = new Date(moved.start_at)
    const movedEnd = new Date(moved.end_at!)
    expect([movedStart.getFullYear(), movedStart.getMonth(), movedStart.getDate()]).toEqual([2026, 10, 5])
    expect([movedEnd.getFullYear(), movedEnd.getMonth(), movedEnd.getDate()]).toEqual([2026, 10, 8])
  })
})

// ── getCalendars ──────────────────────────────────────────

describe('getCalendars', () => {
  it('캘린더 목록을 반환한다', async () => {
    const mockData = [{ id: 'cal-1', name: '가족', color: '#f97316' }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getCalendars('fam-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('calendars')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    expect(await getCalendars('fam-1')).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'DB error' } }))
    await expect(getCalendars('fam-1')).rejects.toEqual({ message: 'DB error' })
  })
})

// ── createCalendar ────────────────────────────────────────

describe('createCalendar', () => {
  it('캘린더와 멤버를 원자적으로 생성한다', async () => {
    const mockCal = { id: 'cal-1', name: '가족', color: '#f97316' }
    mockRpc.mockResolvedValueOnce({ data: mockCal, error: null })
    const result = await createCalendar('fam-1', 'user-1', '가족', '#f97316', ['user-2'])
    expect(result).toEqual(mockCal)
    expect(mockRpc).toHaveBeenCalledWith('create_calendar_with_members_authorized', {
      p_actor_user_id: 'user-1',
      p_family_id: 'fam-1',
      p_name: '가족',
      p_color: '#f97316',
      p_member_user_ids: ['user-2'],
    })
  })

  it('memberUserIds 없이 빈 배열을 전달한다', async () => {
    const mockCal = { id: 'cal-1', name: '가족', color: '#f97316' }
    mockRpc.mockResolvedValueOnce({ data: mockCal, error: null })
    const result = await createCalendar('fam-1', 'user-1', '가족', '#f97316')
    expect(result).toEqual(mockCal)
    expect(mockRpc).toHaveBeenCalledWith(
      'create_calendar_with_members_authorized',
      expect.objectContaining({ p_member_user_ids: [] })
    )
  })

  it('RPC error가 있으면 throw한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'insert error' } })
    await expect(createCalendar('fam-1', 'user-1', '가족', '#f97316')).rejects.toEqual({ message: 'insert error' })
  })

  it('RPC가 데이터를 반환하지 않으면 throw한다', async () => {
    await expect(createCalendar('fam-1', 'user-1', '가족', '#f97316')).rejects.toThrow(
      'Calendar creation returned no data'
    )
  })
})

// ── getCalendarMembers ────────────────────────────────────

describe('getCalendarMembers', () => {
  it('캘린더 멤버 목록을 반환한다', async () => {
    const mockData = [{ calendar_id: 'cal-1', user_id: 'user-1', role: 'owner' }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getCalendarMembers('cal-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('calendar_members')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    expect(await getCalendarMembers('cal-1')).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getCalendarMembers('cal-1')).rejects.toEqual({ message: 'fetch error' })
  })
})

// ── getCalendarMembersForCalendars ────────────────────────

describe('getCalendarMembersForCalendars', () => {
  it('빈 배열이면 쿼리 없이 빈 배열을 반환한다', async () => {
    const result = await getCalendarMembersForCalendars([])
    expect(result).toEqual([])
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('여러 캘린더 멤버를 반환한다', async () => {
    const mockData = [
      { calendar_id: 'cal-1', user_id: 'user-1', role: 'owner' },
      { calendar_id: 'cal-2', user_id: 'user-2', role: 'member' },
    ]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getCalendarMembersForCalendars(['cal-1', 'cal-2'])
    expect(result).toEqual(mockData)
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getCalendarMembersForCalendars(['cal-1'])).rejects.toEqual({ message: 'fetch error' })
  })
})

// ── getFamilyMembers ──────────────────────────────────────

describe('getFamilyMembers', () => {
  it('가족 구성원 목록을 반환한다', async () => {
    const mockData = [{ id: 'fm-1', family_id: 'fam-1', user_id: 'user-1', display_name: '홍길동' }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getFamilyMembers('fam-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('family_members')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    expect(await getFamilyMembers('fam-1')).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getFamilyMembers('fam-1')).rejects.toEqual({ message: 'fetch error' })
  })
})

// ── updateCalendar ────────────────────────────────────────

describe('updateCalendar', () => {
  it('기본 정보와 멤버를 원자적으로 수정한다', async () => {
    await expect(
      updateCalendar('cal-1', 'user-1', { name: '새이름', color: '#3b82f6' }, ['user-2'])
    ).resolves.toBeUndefined()
    expect(mockRpc).toHaveBeenCalledWith('update_calendar_with_members_authorized', {
      p_actor_user_id: 'user-1',
      p_calendar_id: 'cal-1',
      p_name: '새이름',
      p_color: '#3b82f6',
      p_member_user_ids: ['user-2'],
    })
  })

  it('error가 있으면 throw한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'update error' } })
    await expect(
      updateCalendar('cal-1', 'user-1', { name: '새이름', color: '#3b82f6' }, null)
    ).rejects.toEqual({ message: 'update error' })
  })
})

// ── deleteCalendar ────────────────────────────────────────

describe('deleteCalendar', () => {
  it('에러 없이 완료된다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(deleteCalendar('cal-1')).resolves.toBeUndefined()
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'delete error' } }))
    await expect(deleteCalendar('cal-1')).rejects.toEqual({ message: 'delete error' })
  })
})

// ── getEventsByRange ──────────────────────────────────────

describe('getEventsByRange', () => {
  const start = new Date(2026, 2, 29)
  const endExclusive = new Date(2026, 4, 3)

  it('표시 범위 이벤트 목록을 한 번의 overlap 쿼리로 반환한다', async () => {
    const mockData = [{ id: 'evt-1', title: '생일', start_at: '2026-03-15T00:00:00Z' }]
    const chain = makeChain({ data: mockData, error: null })
    mockFrom.mockReturnValue(chain)

    const result = await getEventsByRange('fam-1', start, endExclusive)

    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('events')
    expect(chain.lt).toHaveBeenCalledWith('start_at', endExclusive.toISOString())
    expect(chain.or).toHaveBeenCalledWith(
      `start_at.gte.${start.toISOString()},and(is_all_day.eq.true,end_at.gte.${start.toISOString()})`
    )
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    expect(await getEventsByRange('fam-1', start, endExclusive)).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getEventsByRange('fam-1', start, endExclusive)).rejects.toEqual({ message: 'fetch error' })
  })
})

// ── getEventSuggestions ──────────────────────────────────

describe('getEventSuggestions', () => {
  it('본인의 일반 일정만 접두어 검색하고 같은 제목은 최신 하나만 반환한다', async () => {
    const newest = {
      id: 'evt-2', title: '태하병원', calendar_id: 'cal-1',
      start_at: '2026-09-07T01:00:00Z', end_at: '2026-09-07T02:00:00Z',
      is_all_day: false, label_color: '#3b82f6', event_reminders: [],
    }
    const chain = makeChain({
      data: [newest, { ...newest, id: 'evt-1' }, { ...newest, id: 'evt-3', title: '태권도' }],
      error: null,
    })
    mockFrom.mockReturnValue(chain)

    const result = await getEventSuggestions('fam-1', 'user-1', '태')

    expect(result.map((event) => event.id)).toEqual(['evt-2', 'evt-3'])
    expect(chain.eq).toHaveBeenCalledWith('family_id', 'fam-1')
    expect(chain.eq).toHaveBeenCalledWith('created_by', 'user-1')
    expect(chain.is).toHaveBeenCalledWith('series_id', null)
    expect(chain.ilike).toHaveBeenCalledWith('title', '태%')
    expect(chain.limit).toHaveBeenCalledWith(50)
  })
})

// ── getReminders ──────────────────────────────────────────

describe('getReminders', () => {
  it('알림 목록을 반환한다', async () => {
    const mockData = [{ id: 'rem-1', event_id: 'evt-1', remind_minutes_before: 30 }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminders('evt-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('event_reminders')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    expect(await getReminders('evt-1')).toEqual([])
  })
})

// ── getCalendarEventsForExport ────────────────────────────

describe('getCalendarEventsForExport', () => {
  it('가족 전체 일정(calendarId=null)을 취소 제외 조건으로 조회한다', async () => {
    const events = [{ id: 'evt-1', start_at: '2026-12-24T05:00:00Z', title: '가족 모임' }]
    const chain = makeChain({ data: events, error: null })
    mockFrom.mockReturnValue(chain)

    const result = await getCalendarEventsForExport('fam-1', null)

    expect(result).toEqual(events)
    expect(mockFrom).toHaveBeenCalledWith('events')
    expect(chain.eq).toHaveBeenCalledWith('family_id', 'fam-1')
    expect(chain.eq).toHaveBeenCalledWith('is_cancelled', false)
    expect(chain.is).toHaveBeenCalledWith('calendar_id', null)
    expect(chain.order).toHaveBeenCalledWith('start_at', { ascending: true })
    expect(chain.order).toHaveBeenCalledWith('id', { ascending: true })
    expect(chain.limit).toHaveBeenCalledWith(500)
  })

  it('개별 캘린더 일정이 500건 이상이면 커서 기반 페이지네이션으로 이어서 조회하고 중복 ID를 제거한다', async () => {
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      id: `evt-${i}`,
      start_at: '2026-12-24T05:00:00Z',
    }))
    const secondPage = [
      { id: 'evt-499', start_at: '2026-12-24T05:00:00Z' }, // duplicate guard
      { id: 'evt-500', start_at: '2026-12-25T05:00:00Z' },
    ]
    const chain1 = makeChain({ data: firstPage, error: null })
    const chain2 = makeChain({ data: secondPage, error: null })
    mockFrom.mockReturnValueOnce(chain1).mockReturnValueOnce(chain2)

    const result = await getCalendarEventsForExport('fam-1', 'cal-1')

    expect(result).toHaveLength(501)
    expect(chain1.eq).toHaveBeenCalledWith('calendar_id', 'cal-1')
    expect(chain1.or).not.toHaveBeenCalled()
    expect(chain2.or).toHaveBeenCalledWith(
      'start_at.gt."2026-12-24T05:00:00Z",and(start_at.eq."2026-12-24T05:00:00Z",id.gt."evt-499")'
    )
  })

  it('정확히 500건인 경우 빈 다음 페이지에서 깔끔하게 종료한다', async () => {
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      id: `evt-${i}`,
      start_at: '2026-12-24T05:00:00Z',
    }))
    mockFrom
      .mockReturnValueOnce(makeChain({ data: firstPage, error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null }))

    const result = await getCalendarEventsForExport('fam-1', 'cal-1')

    expect(result).toHaveLength(500)
    expect(mockFrom).toHaveBeenCalledTimes(2)
  })

  it('조회 오류 시 예외를 던진다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'db fail' } }))
    await expect(getCalendarEventsForExport('fam-1', 'cal-1')).rejects.toEqual({ message: 'db fail' })
  })
})
