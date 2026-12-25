import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { CalendarListSheet } from '@/components/calendar/CalendarListSheet'
import { getCalendarEventsForExport, type Calendar, type CalendarEvent, type FamilyMember } from '@/lib/calendar'
import { exportCalendarIcs } from '@/lib/ics'

jest.mock('@/lib/calendar', () => ({
  getCalendarMembers: jest.fn().mockResolvedValue([]),
  getCalendarMembersForCalendars: jest.fn().mockResolvedValue([]),
  getCalendarEventsForExport: jest.fn().mockResolvedValue([]),
  CALENDAR_COLORS: ['#f97316'],
  CALENDAR_COLOR_NAMES: { '#f97316': '주황색' },
}))

jest.mock('@/lib/ics', () => ({
  exportCalendarIcs: jest.fn().mockResolvedValue('downloaded'),
}))

jest.mock('@/components/calendar/CalendarDetailScreen', () => ({
  CalendarDetailScreen: ({
    onBack,
    onSave,
  }: {
    onBack: () => void
    onSave: (id: string, name: string, color: string, memberIds: string[] | null) => Promise<void>
  }) => (
    <div data-testid="calendar-detail">
      <button onClick={onBack}>뒤로</button>
      {/* 실제 컴포넌트처럼 save 후 onBack 호출 */}
      <button onClick={() => onSave('cal-1', '가족', '#f97316', null).then(onBack)}>저장(null멤버)</button>
      <button onClick={() => onSave('cal-1', '가족', '#f97316', []).then(onBack)}>저장(빈멤버)</button>
    </div>
  ),
}))

const mockCalendars: Calendar[] = [{
  id: 'cal-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '가족',
  color: '#f97316',
  created_at: '',
  updated_at: '',
}]

const mockEvent: CalendarEvent = {
  id: 'evt-1',
  family_id: 'fam-1',
  calendar_id: 'cal-1',
  created_by: 'user-1',
  title: '정기 검진',
  description: null,
  start_at: '2026-12-24T05:00:00.000Z',
  end_at: '2026-12-24T06:00:00.000Z',
  is_all_day: false,
  is_cancelled: false,
  label_color: null,
  series_id: null,
  series_occurrence_date: null,
  created_at: '',
  updated_at: '',
}

const defaultProps = {
  familyId: 'fam-1',
  calendars: mockCalendars,
  familyMembers: [] as FamilyMember[],
  currentUserId: 'user-1',
  onClose: jest.fn(),
  onAdd: jest.fn(),
  onSave: jest.fn().mockResolvedValue(undefined),
  onDelete: jest.fn(),
}

const mockGetCalendarEventsForExport = getCalendarEventsForExport as jest.MockedFunction<typeof getCalendarEventsForExport>
const mockExportCalendarIcs = exportCalendarIcs as jest.MockedFunction<typeof exportCalendarIcs>

describe('CalendarListSheet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    defaultProps.onSave.mockResolvedValue(undefined)
    mockGetCalendarEventsForExport.mockResolvedValue([])
    mockExportCalendarIcs.mockResolvedValue('downloaded')
  })

  it('캘린더 클릭 시 상세 뷰로 진입', async () => {
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByText('가족'))

    expect(await screen.findByTestId('calendar-detail')).toBeInTheDocument()
  })

  it('뒤로 클릭 시 리스트 뷰로 복귀', async () => {
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByText('가족'))
    await screen.findByTestId('calendar-detail')

    fireEvent.click(screen.getByText('뒤로'))

    expect(screen.queryByTestId('calendar-detail')).not.toBeInTheDocument()
    expect(screen.getByText('가족')).toBeInTheDocument()
  })

  it('새로운 캘린더 만들기 클릭 시 onAdd 호출', () => {
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByText('새로운 캘린더 만들기'))

    expect(defaultProps.onAdd).toHaveBeenCalled()
  })

  it('가족 전체 일정 내보내기 버튼 클릭 시 calendarId=null로 일정을 조회하고 .ics로 내보낸다', async () => {
    mockGetCalendarEventsForExport.mockResolvedValueOnce([{ ...mockEvent, calendar_id: null }])
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: '가족 전체 일정 내보내기 (.ics)' }))

    await waitFor(() => {
      expect(mockGetCalendarEventsForExport).toHaveBeenCalledWith('fam-1', null)
      expect(mockExportCalendarIcs).toHaveBeenCalledWith('가족 전체 일정', [{ ...mockEvent, calendar_id: null }])
    })
    expect(await screen.findByRole('status')).toHaveTextContent('가족 전체 일정 1건을 .ics 파일로 저장했어요.')
  })

  it('개별 캘린더 내보내기 버튼 클릭 시 상세 화면으로 이동하지 않고 해당 캘린더만 내보낸다', async () => {
    mockGetCalendarEventsForExport.mockResolvedValueOnce([mockEvent])
    mockExportCalendarIcs.mockResolvedValueOnce('shared')
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: '가족 내보내기 (.ics)' }))

    await waitFor(() => {
      expect(mockGetCalendarEventsForExport).toHaveBeenCalledWith('fam-1', 'cal-1')
      expect(mockExportCalendarIcs).toHaveBeenCalledWith('가족', [mockEvent])
    })
    expect(screen.queryByTestId('calendar-detail')).not.toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('가족 일정 1건을 내보냈어요.')
  })

  it('공유를 취소(cancelled)하면 완료 안내 배너를 표시하지 않는다', async () => {
    mockGetCalendarEventsForExport.mockResolvedValueOnce([mockEvent])
    mockExportCalendarIcs.mockResolvedValueOnce('cancelled')
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: '가족 내보내기 (.ics)' }))

    await waitFor(() => {
      expect(mockExportCalendarIcs).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('일정 조회 중 시트가 언마운트되면 공유/다운로드를 실행하지 않는다', async () => {
    let resolveFetch: (events: CalendarEvent[]) => void = () => {}
    mockGetCalendarEventsForExport.mockImplementationOnce(
      () => new Promise<CalendarEvent[]>((resolve) => { resolveFetch = resolve })
    )
    const { unmount } = render(<CalendarListSheet {...defaultProps} />)

    const exportBtn = screen.getByRole('button', { name: '가족 내보내기 (.ics)' })
    fireEvent.click(exportBtn)
    expect(exportBtn).toBeDisabled()
    expect(exportBtn).toHaveAttribute('aria-busy', 'true')

    // 빠른 중복 클릭은 무시된다
    fireEvent.click(exportBtn)
    expect(mockGetCalendarEventsForExport).toHaveBeenCalledTimes(1)

    unmount()
    resolveFetch([mockEvent])
    await Promise.resolve()

    expect(mockExportCalendarIcs).not.toHaveBeenCalled()
  })

  it('내보낼 일정이 없으면 안내 메시지를 표시하고 .ics 생성을 건너뛴다', async () => {
    mockGetCalendarEventsForExport.mockResolvedValueOnce([])
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: '가족 내보내기 (.ics)' }))

    expect(await screen.findByRole('status')).toHaveTextContent('가족에 내보낼 일정이 없어요.')
    expect(mockExportCalendarIcs).not.toHaveBeenCalled()
  })

  it('내보내기 중 오류가 발생하면 alert 메시지를 표시한다', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    mockGetCalendarEventsForExport.mockRejectedValueOnce(new Error('network error'))
    render(<CalendarListSheet {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: '가족 내보내기 (.ics)' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('일정을 내보내지 못했어요. 다시 시도해주세요.')
    consoleSpy.mockRestore()
  })
})
