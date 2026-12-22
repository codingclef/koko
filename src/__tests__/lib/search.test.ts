/**
 * @jest-environment node
 */
import {
  dedupeAndSortEventResults,
  escapeLikePattern,
  mergeReminderSearchResults,
  searchFamilyContent,
} from '@/lib/search'

const mockFrom = jest.fn()
jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('escapeLikePattern', () => {
  it('ILIKE 특수문자 %, _, \\를 이스케이프한다', () => {
    expect(escapeLikePattern('50%_할인\\테스트')).toBe('50\\%\\_할인\\\\테스트')
  })
})

describe('dedupeAndSortEventResults', () => {
  const nowMs = Date.parse('2026-06-15T00:00:00.000Z')

  function makeEvent(overrides: Partial<Parameters<typeof dedupeAndSortEventResults>[0][number]>) {
    return {
      id: 'evt-1',
      title: '일정',
      description: null,
      calendar_id: null,
      start_at: '2026-06-20T09:00:00.000Z',
      end_at: null,
      is_all_day: false,
      label_color: null,
      series_id: null,
      ...overrides,
    }
  }

  it('제목/메모 중복 ID를 제거하고, 반복 시리즈는 가장 가까운 예정 일정 1건으로 묶는다', () => {
    const results = dedupeAndSortEventResults(
      [
        makeEvent({ id: 'single-past', start_at: '2026-06-01T09:00:00.000Z' }),
        makeEvent({ id: 'single-future', start_at: '2026-06-25T09:00:00.000Z' }),
        makeEvent({ id: 'single-future', start_at: '2026-06-25T09:00:00.000Z' }), // duplicate
        makeEvent({ id: 'rec-past', series_id: 'series-1', start_at: '2026-06-10T09:00:00.000Z' }),
        makeEvent({ id: 'rec-next', series_id: 'series-1', start_at: '2026-06-18T09:00:00.000Z' }),
        makeEvent({ id: 'rec-later', series_id: 'series-1', start_at: '2026-07-18T09:00:00.000Z' }),
      ],
      nowMs
    )

    expect(results.map((r) => ({ id: r.id, isRecurring: r.isRecurring }))).toEqual([
      { id: 'rec-next', isRecurring: true },
      { id: 'single-future', isRecurring: false },
      { id: 'single-past', isRecurring: false },
    ])
  })

  it('오늘 날짜의 종일 일정은 낮 시간대에도 예정 일정으로 분류된다', () => {
    // 2026-06-15 14:00 KST === 2026-06-15T05:00:00Z
    const daytimeNowMs = Date.parse('2026-06-15T05:00:00.000Z')
    const results = dedupeAndSortEventResults(
      [
        // 오늘 종일 일정 (2026-06-15 00:00 KST === 2026-06-14T15:00:00Z)
        makeEvent({ id: 'today-all-day', is_all_day: true, start_at: '2026-06-14T15:00:00.000Z' }),
        // 내일 시간 일정
        makeEvent({ id: 'tomorrow-timed', is_all_day: false, start_at: '2026-06-16T01:00:00.000Z' }),
        // 어제 종일 일정
        makeEvent({ id: 'yesterday-all-day', is_all_day: true, start_at: '2026-06-13T15:00:00.000Z' }),
      ],
      daytimeNowMs
    )

    expect(results.map((r) => r.id)).toEqual([
      'today-all-day',
      'tomorrow-timed',
      'yesterday-all-day',
    ])
  })

  it('모든 회차가 지난 반복 시리즈는 가장 최근 지난 일정을 대표로 선택하고, 과거 일정은 최신순으로 정렬한다', () => {
    const results = dedupeAndSortEventResults(
      [
        makeEvent({ id: 'old-single', start_at: '2026-05-01T09:00:00.000Z' }),
        makeEvent({ id: 'rec-older', series_id: 'series-past', start_at: '2026-05-10T09:00:00.000Z' }),
        makeEvent({ id: 'rec-latest-past', series_id: 'series-past', start_at: '2026-06-10T09:00:00.000Z' }),
      ],
      nowMs
    )

    expect(results.map((r) => ({ id: r.id, isRecurring: r.isRecurring }))).toEqual([
      { id: 'rec-latest-past', isRecurring: true },
      { id: 'old-single', isRecurring: false },
    ])
  })
})

describe('mergeReminderSearchResults', () => {
  it('목록 이름 일치와 항목 이름 일치를 목록 단위로 병합하고 중복 항목명을 제거한다', () => {
    const merged = mergeReminderSearchResults(
      [{ id: 'list-1', name: '예방접종 체크', type: 'strikethrough' }],
      [
        {
          id: 'item-1',
          name: '예방접종 수첩',
          list_id: 'list-1',
          reminder_lists: { id: 'list-1', name: '예방접종 체크', type: 'strikethrough' },
        },
        {
          id: 'item-2',
          name: '예방접종 수첩',
          list_id: 'list-1',
          reminder_lists: { id: 'list-1', name: '예방접종 체크', type: 'strikethrough' },
        },
        {
          id: 'item-3',
          name: '예방접종 확인서',
          list_id: 'list-2',
          reminder_lists: [{ id: 'list-2', name: '병원 준비물', type: 'delete' }],
        },
      ]
    )

    expect(merged).toEqual([
      {
        listId: 'list-1',
        listName: '예방접종 체크',
        listType: 'strikethrough',
        matchedListName: true,
        matchedItems: ['예방접종 수첩'],
      },
      {
        listId: 'list-2',
        listName: '병원 준비물',
        listType: 'delete',
        matchedListName: false,
        matchedItems: ['예방접종 확인서'],
      },
    ])
  })
})

describe('searchFamilyContent', () => {
  it('공백 검색어는 DB를 조회하지 않고 빈 결과를 반환한다', async () => {
    expect(await searchFamilyContent('fam-1', '   ')).toEqual({ events: [], reminders: [] })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('예정·과거 분리 조회와 리마인더 조회 결과를 통합해 반환하고 오류 시 예외를 던진다', async () => {
    const makeChain = (data: unknown, error: unknown = null) => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      ilike: jest.fn().mockReturnThis(),
      gte: jest.fn().mockReturnThis(),
      lt: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data, error }),
    })

    mockFrom
      .mockReturnValueOnce(
        makeChain([
          {
            id: 'evt-1',
            title: 'BCG예방접종',
            description: null,
            calendar_id: 'cal-1',
            start_at: '2026-07-01T00:00:00.000Z',
            end_at: null,
            is_all_day: true,
            label_color: null,
            series_id: null,
          },
        ])
      )
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([{ id: 'list-1', name: '예방접종 체크', type: 'delete' }]))
      .mockReturnValueOnce(makeChain([]))

    const res = await searchFamilyContent('fam-1', '예방접종')
    expect(res.events).toHaveLength(1)
    expect(res.events[0].id).toBe('evt-1')
    expect(res.reminders).toHaveLength(1)
    expect(res.reminders[0].listId).toBe('list-1')

    // 에러 전파 확인
    mockFrom
      .mockReturnValueOnce(makeChain(null, new Error('db down')))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([]))

    await expect(searchFamilyContent('fam-1', '예방접종')).rejects.toThrow('db down')
  })
})
