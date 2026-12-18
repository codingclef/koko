import { render, screen, fireEvent, within } from '@testing-library/react'
import { DayEventsSheet } from '@/components/calendar/DayEventsSheet'
import type { Calendar, CalendarEvent } from '@/lib/calendar'

const calendars: Calendar[] = [
  { id: 'cal-1', family_id: 'fam-1', created_by: 'user-1', name: 'JGBB', color: '#22c55e', created_at: '', updated_at: '' },
]

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'evt-1',
    family_id: 'fam-1',
    calendar_id: 'cal-1',
    created_by: 'user-1',
    created_at: '',
    updated_at: '',
    title: '테스트 일정',
    description: null,
    start_at: '2026-04-13T09:00:00',
    end_at: null,
    is_all_day: false,
    is_cancelled: false,
    label_color: null,
    series_id: null,
    series_occurrence_date: null,
    ...overrides,
  }
}

const defaultProps = {
  date: new Date(2026, 3, 13),
  calendars,
  onClose: jest.fn(),
  onSelectEvent: jest.fn(),
  onAddEvent: jest.fn(),
}

describe('DayEventsSheet', () => {
  beforeEach(() => jest.clearAllMocks())

  it('종일 일정은 "종일"로 표시된다', () => {
    render(<DayEventsSheet {...defaultProps} events={[makeEvent({ is_all_day: true })]} />)
    expect(screen.getByText(/종일/)).toBeInTheDocument()
  })

  it('end_at이 없는 비종일 일정은 시작시간만 표시된다', () => {
    render(<DayEventsSheet {...defaultProps} events={[makeEvent({ end_at: null })]} />)
    expect(screen.getByText(/09:00/)).toBeInTheDocument()
    expect(screen.queryByText(/~/)).not.toBeInTheDocument()
  })

  it('end_at이 있는 비종일 일정은 시작~종료 형식으로 표시된다', () => {
    render(
      <DayEventsSheet
        {...defaultProps}
        events={[makeEvent({ end_at: '2026-04-13T10:30:00' })]}
      />
    )
    expect(screen.getByText(/09:00~10:30/)).toBeInTheDocument()
  })

  it('description이 있으면 미리보기가 렌더링된다', () => {
    render(
      <DayEventsSheet
        {...defaultProps}
        events={[makeEvent({ description: '회의 준비물 챙기기' })]}
      />
    )
    expect(screen.getByText('회의 준비물 챙기기')).toBeInTheDocument()
  })

  it('description이 null이면 미리보기가 렌더링되지 않는다', () => {
    render(<DayEventsSheet {...defaultProps} events={[makeEvent({ description: null })]} />)
    // title만 있고 description 관련 요소 없음
    expect(screen.getByText('테스트 일정')).toBeInTheDocument()
    expect(screen.queryByText('회의')).not.toBeInTheDocument()
  })

  it('해당 날짜의 일정이 없으면 빈 상태 메시지를 표시한다', () => {
    render(<DayEventsSheet {...defaultProps} events={[]} />)
    expect(screen.getByText('이날은 일정이 없어요.')).toBeInTheDocument()
  })

  it('공휴일만 있는 날에는 선택한 현지 날짜의 공휴일 원문만 표시한다', () => {
    const jp = 'スポーツの日の振替休日（長い表示名の確認用）'
    const kr = '어린이날 대체공휴일(긴 이름 표시 확인용)'
    render(
      <DayEventsSheet
        {...defaultProps}
        date={new Date(2026, 3, 13, 0, 10)}
        events={[]}
        holidays={[
          { date: '2026-04-12', localName: '전날 공휴일', countryCode: 'KR' },
          { date: '2026-04-13', localName: jp, countryCode: 'JP' },
          { date: '2026-04-13', localName: kr, countryCode: 'KR' },
          { date: '2026-04-14', localName: '다음 날 공휴일', countryCode: 'JP' },
          { date: '2026-05-13', localName: '다음 달 공휴일', countryCode: 'JP' },
        ]}
      />
    )
    const section = screen.getByRole('region', { name: '공휴일' })
    const rows = within(section).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([jp, kr])
    expect(rows[0]).toHaveAttribute('lang', 'ja')
    expect(rows[1]).toHaveAttribute('lang', 'ko')
    for (const row of rows) {
      expect(row).toHaveClass('whitespace-normal', '[overflow-wrap:anywhere]')
      expect(row).not.toHaveClass('truncate')
    }
    expect(within(section).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('이날은 일정이 없어요.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '이 날짜에 일정 추가' }))
    expect(defaultProps.onAddEvent).toHaveBeenCalledTimes(1)
  })

  it('공휴일을 일정 위에 두고 일정 순서와 선택 동작을 유지한다', () => {
    const first = makeEvent({ id: 'first', title: '일정 하나' })
    const second = makeEvent({ id: 'second', title: '일정 둘' })
    const holiday = { date: '2026-04-13', localName: '공휴일 원문', countryCode: 'KR' }
    render(<DayEventsSheet {...defaultProps} events={[first, second]} holidays={[holiday]} />)
    const region = screen.getByRole('region', { name: '공휴일' })
    const firstButton = screen.getByRole('button', { name: /일정 하나/ })
    const secondButton = screen.getByRole('button', { name: /일정 둘/ })
    expect(region.compareDocumentPosition(firstButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(firstButton.compareDocumentPosition(secondButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(secondButton)
    expect(defaultProps.onSelectEvent).toHaveBeenCalledWith(second)
  })

  it('닫기 버튼 클릭 시 onClose가 호출된다', () => {
    render(<DayEventsSheet {...defaultProps} events={[]} />)
    fireEvent.click(screen.getByRole('button', { name: '하루 일정 닫기' }))
    expect(defaultProps.onClose).toHaveBeenCalled()
  })

  it('일정 클릭 시 onSelectEvent가 호출된다', () => {
    const evt = makeEvent()
    render(<DayEventsSheet {...defaultProps} events={[evt]} />)
    fireEvent.click(screen.getByText('테스트 일정'))
    expect(defaultProps.onSelectEvent).toHaveBeenCalledWith(evt)
  })

  it('일정 추가 버튼 클릭 시 onAddEvent가 호출된다', () => {
    render(<DayEventsSheet {...defaultProps} events={[]} />)
    fireEvent.click(screen.getByText('일정 추가'))
    expect(defaultProps.onAddEvent).toHaveBeenCalled()
  })

  it('멀티데이 종일 일정: 중간 날짜 클릭 시 일정이 표시된다', () => {
    // 4/11 ~ 4/15 여행, date=4/13 (중간)
    const multiDay = makeEvent({
      id: 'multi-1',
      title: '해외여행',
      is_all_day: true,
      start_at: '2026-04-11T00:00:00',
      end_at: '2026-04-15T00:00:00',
    })
    render(<DayEventsSheet {...defaultProps} events={[multiDay]} />)
    expect(screen.getByText('해외여행')).toBeInTheDocument()
    expect(screen.queryByText('이날은 일정이 없어요.')).not.toBeInTheDocument()
  })

  it('멀티데이 종일 일정: 종료일 클릭 시 일정이 표시된다', () => {
    const multiDay = makeEvent({
      id: 'multi-2',
      title: '해외여행',
      is_all_day: true,
      start_at: '2026-04-11T00:00:00',
      end_at: '2026-04-13T00:00:00',
    })
    render(<DayEventsSheet {...defaultProps} events={[multiDay]} />)
    expect(screen.getByText('해외여행')).toBeInTheDocument()
  })

  it('멀티데이 종일 일정: 범위 바깥 날짜는 표시되지 않는다', () => {
    const multiDay = makeEvent({
      id: 'multi-3',
      title: '범위밖여행',
      is_all_day: true,
      start_at: '2026-04-01T00:00:00',
      end_at: '2026-04-10T00:00:00',
    })
    render(<DayEventsSheet {...defaultProps} events={[multiDay]} />)
    expect(screen.queryByText('범위밖여행')).not.toBeInTheDocument()
    expect(screen.getByText('이날은 일정이 없어요.')).toBeInTheDocument()
  })
})
