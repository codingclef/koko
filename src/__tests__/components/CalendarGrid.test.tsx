import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  isMultiDayAllDay,
  getMultiDayDragOffset,
  isEventOnDate,
  computeSegments,
  computeLaneHeightsByColumn,
  computeReservedLaneHeightsByColumn,
  getSingleEventDisplayBudget,
  getHolidayBlockHeight,
  getHolidayOverlayOffset,
  splitSegmentsByHolidayOffsets,
  shouldRenderMultiDayAboveHolidays,
} from '@/lib/calendar-grid'
import { CalendarGrid } from '@/components/calendar/CalendarGrid'
import type { Calendar, CalendarEvent } from '@/lib/calendar'
import type { Holiday } from '@/hooks/useHolidays'

jest.mock('korean-lunar-calendar', () => {
  return jest.fn().mockImplementation(() => ({
    setSolarDate: jest.fn(),
    getLunarCalendar: jest.fn().mockReturnValue({ month: 4, day: 20 }),
  }))
})

// ── Fixtures ────────────────────────────────────────────────

const calendars: Calendar[] = [
  { id: 'cal-1', family_id: 'fam-1', created_by: 'user-1', name: '가족', color: '#f97316', created_at: '', updated_at: '' },
]

function makeEvent(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: 'evt-1',
    family_id: 'fam-1',
    calendar_id: 'cal-1',
    created_by: 'user-1',
    title: '생일파티',
    description: null,
    start_at: '2025-06-15T10:00:00Z',
    end_at: null,
    is_all_day: false,
    is_cancelled: false,
    label_color: null,
    series_id: null,
    series_occurrence_date: null,
    created_at: '',
    updated_at: '',
    ...overrides,
  }
}

const singleEvent = makeEvent({})

const defaultProps = {
  year: 2025,
  month: 5, // June (0-indexed)
  events: [singleEvent],
  calendars,
  activeIds: new Set<string>(),
  selectedDate: null,
  onSelectDate: jest.fn(),
}

describe('getMultiDayDragOffset', () => {
  it('여러 날 일정에서 누른 날짜와 시작일의 간격을 계산한다', () => {
    expect(getMultiDayDragOffset(
      new Date(2026, 8, 21),
      new Date(2026, 8, 21),
      6,
      3.5 / 6
    )).toBe(3)
  })

  it('다음 주에 이어진 조각에서도 원래 시작일부터의 간격을 유지한다', () => {
    expect(getMultiDayDragOffset(
      new Date(2026, 8, 30),
      new Date(2026, 9, 4),
      3,
      0.1
    )).toBe(4)
  })
})

// ── isMultiDayAllDay ─────────────────────────────────────────

describe('isMultiDayAllDay', () => {
  it('is_all_day=false 이면 false', () => {
    expect(isMultiDayAllDay(makeEvent({ is_all_day: false, end_at: '2025-06-17T00:00:00Z' }))).toBe(false)
  })

  it('end_at=null 이면 false', () => {
    expect(isMultiDayAllDay(makeEvent({ is_all_day: true, end_at: null }))).toBe(false)
  })

  it('start == end (하루 종일) 이면 false', () => {
    expect(isMultiDayAllDay(makeEvent({
      is_all_day: true,
      start_at: '2025-06-15T00:00:00Z',
      end_at: '2025-06-15T00:00:00Z',
    }))).toBe(false)
  })

  it('start < end (여러 날) 이면 true', () => {
    expect(isMultiDayAllDay(makeEvent({
      is_all_day: true,
      start_at: '2025-06-15T00:00:00Z',
      end_at: '2025-06-17T00:00:00Z',
    }))).toBe(true)
  })
})

// ── isEventOnDate ────────────────────────────────────────────

describe('isEventOnDate', () => {
  const target = new Date(2026, 4, 14) // 2026-05-14

  it('단일 종일 일정: start_at 날짜만 매칭된다', () => {
    const evt = makeEvent({
      is_all_day: true,
      start_at: '2026-05-14T00:00:00',
      end_at: '2026-05-14T00:00:00',
    })
    expect(isEventOnDate(evt, target)).toBe(true)
    expect(isEventOnDate(evt, new Date(2026, 4, 15))).toBe(false)
  })

  it('멀티데이 종일: 시작일에 매칭된다', () => {
    const evt = makeEvent({
      is_all_day: true,
      start_at: '2026-05-12T00:00:00',
      end_at: '2026-05-16T00:00:00',
    })
    expect(isEventOnDate(evt, new Date(2026, 4, 12))).toBe(true)
  })

  it('멀티데이 종일: 중간 날짜에 매칭된다', () => {
    const evt = makeEvent({
      is_all_day: true,
      start_at: '2026-05-12T00:00:00',
      end_at: '2026-05-16T00:00:00',
    })
    expect(isEventOnDate(evt, target)).toBe(true) // 5/14
  })

  it('멀티데이 종일: 종료일에 매칭된다', () => {
    const evt = makeEvent({
      is_all_day: true,
      start_at: '2026-05-12T00:00:00',
      end_at: '2026-05-16T00:00:00',
    })
    expect(isEventOnDate(evt, new Date(2026, 4, 16))).toBe(true)
  })

  it('멀티데이 종일: 범위 바깥 날짜는 매칭되지 않는다', () => {
    const evt = makeEvent({
      is_all_day: true,
      start_at: '2026-05-12T00:00:00',
      end_at: '2026-05-16T00:00:00',
    })
    expect(isEventOnDate(evt, new Date(2026, 4, 11))).toBe(false)
    expect(isEventOnDate(evt, new Date(2026, 4, 17))).toBe(false)
  })

  it('비종일 일정: start_at 날짜만 매칭된다', () => {
    const evt = makeEvent({
      is_all_day: false,
      start_at: '2026-05-14T10:00:00',
      end_at: '2026-05-16T11:00:00',
    })
    expect(isEventOnDate(evt, target)).toBe(true)
    expect(isEventOnDate(evt, new Date(2026, 4, 15))).toBe(false)
  })
})

// ── computeSegments ──────────────────────────────────────────

function makeRow(year: number, month: number, startDay: number) {
  // Returns a DayCell row of 7 days starting from startDay (month is 0-indexed)
  return Array.from({ length: 7 }, (_, i) => ({
    date: new Date(year, month, startDay + i),
    isCurrentMonth: true,
  }))
}

describe('computeSegments', () => {
  it('row와 겹치지 않는 이벤트는 제외된다', () => {
    // row: 2025-06-08 (Sun) ~ 2025-06-14 (Sat)
    const row = makeRow(2025, 5, 8)
    const event = makeEvent({
      is_all_day: true,
      start_at: '2025-06-01T00:00:00Z',
      end_at: '2025-06-05T00:00:00Z',
    })
    expect(computeSegments(row, [event])).toHaveLength(0)
  })

  it('이벤트 시작이 row 이전이면 colStart가 0(일)으로 clamp된다', () => {
    // row: 2025-06-08 (Sun) ~ 2025-06-14 (Sat)
    // event: 2025-06-05 ~ 2025-06-10 → seg starts at row[0]=Sun(col0)
    const row = makeRow(2025, 5, 8)
    const event = makeEvent({
      id: 'e1',
      is_all_day: true,
      start_at: '2025-06-05T00:00:00Z',
      end_at: '2025-06-10T00:00:00Z',
    })
    const [seg] = computeSegments(row, [event])
    expect(seg.colStart).toBe(0)
    expect(seg.isStart).toBe(false)
  })

  it('이벤트 끝이 row 이후면 colSpan이 row 끝까지만 계산된다', () => {
    // row: 2025-06-08 (Sun) ~ 2025-06-14 (Sat)
    // event: 2025-06-12 (Thu, col4) ~ 2025-06-20 → seg ends at Sat(col6)
    const row = makeRow(2025, 5, 8)
    const event = makeEvent({
      id: 'e2',
      is_all_day: true,
      start_at: '2025-06-12T00:00:00Z',
      end_at: '2025-06-20T00:00:00Z',
    })
    const [seg] = computeSegments(row, [event])
    expect(seg.colStart).toBe(4) // Thursday
    expect(seg.colSpan).toBe(3)  // Thu(4) ~ Sat(6)
    expect(seg.isEnd).toBe(false)
  })

  it('row 내에 완전히 포함된 이벤트는 isStart/isEnd 모두 true', () => {
    // row: 2025-06-08 (Sun) ~ 2025-06-14 (Sat)
    // event: 2025-06-10 (Tue, col2) ~ 2025-06-12 (Thu, col4)
    const row = makeRow(2025, 5, 8)
    const event = makeEvent({
      id: 'e3',
      is_all_day: true,
      start_at: '2025-06-10T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    const [seg] = computeSegments(row, [event])
    expect(seg.isStart).toBe(true)
    expect(seg.isEnd).toBe(true)
    expect(seg.colStart).toBe(2) // Tuesday
    expect(seg.colSpan).toBe(3) // Tue~Thu
  })

  it('겹치는 이벤트는 다른 lane에 배치된다', () => {
    // row: 2025-06-08 (Sun) ~ 2025-06-14 (Sat)
    // event A: Mon~Wed (col1~3), event B: Tue~Thu (col2~4) → B goes to lane 1
    const row = makeRow(2025, 5, 8)
    const eventA = makeEvent({
      id: 'a',
      is_all_day: true,
      start_at: '2025-06-09T00:00:00Z',
      end_at: '2025-06-11T00:00:00Z',
    })
    const eventB = makeEvent({
      id: 'b',
      is_all_day: true,
      start_at: '2025-06-10T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    const segs = computeSegments(row, [eventA, eventB])
    expect(segs[0].lane).toBe(0)
    expect(segs[1].lane).toBe(1)
  })

  it('겹치지 않는 이벤트는 같은 lane에 배치된다', () => {
    // event A: Mon~Tue (col1~2), event B: Thu~Fri (col4~5) → both lane 0
    const row = makeRow(2025, 5, 8)
    const eventA = makeEvent({
      id: 'a',
      is_all_day: true,
      start_at: '2025-06-09T00:00:00Z',
      end_at: '2025-06-10T00:00:00Z',
    })
    const eventB = makeEvent({
      id: 'b',
      is_all_day: true,
      start_at: '2025-06-12T00:00:00Z',
      end_at: '2025-06-13T00:00:00Z',
    })
    const segs = computeSegments(row, [eventA, eventB])
    expect(segs[0].lane).toBe(0)
    expect(segs[1].lane).toBe(0)
  })

  it('같은 시작일 이벤트는 기간 긴 순 → id 순으로 정렬된다', () => {
    const row = makeRow(2025, 5, 8)
    const shortEvent = makeEvent({
      id: 'z-short',
      is_all_day: true,
      start_at: '2025-06-09T00:00:00Z',
      end_at: '2025-06-10T00:00:00Z',
    })
    const longEvent = makeEvent({
      id: 'a-long',
      is_all_day: true,
      start_at: '2025-06-09T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    const segs = computeSegments(row, [shortEvent, longEvent])
    // 긴 이벤트(a-long)가 먼저
    expect(segs[0].event.id).toBe('a-long')
    expect(segs[1].event.id).toBe('z-short')
  })
})

describe('computeLaneHeightsByColumn', () => {
  it('이벤트가 걸친 날짜만 lane 높이를 예약하고 다른 날짜는 0으로 둔다', () => {
    const row = makeRow(2026, 4, 24) // 2026-05-24 ~ 2026-05-30
    const segs = computeSegments(row, [
      makeEvent({
        id: 'trip',
        is_all_day: true,
        start_at: '2026-05-28T00:00:00Z',
        end_at: '2026-06-02T00:00:00Z',
      }),
    ])

    expect(computeLaneHeightsByColumn(segs)).toEqual([0, 0, 0, 0, 18, 18, 18])
  })

  it('겹치는 멀티데이 이벤트는 해당 날짜 열만 더 큰 lane 높이를 예약한다', () => {
    const row = makeRow(2025, 5, 8) // 2025-06-08 ~ 2025-06-14
    const segs = computeSegments(row, [
      makeEvent({
        id: 'a',
        is_all_day: true,
        start_at: '2025-06-09T00:00:00Z',
        end_at: '2025-06-12T00:00:00Z',
      }),
      makeEvent({
        id: 'b',
        is_all_day: true,
        start_at: '2025-06-10T00:00:00Z',
        end_at: '2025-06-11T00:00:00Z',
      }),
    ])

    expect(computeLaneHeightsByColumn(segs)).toEqual([0, 18, 36, 36, 18, 0, 0])
  })
})

describe('holiday overlay helpers', () => {
  it('공휴일 block 높이와 overlay offset을 올바르게 계산한다', () => {
    expect(getHolidayBlockHeight(0)).toBe(0)
    expect(getHolidayBlockHeight(1)).toBe(17)
    expect(getHolidayBlockHeight(2)).toBe(36)
    expect(getHolidayOverlayOffset(0)).toBe(0)
    expect(getHolidayOverlayOffset(1)).toBe(19)
    expect(getHolidayOverlayOffset(2)).toBe(38)
  })

  it('같은 lane의 멀티데이 이벤트도 공휴일 높이가 바뀌는 지점에서 분할된다', () => {
    const row = makeRow(2025, 5, 15)
    const segments = computeSegments(row, [
      makeEvent({
        id: 'trip',
        is_all_day: true,
        start_at: '2025-06-15T00:00:00Z',
        end_at: '2025-06-18T00:00:00Z',
      }),
    ])
    const displaySegments = splitSegmentsByHolidayOffsets(segments, [0, 0, 1, 1, 0, 0, 0])

    expect(displaySegments).toHaveLength(2)
    expect(displaySegments.map((seg) => ({
      colStart: seg.colStart,
      colSpan: seg.colSpan,
      holidayOffset: seg.holidayOffset,
      isStart: seg.isStart,
      isEnd: seg.isEnd,
      showLeadingContinuation: seg.showLeadingContinuation,
      showTrailingContinuation: seg.showTrailingContinuation,
      insetLeft: seg.insetLeft,
      insetRight: seg.insetRight,
    }))).toEqual([
      {
        colStart: 0,
        colSpan: 2,
        holidayOffset: 0,
        isStart: true,
        isEnd: false,
        showLeadingContinuation: false,
        showTrailingContinuation: false,
        insetLeft: true,
        insetRight: false,
      },
      {
        colStart: 2,
        colSpan: 2,
        holidayOffset: 19,
        isStart: false,
        isEnd: true,
        showLeadingContinuation: false,
        showTrailingContinuation: false,
        insetLeft: false,
        insetRight: true,
      },
    ])
  })

  it('공휴일이 있는 열과 없는 열의 spacer 높이를 다르게 예약한다', () => {
    const row = makeRow(2025, 5, 15)
    const segments = computeSegments(row, [
      makeEvent({
        id: 'trip',
        is_all_day: true,
        start_at: '2025-06-15T00:00:00Z',
        end_at: '2025-06-16T00:00:00Z',
      }),
    ])
    const displaySegments = splitSegmentsByHolidayOffsets(segments, [1, 0, 0, 0, 0, 0, 0])

    expect(computeReservedLaneHeightsByColumn(displaySegments, [1, 0, 0, 0, 0, 0, 0])).toEqual([20, 18, 0, 0, 0, 0, 0])
  })

  it('연속 공휴일 구간을 멀티데이 일정이 가로지르면 멀티데이를 공휴일 위에 둔다', () => {
    const row = makeRow(2026, 8, 20)
    const segments = computeSegments(row, [
      makeEvent({
        id: 'holiday-bridge',
        is_all_day: true,
        start_at: '2026-09-20T00:00:00Z',
        end_at: '2026-09-26T00:00:00Z',
      }),
    ])

    expect(shouldRenderMultiDayAboveHolidays(segments, [0, 1, 1, 1, 1, 1, 1])).toBe(true)
  })

  it('연속 공휴일을 가로지르지 않으면 기존 holiday-aware split을 유지한다', () => {
    const row = makeRow(2026, 4, 24)
    const segments = computeSegments(row, [
      makeEvent({
        id: 'geunchang-japan',
        is_all_day: true,
        start_at: '2026-05-28T00:00:00Z',
        end_at: '2026-06-02T00:00:00Z',
      }),
    ])

    expect(shouldRenderMultiDayAboveHolidays(segments, [1, 1, 0, 0, 0, 0, 0])).toBe(false)
  })
})

// ── 동적 단일 일정 표시 개수 ─────────────────────────────────

describe('getSingleEventDisplayBudget', () => {
  const base = {
    dateHeaderHeight: 28,
    laneAreaHeight: 0,
    holidayCount: 0,
    hasHolidaysAndEvents: false,
  }

  it('측정 전에는 기존 3개 기준으로 안전하게 fallback 한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: null,
      singleEventCount: 5,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it.each([0, 1, 2, 3, 4, 5])('작은 셀의 실제 일정 %i개를 안전하게 표시한다', (singleEventCount) => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 80,
      singleEventCount,
    })).toEqual({ visibleCount: Math.min(3, singleEventCount), showOverflow: singleEventCount > 3 })
  })

  it('앞 열의 멀티데이 때문에 생긴 빈 lane은 표시된 일정에 포함하지 않는다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 80,
      laneAreaHeight: 36,
      singleEventCount: 4,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it('셀 높이가 충분하면 고정 상한 없이 들어가는 만큼 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 150,
      singleEventCount: 6,
    })).toEqual({ visibleCount: 6, showOverflow: false })
  })

  it('실제 chip gap과 cell chrome을 고려해 exact-fit 케이스를 보수적으로 줄인다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 118,
      singleEventCount: 5,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it('6주 월 셀 높이에서는 일정 4개를 모두 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 104,
      singleEventCount: 4,
    })).toEqual({ visibleCount: 4, showOverflow: false })
  })

  it('6주 월 셀 높이에서 일정 5개는 3개와 +2로 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 104,
      singleEventCount: 5,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it('임계 행 높이 103px에서는 일정 4개를 모두 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 103,
      singleEventCount: 4,
    })).toEqual({ visibleCount: 4, showOverflow: false })
  })

  it('행 높이가 임계값보다 낮으면 일정 4개를 3개와 +1로 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 102,
      singleEventCount: 4,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it('6주 월처럼 낮은 셀에서는 표시 개수를 줄여 overflow 줄까지 포함해 맞춘다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 96,
      singleEventCount: 5,
    })).toEqual({ visibleCount: 3, showOverflow: true })
  })

  it('하단 내비게이션 여백을 회수한 6주 셀에서는 일정 3개를 모두 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      ...base,
      rowHeight: 93,
      singleEventCount: 3,
    })).toEqual({ visibleCount: 3, showOverflow: false })
  })

  it('단일 일정 영역이 0줄이어도 실제 공휴일·멀티데이 포함 세 개와 +N을 유지한다', () => {
    expect(getSingleEventDisplayBudget({
      rowHeight: 60,
      dateHeaderHeight: 40,
      laneAreaHeight: 18,
      holidayCount: 1,
      multiDayCount: 1,
      hasHolidaysAndEvents: true,
      singleEventCount: 3,
    })).toEqual({ visibleCount: 1, showOverflow: true })
  })

  it('음력, 멀티데이 lane, 공휴일이 있으면 남은 공간 기준으로 더 적게 표시한다', () => {
    expect(getSingleEventDisplayBudget({
      rowHeight: 118,
      dateHeaderHeight: 40,
      laneAreaHeight: 18,
      holidayCount: 1,
      multiDayCount: 1,
      hasHolidaysAndEvents: true,
      singleEventCount: 4,
    })).toEqual({ visibleCount: 1, showOverflow: true })
  })
})

// ── CalendarGrid 렌더링 ──────────────────────────────────────

describe('CalendarGrid', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('측정된 셀 높이가 충분하면 렌더링에서도 3개 제한을 넘겨 표시한다', async () => {
    const getBoundingClientRectSpy = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('data-testid') === 'calendar-grid') {
          return { width: 390, height: 778, top: 0, left: 0, right: 390, bottom: 778, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
        }
        if (this.className === 'grid grid-cols-7') {
          return { width: 390, height: 28, top: 0, left: 0, right: 390, bottom: 28, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
        }
        return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      })
    const events = Array.from({ length: 6 }, (_, i) => makeEvent({
      id: `evt-dynamic-${i}`,
      title: `동적일정${i + 1}`,
      start_at: '2025-06-15T10:00:00Z',
    }))

    try {
      render(<CalendarGrid {...defaultProps} events={events} />)

      await waitFor(() => {
        expect(screen.getByText('동적일정6')).toBeInTheDocument()
      })
      expect(screen.queryByText('+3')).not.toBeInTheDocument()
    } finally {
      getBoundingClientRectSpy.mockRestore()
    }
  })

  it('날짜 클릭 시 onSelectDate가 호출된다', () => {
    render(<CalendarGrid {...defaultProps} />)
    const dayCells = screen.getAllByRole('button')
    fireEvent.click(dayCells[0])
    expect(defaultProps.onSelectDate).toHaveBeenCalledTimes(1)
  })

  it('날짜 셀에 aria-label이 있다', () => {
    render(<CalendarGrid {...defaultProps} />)
    // 2025년 6월 15일 셀 확인
    expect(screen.getByRole('button', { name: '2025년 6월 15일' })).toBeInTheDocument()
  })

  it('단일 이벤트 pill이 렌더링된다', () => {
    render(<CalendarGrid {...defaultProps} />)
    expect(screen.getByText('생일파티')).toBeInTheDocument()
  })

  it('일반 단일 일정만 날짜 이동을 시작할 수 있다', () => {
    const recurringEvent = makeEvent({
      id: 'evt-recurring',
      title: '반복 일정',
      series_id: 'series-1',
    })
    render(
      <CalendarGrid
        {...defaultProps}
        events={[singleEvent, recurringEvent]}
        onMoveEvent={jest.fn()}
      />
    )

    expect(screen.getByText('생일파티')).toHaveAttribute('data-draggable', 'true')
    expect(screen.getByText('반복 일정')).toHaveAttribute('data-draggable', 'false')
  })

  it('이벤트 pill과 날짜 버튼은 서로 중첩되지 않는다', () => {
    render(<CalendarGrid {...defaultProps} />)
    expect(screen.getByRole('button', { name: '생일파티' }).parentElement?.closest('button')).toBeNull()
  })

  it('이벤트 pill 클릭 시 onSelectDate가 호출된다 (날짜 셀과 동일 동작)', () => {
    render(<CalendarGrid {...defaultProps} />)
    fireEvent.click(screen.getByText('생일파티'))
    expect(defaultProps.onSelectDate).toHaveBeenCalledTimes(1)
  })

  it('이벤트 pill은 상세를 열고 날짜 버튼은 날짜 시트를 연다', () => {
    const onSelectEvent = jest.fn()
    render(<CalendarGrid {...defaultProps} onSelectEvent={onSelectEvent} />)
    fireEvent.click(screen.getByRole('button', { name: '생일파티' }))
    expect(onSelectEvent).toHaveBeenCalledWith(expect.objectContaining({ title: '생일파티' }))
    expect(defaultProps.onSelectDate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '2025년 6월 15일' }))
    expect(defaultProps.onSelectDate).toHaveBeenCalledTimes(1)
  })

  it('일정 3개는 전부 표시하고 4개째부터 가운데의 +N으로 같은 날짜를 연다', () => {
    const events = Array.from({ length: 4 }, (_, index) => makeEvent({
      id: `overflow-${index}`, title: `일정 ${index + 1}`,
    }))
    const moreLabel = '2025년 6월 15일 일정 1개 더 보기'
    const { rerender } = render(<CalendarGrid {...defaultProps} events={events.slice(0, 3)} />)
    expect(screen.queryByRole('button', { name: /일정 .*개 더 보기/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '일정 3' })).toBeInTheDocument()

    rerender(<CalendarGrid {...defaultProps} events={events} />)
    const more = screen.getByRole('button', { name: moreLabel })
    expect(more).toHaveTextContent('+1')
    expect(more).toHaveClass('w-full', 'text-center', 'text-stone-600', 'dark:text-stone-400')
    expect(screen.queryByRole('button', { name: '일정 4' })).not.toBeInTheDocument()
    fireEvent.click(more)
    expect(defaultProps.onSelectDate).toHaveBeenCalledWith(new Date(2025, 5, 15))
  })

  it('holidays prop이 있으면 해당 날짜에 공휴일 칩이 렌더링된다', () => {
    const holidays: Holiday[] = [
      { date: '2025-06-06', localName: '현충일', countryCode: 'KR' },
    ]
    render(<CalendarGrid {...defaultProps} holidays={holidays} />)
    const chip = screen.getByText('현충일')
    expect(chip).toHaveAttribute('title', '현충일')
    expect(chip).toHaveClass('overflow-hidden', 'text-clip', 'whitespace-nowrap', 'text-center')
    expect(chip).not.toHaveClass('truncate')
  })

  it('holidays가 없으면 공휴일 칩이 렌더링되지 않는다', () => {
    render(<CalendarGrid {...defaultProps} />)
    expect(screen.queryByText('현충일')).not.toBeInTheDocument()
  })

  it('그리드에 없는 날짜의 공휴일은 표시되지 않는다', () => {
    const holidays: Holiday[] = [
      { date: '2025-08-15', localName: '광복절', countryCode: 'KR' },
    ]
    render(<CalendarGrid {...defaultProps} holidays={holidays} />)
    expect(screen.queryByText('광복절')).not.toBeInTheDocument()
  })

  it('멀티데이 종일 이벤트는 title 속성이 있는 button으로 렌더링된다', () => {
    const multiEvent = makeEvent({
      id: 'multi-1',
      title: '근짱 일본',
      is_all_day: true,
      start_at: '2025-06-10T00:00:00Z',
      end_at: '2025-06-14T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[multiEvent]} />)
    const bar = screen.getByTitle('근짱 일본')
    expect(bar.tagName).toBe('BUTTON')
    expect(bar).toHaveTextContent('근짱 일본')
  })

  it('비반복 멀티데이 일정 바만 날짜 이동을 시작할 수 있다', () => {
    const regular = makeEvent({
      id: 'multi-draggable',
      title: '일반 여행',
      is_all_day: true,
      start_at: '2025-06-10T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    const recurring = makeEvent({
      id: 'multi-recurring',
      title: '반복 여행',
      is_all_day: true,
      start_at: '2025-06-17T00:00:00Z',
      end_at: '2025-06-19T00:00:00Z',
      series_id: 'series-1',
    })

    render(
      <CalendarGrid
        {...defaultProps}
        events={[regular, recurring]}
        onMoveEvent={jest.fn()}
      />
    )

    expect(screen.getByTitle('일반 여행')).toHaveAttribute('data-draggable', 'true')
    expect(screen.getByTitle('반복 여행')).toHaveAttribute('data-draggable', 'false')
  })

  it('멀티데이 이벤트는 단일 이벤트 pill로 중복 렌더링되지 않는다', () => {
    const multiEvent = makeEvent({
      id: 'multi-2',
      title: '여행',
      is_all_day: true,
      start_at: '2025-06-09T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[multiEvent]} />)
    // title 속성 버튼 1개만 있어야 함 (overlay), 일반 pill로 중복 없음
    expect(screen.getAllByTitle('여행')).toHaveLength(1)
  })

  it('주 경계를 넘는 멀티데이 이벤트는 두 행 모두에 렌더링된다', () => {
    // 2025-06-12 (Thu) ~ 2025-06-16 (Mon): 1주차 Thu~Sat + 2주차 Sun~Mon
    const crossWeekEvent = makeEvent({
      id: 'cross-1',
      title: '주경계여행',
      is_all_day: true,
      start_at: '2025-06-12T00:00:00Z',
      end_at: '2025-06-16T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[crossWeekEvent]} />)
    const bars = screen.getAllByTitle('주경계여행')
    expect(bars).toHaveLength(2)
  })

  it('월 경계 멀티데이 종일 일정은 실제로 겹치는 날짜 셀에만 lane spacer를 만든다', () => {
    const events = [
      makeEvent({
        id: 'cross-month',
        title: '근짱 일본',
        is_all_day: true,
        start_at: '2026-05-28T00:00:00Z',
        end_at: '2026-06-02T00:00:00Z',
      }),
      makeEvent({
        id: 'front-day',
        title: '부처님오신날',
        is_all_day: true,
        start_at: '2026-05-24T00:00:00Z',
        end_at: '2026-05-24T00:00:00Z',
      }),
      makeEvent({
        id: 'mid-day',
        title: '대체공휴일',
        is_all_day: true,
        start_at: '2026-05-25T00:00:00Z',
        end_at: '2026-05-25T00:00:00Z',
      }),
    ]

    render(<CalendarGrid {...defaultProps} year={2026} month={4} events={events} />)

    expect(screen.queryByTestId('lane-spacer-2026-05-24')).not.toBeInTheDocument()
    expect(screen.queryByTestId('lane-spacer-2026-05-25')).not.toBeInTheDocument()
    expect(screen.getByTestId('lane-spacer-2026-05-28')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('lane-spacer-2026-05-29')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('lane-spacer-2026-05-30')).toHaveStyle({ height: '18px' })
  })

  it('주 경계에서 잘린 이벤트 첫 segment는 ‹ 화살표가 없다', () => {
    const crossWeekEvent = makeEvent({
      id: 'cross-2',
      title: '크로스위크',
      is_all_day: true,
      start_at: '2025-06-12T00:00:00Z',
      end_at: '2025-06-16T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[crossWeekEvent]} />)
    const bars = screen.getAllByTitle('크로스위크')
    // 첫 번째 bar (isStart=true): ‹ 없음, › 있음
    expect(bars[0].textContent).not.toMatch(/‹/)
    expect(bars[0].textContent).toMatch(/›/)
    // 두 번째 bar (isEnd=true): ‹ 있음, › 없음
    expect(bars[1].textContent).toMatch(/‹/)
    expect(bars[1].textContent).not.toMatch(/›/)
  })

  it('showLunar=true 이면 음력 날짜가 표시된다', () => {
    render(<CalendarGrid {...defaultProps} showLunar={true} />)
    // 모킹된 값 4/20이 여러 셀에 표시되어야 함
    const lunarLabels = screen.getAllByText('4/20')
    expect(lunarLabels.length).toBeGreaterThan(0)
  })

  it('showLunar=false 이면 음력 날짜가 표시되지 않는다', () => {
    render(<CalendarGrid {...defaultProps} showLunar={false} />)
    expect(screen.queryByText('4/20')).not.toBeInTheDocument()
  })

  it('showLunar 기본값(미전달)이면 음력 날짜가 표시되지 않는다', () => {
    render(<CalendarGrid {...defaultProps} />)
    expect(screen.queryByText('4/20')).not.toBeInTheDocument()
  })

  it('공휴일 chip 래퍼에 px-0.5 패딩이 없다 (멀티데이 bar와 수평 정렬 유지)', () => {
    const holidays: Holiday[] = [{ date: '2025-06-06', localName: '현충일', countryCode: 'KR' }]
    render(<CalendarGrid {...defaultProps} holidays={holidays} />)
    const chip = screen.getByText('현충일')
    expect(chip.parentElement).not.toHaveClass('px-0.5')
  })

  it('단일 일정 pill 래퍼에 px-0.5 패딩이 없다 (멀티데이 bar와 수평 정렬 유지)', () => {
    render(<CalendarGrid {...defaultProps} />)
    const pill = screen.getByText('생일파티')
    expect(pill.parentElement).not.toHaveClass('px-0.5')
  })

  it('멀티데이 이벤트 bar 클릭 시 이벤트 시작일로 onSelectDate가 호출된다', () => {
    const multiEvent = makeEvent({
      id: 'multi-click',
      title: '클릭테스트',
      is_all_day: true,
      start_at: '2025-06-10T00:00:00Z',
      end_at: '2025-06-12T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[multiEvent]} />)
    fireEvent.click(screen.getByTitle('클릭테스트'))
    expect(defaultProps.onSelectDate).toHaveBeenCalledTimes(1)
    const calledDate: Date = defaultProps.onSelectDate.mock.calls[0][0]
    expect(calledDate.getFullYear()).toBe(2025)
    expect(calledDate.getMonth()).toBe(5)
    expect(calledDate.getDate()).toBe(10)
  })
})

// ── label_color 색상 우선순위 (is_all_day=true 기준: solid fill) ──

describe('라벨 색상 우선순위', () => {
  it('label_color가 있으면 일정 칩이 label_color의 display 색상을 사용한다', () => {
    const event = makeEvent({ is_all_day: true, label_color: '#10b981', title: '에메랄드 일정' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('에메랄드 일정')
    expect(chip.style.backgroundColor).toBe('var(--event-label-fill)')
    expect(chip.style.getPropertyValue('--event-label-light-fill')).toBe('#3db888')
  })

  it('label_color가 null이면 캘린더 색상의 display 색상을 사용한다', () => {
    const event = makeEvent({ is_all_day: true, label_color: null, calendar_id: 'cal-1', title: '캘린더색 일정' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('캘린더색 일정')
    // calendars[0].color = '#f97316' → toDisplayColor → #e89454 = rgb(232, 148, 84)
    expect(chip.style.backgroundColor).toBe('rgb(232, 148, 84)')
  })

  it('label_color도 없고 calendar_id도 null이면 fallback hex 색상을 사용한다', () => {
    const event = makeEvent({ is_all_day: true, label_color: null, calendar_id: null, title: '폴백 일정' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('폴백 일정')
    // fallback #94a3b8 = rgb(148, 163, 184)
    expect(chip.style.backgroundColor).toBe('rgb(148, 163, 184)')
  })

  it('calendar_id=null, label_color=null, is_all_day=false 이벤트는 fallback 색 tint 배경으로 렌더된다', () => {
    const event = makeEvent({ is_all_day: false, label_color: null, calendar_id: null, title: '폴백 timed' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('폴백 timed')
    // timed: fallback tint and theme-aware foreground
    // #94a3b826 → rgba(148, 163, 184, 0.15)
    expect(chip.style.backgroundColor).toBe('rgba(148, 163, 184, 0.15)')
    expect(chip.style.getPropertyValue('--calendar-label-color')).toBe('#94a3b8')
    expect(chip).toHaveClass('calendar-tinted-label')
  })
})

// ── 칩 variant: allDay vs timed ──────────────────────────────

describe('칩 variant', () => {
  it('is_all_day=true 단일 일정은 solid fill + contrasting ink로 렌더된다', () => {
    const event = makeEvent({ label_color: '#f97316', is_all_day: true, title: '종일일정' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('종일일정')
    expect(chip.style.getPropertyValue('--event-label-light-fill')).toBe('#ed9c6c')
    expect(chip.style.getPropertyValue('--event-label-light-ink')).toBe('#59260c')
    expect(chip.style.backgroundColor).toBe('var(--event-label-fill)')
    expect(chip.style.color).toBe('var(--event-label-ink)')
    expect(chip).not.toHaveClass('calendar-tinted-label')
  })

  it('is_all_day=false 단일 일정은 tint 배경 + colored text로 렌더된다', () => {
    const event = makeEvent({ label_color: '#f97316', is_all_day: false, title: '시간일정' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('시간일정')
    expect(chip.style.backgroundColor).toBe('var(--event-label-fill)')
    expect(chip.style.color).toBe('var(--event-label-ink)')
    expect(chip.style.getPropertyValue('--event-label-light-fill')).toBe('#fbe9df')
    expect(chip.style.getPropertyValue('--event-label-dark-fill')).toBe('#473023')
    expect(chip.style.getPropertyValue('--event-label-dark-ink')).toBe('#f8d7c4')
  })

  it('같은 날 allDay + timed 이벤트가 함께 있을 때 둘 다 올바른 variant로 렌더된다', () => {
    const allDay = makeEvent({ id: 'a1', label_color: '#f97316', is_all_day: true, title: '종일', start_at: '2025-06-15T00:00:00Z' })
    const timed = makeEvent({ id: 'a2', label_color: '#f97316', is_all_day: false, title: '시간', start_at: '2025-06-15T10:00:00Z' })
    render(<CalendarGrid {...defaultProps} events={[allDay, timed]} />)

    const allDayChip = screen.getByText('종일')
    expect(allDayChip.style.getPropertyValue('--event-label-light-fill')).toBe('#ed9c6c')
    expect(allDayChip.style.getPropertyValue('--event-label-light-ink')).toBe('#59260c')

    const timedChip = screen.getByText('시간')
    expect(timedChip.style.getPropertyValue('--event-label-light-fill')).toBe('#fbe9df')
    expect(timedChip.style.getPropertyValue('--event-label-light-ink')).toBe('#5f3e2b')
  })

  it('선명한 색의 종일·시간·여러 날 칩에 같은 테마 쌍을 전달한다', () => {
    const allDay = makeEvent({ id: 'v1', title: '선명한 종일', label_color: '#ffaccf', is_all_day: true })
    const timed = makeEvent({ id: 'v2', title: '선명한 시간', label_color: '#ffaccf', is_all_day: false })
    const multi = makeEvent({
      id: 'v3',
      title: '선명한 여러 날',
      label_color: '#ffaccf',
      is_all_day: true,
      start_at: '2025-06-21T00:00:00Z',
      end_at: '2025-06-23T00:00:00Z',
    })
    render(<CalendarGrid {...defaultProps} events={[allDay, timed, multi]} />)
    for (const title of ['선명한 종일', '선명한 시간', '선명한 여러 날']) {
      const chip = screen.getAllByRole('button', { name: title })[0]
      const timed = title === '선명한 시간'
      expect(chip.style.getPropertyValue('--event-label-dark-fill')).toBe(timed ? '#9a1853' : '#aa1a5b')
      expect(chip.style.getPropertyValue('--event-label-dark-ink')).toBe('#ffd4e6')
      expect(chip.style.getPropertyValue('--event-label-light-fill')).toBe(timed ? '#f7559c' : '#f64a96')
      expect(chip.style.getPropertyValue('--event-label-light-ink')).toBe('#4d0027')
      expect(chip.style.color).toBe('var(--event-label-ink)')
      expect(chip.style.backgroundColor).toBe('var(--event-label-fill)')
    }
  })

  it('같은 날의 종일·시간 일정 칩을 가운데 정렬한다', () => {
    const allDay = makeEvent({ id: 'a1', title: '휴가', is_all_day: true })
    const timed = makeEvent({ id: 'a2', title: 'ランチ', is_all_day: false })
    render(<CalendarGrid {...defaultProps} events={[allDay, timed]} />)
    for (const title of ['휴가', 'ランチ']) {
      const chip = screen.getByRole('button', { name: title })
      expect(chip).toHaveClass('text-center', 'text-[10px]', 'text-clip', 'whitespace-nowrap')
      expect(chip).toHaveAttribute('title', title)
    }
  })

  it('같은 날 여러 공휴일 칩을 기존 색상·크기로 가운데 정렬하고 넘친 부분만 자른다', () => {
    const holidays = [
      { date: '2025-06-06', localName: '현충일', countryCode: 'KR' },
      { date: '2025-06-06', localName: '振替休日（スポーツの日）', countryCode: 'JP' },
    ]
    render(<CalendarGrid {...defaultProps} holidays={holidays} />)
    for (const { localName } of holidays) {
      const chip = screen.getByText(localName)
      expect(chip).toHaveClass(
        'text-center', 'text-clip', 'overflow-hidden', 'whitespace-nowrap', 'h-[17px]', 'text-[11px]',
        'bg-red-200', 'text-red-950', 'dark:bg-red-900', 'dark:text-red-100'
      )
      expect(chip).not.toHaveClass('truncate')
      expect(chip).toHaveAttribute('title', localName)
      expect(screen.queryByRole('button', { name: localName })).not.toBeInTheDocument()
    }
    expect(screen.getByText(holidays[0].localName).nextElementSibling).toHaveTextContent(holidays[1].localName)
  })

  it('긴 제목의 timed 칩은 10px 한 줄로 표시하고 넘친 부분만 자른다', () => {
    const event = makeEvent({ is_all_day: false, title: '제목이매우긴시간지정일정입니다넘치면어떻게되나요' })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByText('제목이매우긴시간지정일정입니다넘치면어떻게되나요')
    expect(chip).toHaveClass('text-[10px]', 'text-clip', 'whitespace-nowrap', 'overflow-hidden')
    expect(chip).not.toHaveClass('truncate')
    expect(chip).toHaveAttribute('title', chip.textContent)
  })
  it('여러 날 일정 제목도 10px 한 줄 자르기를 사용하며 접근 가능한 원문은 유지한다', () => {
    const title = '家族旅行 오사카 family trip'
    const event = makeEvent({ is_all_day: true, start_at: '2025-06-10T00:00:00+09:00', end_at: '2025-06-12T00:00:00+09:00', title })
    render(<CalendarGrid {...defaultProps} events={[event]} />)
    const chip = screen.getByRole('button', { name: title })
    expect(chip).toHaveClass('text-[10px]', 'justify-center')
    expect(chip).not.toHaveClass('text-center')
    expect(chip).toHaveAttribute('data-multi-day', 'true')
    expect(screen.getByText(title)).toHaveClass('text-clip', 'overflow-hidden', 'whitespace-nowrap')
  })

})

// ── 공휴일·이벤트 칩 간격 ────────────────────────────────────

describe('공휴일-이벤트 칩 간격', () => {
  it('공휴일과 이벤트가 같은 날에 있으면 이벤트 블록에 mt-0.5가 적용된다', () => {
    const holidays: Holiday[] = [{ date: '2025-06-15', localName: '테스트공휴일', countryCode: 'KR' }]
    const event = makeEvent({ title: '테스트일정', start_at: '2025-06-15T10:00:00Z' })
    render(<CalendarGrid {...defaultProps} events={[event]} holidays={holidays} />)
    const chip = screen.getByText('테스트일정')
    expect(chip.parentElement).toHaveClass('mt-0.5')
  })

  it('이벤트만 있고 같은 날 공휴일이 없으면 이벤트 블록에 mt-0.5가 없다', () => {
    render(<CalendarGrid {...defaultProps} />)
    const chip = screen.getByText('생일파티')
    expect(chip.parentElement).not.toHaveClass('mt-0.5')
  })

  it('공휴일이 다른 날에 있으면 이벤트 날짜의 블록에 mt-0.5가 없다', () => {
    const holidays: Holiday[] = [{ date: '2025-06-06', localName: '현충일', countryCode: 'KR' }]
    render(<CalendarGrid {...defaultProps} holidays={holidays} />)
    // 이벤트(생일파티)는 6/15, 공휴일은 6/6 → 6/15 이벤트 블록에 mt-0.5 없어야 함
    const chip = screen.getByText('생일파티')
    expect(chip.parentElement).not.toHaveClass('mt-0.5')
  })

  it('같은 주에 공휴일과 멀티데이 종일 일정이 겹치면 멀티데이 bar가 공휴일 아래에서 시작한다', () => {
    const holidays: Holiday[] = [{ date: '2025-06-15', localName: '테스트공휴일', countryCode: 'KR' }]
    const event = makeEvent({
      id: 'row-priority',
      title: '연속휴가',
      is_all_day: true,
      start_at: '2025-06-15T00:00:00Z',
      end_at: '2025-06-16T00:00:00Z',
    })

    render(<CalendarGrid {...defaultProps} events={[event]} holidays={holidays} />)

    expect(screen.getByTestId('lane-spacer-2025-06-15')).toHaveStyle({ height: '20px' })
    expect(screen.getByTestId('lane-spacer-2025-06-16')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('multi-segment-row-priority-row2-piece0')).toHaveStyle({ top: '19px' })
    expect(screen.getByTestId('multi-segment-row-priority-row2-piece1')).toHaveStyle({ top: '0px' })
  })

  it('같은 주 내부 holiday split으로 생긴 조각에는 가짜 continuation 화살표가 보이지 않는다', () => {
    const holidays: Holiday[] = [
      { date: '2025-06-17', localName: '테스트공휴일', countryCode: 'KR' },
    ]
    const event = makeEvent({
      id: 'holiday-split',
      title: '연속휴가',
      is_all_day: true,
      start_at: '2025-06-15T00:00:00Z',
      end_at: '2025-06-18T00:00:00Z',
    })

    render(<CalendarGrid {...defaultProps} events={[event]} holidays={holidays} />)

    const bars = screen.getAllByTitle('연속휴가')
    expect(bars).toHaveLength(3)
    expect(bars[0].textContent).not.toMatch(/[‹›]/)
    expect(bars[1].textContent).not.toMatch(/[‹›]/)
    expect(bars[2].textContent).not.toMatch(/[‹›]/)
  })

  it('공휴일이 없는 구간은 같은 주 안에서도 불필요하게 아래로 처지지 않는다', () => {
    const holidays: Holiday[] = [
      { date: '2026-05-24', localName: '부처님오신날', countryCode: 'KR' },
      { date: '2026-05-25', localName: '대체공휴일', countryCode: 'KR' },
    ]
    const event = makeEvent({
      id: 'geunchang-japan',
      title: '근짱 일본',
      is_all_day: true,
      start_at: '2026-05-28T00:00:00Z',
      end_at: '2026-06-02T00:00:00Z',
    })

    render(<CalendarGrid {...defaultProps} year={2026} month={4} events={[event]} holidays={holidays} />)

    expect(screen.getByTestId('multi-segment-geunchang-japan-row4-piece0')).toHaveStyle({ top: '0px' })
    expect(screen.getByTestId('multi-segment-geunchang-japan-row5-piece0')).toHaveStyle({ top: '0px' })
  })

  it('연속 공휴일 구간을 가로지르는 멀티데이 일정은 공휴일보다 위에 유지된다', () => {
    const holidays: Holiday[] = [
      { date: '2026-09-21', localName: '敬老の日', countryCode: 'JP' },
      { date: '2026-09-22', localName: '国民の休日', countryCode: 'JP' },
      { date: '2026-09-23', localName: '秋分の日', countryCode: 'JP' },
      { date: '2026-09-24', localName: '추석', countryCode: 'KR' },
      { date: '2026-09-25', localName: '추석', countryCode: 'KR' },
      { date: '2026-09-26', localName: '추석', countryCode: 'KR' },
    ]
    const event = makeEvent({
      id: 'jeonju-japan',
      title: '전주in日本',
      is_all_day: true,
      start_at: '2026-09-20T00:00:00Z',
      end_at: '2026-09-26T00:00:00Z',
    })

    render(<CalendarGrid {...defaultProps} year={2026} month={8} events={[event]} holidays={holidays} />)

    expect(screen.getByTestId('lane-spacer-2026-09-21')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('lane-spacer-2026-09-26')).toHaveStyle({ height: '18px' })
    expect(screen.getByTestId('multi-segment-jeonju-japan-row3-piece0')).toHaveStyle({ top: '0px' })
  })
})
