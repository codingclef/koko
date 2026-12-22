import { render, screen, fireEvent, act, createEvent, within } from '@testing-library/react'
import { EventFormModal } from '@/components/calendar/EventFormModal'
import { getEventSuggestions, type Calendar } from '@/lib/calendar'

jest.mock('@/lib/calendar', () => ({
  getEventSuggestions: jest.fn().mockResolvedValue([]),
}))
jest.mock('@/lib/supabase', () => ({
  supabase: {},
}))
const offerAvailable = jest.fn().mockReturnValue(true)
const dismissOffer = jest.fn()
jest.mock('@/lib/push', () => ({
  canOfferEventAlarmPush: () => offerAvailable(),
  dismissEventAlarmPushOffer: () => dismissOffer(),
}))

jest.mock('@/components/calendar/TimeWheelPicker', () => ({
  TimeWheelPicker: ({
    hours,
    minutes,
    onChange,
  }: {
    hours: number
    minutes: number
    onChange: (h: number, m: number) => void
  }) => (
    <div data-testid="time-wheel-picker">
      <input
        data-testid="wheel-hours"
        type="number"
        value={hours}
        onChange={(e) => onChange(parseInt(e.target.value), minutes)}
      />
      <input
        data-testid="wheel-minutes"
        type="number"
        value={minutes}
        onChange={(e) => onChange(hours, parseInt(e.target.value))}
      />
    </div>
  ),
}))

const calendars: Calendar[] = [
  { id: 'cal-1', family_id: 'fam-1', created_by: 'user-1', name: '가족', color: '#f97316', created_at: '', updated_at: '' },
]

const multipleCalendars: Calendar[] = [
  ...calendars,
  { id: 'cal-2', family_id: 'fam-1', created_by: 'user-1', name: '개인', color: '#3b82f6', created_at: '', updated_at: '' },
]

const defaultProps = {
  calendars,
  onClose: jest.fn(),
  onSave: jest.fn().mockResolvedValue(undefined),
}

const mockGetEventSuggestions = getEventSuggestions as jest.MockedFunction<typeof getEventSuggestions>

describe('EventFormModal', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('풀스크린으로 렌더링된다 (fixed inset-0)', () => {
    const { container } = render(<EventFormModal {...defaultProps} />)
    const root = container.firstChild as HTMLElement
    expect(root.className).toMatch(/fixed/)
    expect(root.className).toMatch(/inset-0/)
  })

  it('시트 컨테이너에 safe-area 상단 패딩을 적용한다', () => {
    const { container } = render(<EventFormModal {...defaultProps} />)
    const sheet = container.querySelector('.h-dvh') as HTMLElement
    expect(sheet).toHaveStyle({ paddingTop: 'env(safe-area-inset-top, 0px)' })
  })

  it('데스크톱에서는 입력창 너비를 640px로 제한한다', () => {
    const { container } = render(<EventFormModal {...defaultProps} />)
    const sheet = container.querySelector('.h-dvh') as HTMLElement

    expect(sheet).toHaveClass('sm:max-w-[640px]')
    expect(sheet).toHaveAccessibleName('일정 추가')
  })

  it('종일 모드에서 날짜 input만 렌더링된다', () => {
    render(<EventFormModal {...defaultProps} />)
    const dateInputs = screen.getAllByDisplayValue(/\d{4}-\d{2}-\d{2}/)
    expect(dateInputs.length).toBeGreaterThan(0)
    // 시간 wheel picker는 종일 모드에서 없어야 함
    expect(screen.queryByTestId('time-wheel-picker')).not.toBeInTheDocument()
  })

  it('종일 해제 시 시간 버튼이 나타난다', () => {
    render(<EventFormModal {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: '종일' }))

    // 시간 버튼(HH:MM 형태)이 나타나야 함
    expect(screen.getByText('09:00')).toBeInTheDocument()
    expect(screen.getByText('10:00')).toBeInTheDocument()
  })

  it('일정 유형에 맞는 프리셋과 단위만 표시하고 개월을 저장한다', async () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date(2028, 2, 31)} />)
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '종일 행사' } })
    expect(screen.queryByRole('button', { name: '10분 전 추가' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1주 전 추가' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '직접 설정' }))
    const units = screen.getByRole('listbox', { name: '알람 단위' })
    expect(within(units).getAllByRole('option').map((o) => o.textContent)).toEqual(['일 전', '주 전', '개월 전'])
    Object.defineProperty(units, 'scrollTo', { value: jest.fn() })
    fireEvent.keyDown(units, { key: 'ArrowDown' })
    fireEvent.keyDown(units, { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))
    expect(defaultProps.onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('설정 중인 알람')
    fireEvent.click(screen.getByRole('button', { name: '추가' }))
    expect(screen.getByRole('button', { name: '1개월 전 수정' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ reminderMinutes: [-1] }))
  })

  it('분 휠이 스크롤을 반영하기 전에 추가해도 중앙값을 확정한다', async () => {
    render(<EventFormModal {...defaultProps} />)
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '회의' } })
    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    fireEvent.click(screen.getByRole('button', { name: '직접 설정' }))
    const amount = screen.getByRole('listbox', { name: '알람 숫자' })
    expect(within(amount).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['5', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'])
    amount.scrollTop = 10 * 44
    fireEvent.scroll(amount)
    fireEvent.click(screen.getByRole('button', { name: '추가' }))
    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    expect(screen.getByText('변경 또는 삭제가 필요해요')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '저장' }))
    expect(defaultProps.onSave).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ reminderMinutes: [55] }))
  })

  it('제목 없으면 저장 버튼이 disabled다', () => {
    render(<EventFormModal {...defaultProps} />)
    const saveBtn = screen.getByText('저장')
    expect(saveBtn).toBeDisabled()
  })

  it('제목 입력 후 저장 버튼이 활성화된다', () => {
    render(<EventFormModal {...defaultProps} />)
    const titleInput = screen.getByPlaceholderText('제목')
    fireEvent.change(titleInput, { target: { value: '테스트 일정' } })
    const saveBtn = screen.getByText('저장')
    expect(saveBtn).not.toBeDisabled()
  })

  it('레퍼런스 레이아웃 순서로 주요 항목을 표시한다', () => {
    render(<EventFormModal {...defaultProps} />)

    const orderedNodes = [
      screen.getByPlaceholderText('제목'),
      screen.getByText('가족'),
      screen.getByText('종일'),
      screen.getByText('시작'),
      screen.getByText('종료'),
      screen.getByText('라벨'),
      screen.getByText('알람'),
      screen.getByPlaceholderText('메모 (선택)'),
      screen.getByText('반복'),
    ]

    orderedNodes.slice(1).forEach((node, index) => {
      expect(
        orderedNodes[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
  })

  it('저장 시 onSave가 startAt, endAt, isAllDay를 포함해 호출된다', async () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    const titleInput = screen.getByPlaceholderText('제목')
    fireEvent.change(titleInput, { target: { value: '생일' } })

    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '생일',
        isAllDay: true,
        startAt: expect.any(String),
        endAt: expect.any(String),
        localStartDate: '2026-03-31',
        localEndDate: '2026-03-31',
      })
    )
  })

  const appointment = {
    id: 'visit', family_id: 'fam-1', calendar_id: 'cal-1', created_by: 'user-1',
    title: '검진', description: null, is_all_day: false, is_cancelled: false,
    start_at: new Date('2027-01-18T08:45').toISOString(),
    end_at: new Date('2027-01-18T09:10').toISOString(),
    label_color: null, series_id: null, series_occurrence_date: null, created_at: '', updated_at: '',
  }

  it.each(['시작', '종료'])('%s 날짜를 전년으로 옮겨도 25분 일정을 유지한다', async (field) => {
    render(<EventFormModal {...defaultProps} initial={appointment} />)
    fireEvent.change(screen.getByLabelText(new RegExp(field + ' 날짜')), { target: { value: '2026-12-21' } })
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({
      startAt: new Date('2026-12-21T08:45').toISOString(),
      endAt: new Date('2026-12-21T09:10').toISOString(),
    }))
  })

  it.each(['시작', '종료'])('%s 날짜를 지우면 원래 날짜로 저장한다', async (field) => {
    render(<EventFormModal {...defaultProps} initial={appointment} />)
    fireEvent.change(screen.getByLabelText(new RegExp(field + ' 날짜')), { target: { value: '' } })
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({
      startAt: appointment.start_at, endAt: appointment.end_at,
    }))
  })

  it('종일 일정의 기간 조절과 양방향 이동을 구분한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date(2027, 0, 10)} />)
    const start = screen.getByLabelText(/시작 날짜/)
    const end = screen.getByLabelText(/종료 날짜/)
    fireEvent.change(end, { target: { value: '2027-01-12' } })
    expect(end).not.toHaveAttribute('min')
    expect(start).toHaveValue('2027-01-10')
    fireEvent.change(end, { target: { value: '2027-01-08' } })
    expect(start).toHaveValue('2027-01-06')
    expect(end).toHaveValue('2027-01-08')
    fireEvent.change(start, { target: { value: '2027-01-30' } })
    expect(end).toHaveValue('2027-02-01')
  })

  it('자정을 넘는 일정의 날짜 간격과 시각을 유지한다', async () => {
    render(<EventFormModal {...defaultProps} initial={{
      ...appointment, end_at: new Date('2027-01-19T01:00').toISOString(),
    }} />)
    fireEvent.change(screen.getByLabelText(/시작 날짜/), { target: { value: '2026-12-31' } })
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({
      startAt: new Date('2026-12-31T08:45').toISOString(),
      endAt: new Date('2027-01-01T01:00').toISOString(),
    }))
  })

  it('시작 날짜가 종료 날짜보다 뒤로 바뀌면 종료 날짜를 시작 날짜로 보정한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    const dateInputs = document.querySelectorAll('input[type="date"]')
    const startDateInput = dateInputs[0] as HTMLInputElement
    const endDateInput = dateInputs[1] as HTMLInputElement

    fireEvent.change(startDateInput, { target: { value: '2026-04-02' } })

    expect(startDateInput.value).toBe('2026-04-02')
    expect(endDateInput.value).toBe('2026-04-02')
  })

  it('종료 시간이 시작보다 이르면 시작 시간으로 복귀된다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    // 종일 해제
    fireEvent.click(screen.getByRole('button', { name: '종일' }))

    // 종료 시간 picker 열기
    fireEvent.click(screen.getByText('10:00'))

    // 종료 시간을 08:00으로 설정 (시작 09:00보다 이름)
    const hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '8' } })

    // 종료 시간이 시작 시간(09:00)으로 복귀 → wheel hours 값이 9가 되어야 함
    expect(hoursInput.value).toBe('9')
  })

  it('새 일정의 시작 시간이 바뀌면 종료 시간을 한 시간 뒤로 이동한다', async () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    fireEvent.click(screen.getByText('09:00'))

    const hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '11' } })

    expect(screen.getByText('11:00')).toBeInTheDocument()
    expect(screen.getByText('12:00')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '시간 일정' } })
    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        startAt: expect.any(String),
        endAt: expect.any(String),
      })
    )
    const savedParams = defaultProps.onSave.mock.calls[0][0]
    expect(new Date(savedParams.endAt).getTime() - new Date(savedParams.startAt).getTime()).toBe(60 * 60 * 1000)
  })

  it('종료 시간을 직접 바꾼 뒤 시작 시간을 바꾸면 현재 일정 길이를 유지한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    fireEvent.click(screen.getByText('10:00'))

    const minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(minutesInput, { target: { value: '30' } })
    expect(screen.getByText('10:30')).toBeInTheDocument()

    fireEvent.click(screen.getByText('09:00'))
    const hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '11' } })

    expect(screen.getByText('11:00')).toBeInTheDocument()
    expect(screen.getByText('12:30')).toBeInTheDocument()
  })

  it('기존 일정의 시작 시간이 바뀌면 기존 일정 길이만큼 종료 시간을 이동한다', () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '기존 일정',
      description: null,
      start_at: new Date('2026-03-31T13:30').toISOString(),
      end_at: new Date('2026-03-31T15:00').toISOString(),
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} />)

    fireEvent.click(screen.getByText('13:30'))
    const hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    const minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '16' } })
    fireEvent.change(minutesInput, { target: { value: '0' } })

    expect(screen.getByText('16:00')).toBeInTheDocument()
    expect(screen.getByText('17:30')).toBeInTheDocument()
  })

  it('end_at 없는 기존 일정도 사용자가 바꾼 현재 일정 길이를 유지한다', () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '종료 없음',
      description: null,
      start_at: new Date('2026-03-31T09:00').toISOString(),
      end_at: null,
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} />)

    fireEvent.click(screen.getByText('10:00'))
    let hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    let minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '12' } })
    fireEvent.change(minutesInput, { target: { value: '30' } })
    expect(screen.getByText('12:30')).toBeInTheDocument()

    fireEvent.click(screen.getByText('09:00'))
    hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '11' } })
    fireEvent.change(minutesInput, { target: { value: '0' } })

    expect(screen.getByText('11:00')).toBeInTheDocument()
    expect(screen.getByText('14:30')).toBeInTheDocument()
  })

  it('end_at 없는 기존 일정의 종료 날짜를 다음날로 바꾼 뒤에도 현재 일정 길이를 유지한다', () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '다음날 종료',
      description: null,
      start_at: new Date('2026-03-31T09:00').toISOString(),
      end_at: null,
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} />)

    const dateInputs = document.querySelectorAll('input[type="date"]')
    fireEvent.change(dateInputs[1] as HTMLInputElement, { target: { value: '2026-04-01' } })
    fireEvent.click(screen.getByText('10:00'))
    let hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    let minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '0' } })
    fireEvent.change(minutesInput, { target: { value: '30' } })
    expect(screen.getByText('00:30')).toBeInTheDocument()

    fireEvent.click(screen.getByText('09:00'))
    hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '10' } })
    fireEvent.change(minutesInput, { target: { value: '0' } })

    expect((dateInputs[1] as HTMLInputElement).value).toBe('2026-04-01')
    expect(screen.getByText('10:00')).toBeInTheDocument()
    expect(screen.getByText('01:30')).toBeInTheDocument()
  })

  it('시작 시간 변경으로 종료 시간이 자정을 넘으면 종료 날짜를 다음날로 이동한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    fireEvent.click(screen.getByText('09:00'))

    const hoursInput = screen.getByTestId('wheel-hours') as HTMLInputElement
    const minutesInput = screen.getByTestId('wheel-minutes') as HTMLInputElement
    fireEvent.change(hoursInput, { target: { value: '23' } })
    fireEvent.change(minutesInput, { target: { value: '30' } })

    const dateInputs = document.querySelectorAll('input[type="date"]')
    expect((dateInputs[0] as HTMLInputElement).value).toBe('2026-03-31')
    expect((dateInputs[1] as HTMLInputElement).value).toBe('2026-04-01')
    expect(screen.getByText('23:30')).toBeInTheDocument()
    expect(screen.getByText('00:30')).toBeInTheDocument()
  })

  it('X 버튼 클릭 시 애니메이션 후 onClose가 호출된다', () => {
    render(<EventFormModal {...defaultProps} />)
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    act(() => {
      jest.advanceTimersByTime(300)
    })
    expect(defaultProps.onClose).toHaveBeenCalled()
  })

  it('작성 중인 내용을 보호하고 확인창에서 Escape로 돌아간 후에만 명시적으로 버린다', () => {
    render(<EventFormModal {...defaultProps} />)
    const title = screen.getByPlaceholderText('제목')
    fireEvent.change(title, { target: { value: '병원 진료' } })
    fireEvent.keyDown(title, { key: 'Escape' })
    const prompt = screen.getByRole('alertdialog', { name: '작성을 취소할까요?' })
    expect(within(prompt).getByText('계속 작성')).toHaveFocus()
    fireEvent.keyDown(prompt, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(title).toHaveFocus()
    expect(title).toHaveValue('병원 진료')
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    fireEvent.click(screen.getByText('계속 작성'))
    expect(title).toHaveValue('병원 진료')
    expect(defaultProps.onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    fireEvent.click(screen.getByText('작성 취소'))
    act(() => { jest.advanceTimersByTime(300) })
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1)
    expect(defaultProps.onSave).not.toHaveBeenCalled()
  })

  it('수정한 값을 원래대로 되돌리면 경고 없이 닫는다', () => {
    render(<EventFormModal {...defaultProps} initial={appointment} initialReminderMinutes={[60, 10]} />)
    const title = screen.getByPlaceholderText('제목')
    fireEvent.change(title, { target: { value: '치과' } })
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    expect(screen.getByRole('alertdialog', { name: '수정 사항을 버릴까요?' })).toBeVisible()
    fireEvent.click(screen.getByText('계속 수정'))
    fireEvent.change(title, { target: { value: appointment.title } })
    fireEvent.click(screen.getByRole('button', { name: '1시간 전 삭제' }))
    fireEvent.click(screen.getByRole('button', { name: '1시간 전 추가' }))
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    act(() => { jest.advanceTimersByTime(300) })
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['종일', () => fireEvent.click(screen.getByRole('button', { name: '종일' }))],
    ['시작일', () => fireEvent.change(screen.getByLabelText(/^시작 날짜/), { target: { value: '2027-05-20' } })],
    ['알람', () => fireEvent.click(screen.getByRole('button', { name: '1주 전 추가' }))],
    ['메모', () => fireEvent.change(screen.getByPlaceholderText('메모 (선택)'), { target: { value: '진료 카드' } })],
    ['캘린더', () => fireEvent.click(screen.getByText('개인'))],
    ['라벨', () => { fireEvent.click(screen.getByText('라벨')); fireEvent.click(screen.getByTitle('연한 파랑')) }],
    ['반복', () => { fireEvent.click(screen.getByText('안 함')); fireEvent.click(screen.getByText('매주')) }],
  ] as const)('제목 없이 %s만 변경해도 닫기 전에 확인한다', (_, change) => {
    render(<EventFormModal {...defaultProps} calendars={multipleCalendars} initialDate={new Date(2027, 3, 1)} />)
    change()
    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    expect(screen.getByRole('alertdialog')).toBeVisible()
    expect(defaultProps.onClose).not.toHaveBeenCalled()
  })

  it('반복 설정의 Escape는 일정 폼을 닫지 않는다', () => {
    render(<EventFormModal {...defaultProps} />)
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '회의' } })
    fireEvent.click(screen.getByText('안 함'))
    fireEvent.keyDown(screen.getByRole('dialog', { name: '반복 선택' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '반복 선택' })).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByPlaceholderText('제목')).toHaveValue('회의')
  })

  it('저장에 실패한 내용도 닫기 전에 확인하고 재시도 성공 시 바로 닫는다', async () => {
    const onSave = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(<EventFormModal {...defaultProps} onSave={onSave} />)
      fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '진료' } })
      await act(async () => { fireEvent.click(screen.getByText('저장')) })
      expect(screen.getByRole('alert')).toHaveTextContent('저장에 실패')
      fireEvent.click(screen.getByRole('button', { name: '닫기' }))
      fireEvent.click(screen.getByText('계속 작성'))
      expect(screen.getByPlaceholderText('제목')).toHaveValue('진료')
      await act(async () => { fireEvent.click(screen.getByText('저장')) })
      expect(defaultProps.onClose).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alertdialog')).toBeNull()
    } finally {
      error.mockRestore()
    }
  })

  it('initial event가 있을 때 편집 타이틀이 표시된다', () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '기존 일정',
      description: null,
      start_at: '2026-03-31T09:00:00.000Z',
      end_at: '2026-03-31T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} />)
    expect(screen.getByDisplayValue('기존 일정')).toBeInTheDocument()
  })

  it('날짜 버튼에 요일이 표시된다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    // 2026-03-31은 화요일
    expect(screen.getAllByText(/2026년 3월 31일 \(화\)/).length).toBeGreaterThan(0)
  })

  it('날짜 input은 보이는 날짜 버튼 영역 안에서 직접 클릭을 받는다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    const dateInputs = document.querySelectorAll('input[type="date"]')

    expect(screen.getByTestId('start-date-button')).toContainElement(dateInputs[0] as HTMLElement)
    expect(screen.getByTestId('end-date-button')).toContainElement(dateInputs[1] as HTMLElement)
    expect(dateInputs[0]).toHaveClass('absolute')
    expect(dateInputs[0]).toHaveClass('inset-0')
    expect(dateInputs[0]).toHaveClass('cursor-pointer')
    expect(dateInputs[1]).toHaveClass('cursor-pointer')
  })

  it('종일 모드 날짜 버튼은 absolute input의 기준점이 되도록 relative class를 유지한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    expect(screen.getByTestId('start-date-button')).toHaveClass('relative')
    expect(screen.getByTestId('end-date-button')).toHaveClass('relative')
  })

  it('날짜 input은 키보드와 보조기기 접근성을 위해 focus 가능하게 유지한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    const dateInputs = document.querySelectorAll('input[type="date"]')

    expect(dateInputs[0]).not.toHaveClass('pointer-events-none')
    expect(dateInputs[1]).not.toHaveClass('pointer-events-none')
    expect(dateInputs[0]).not.toHaveAttribute('tabindex', '-1')
    expect(dateInputs[1]).not.toHaveAttribute('tabindex', '-1')
    expect(dateInputs[0]).toHaveAccessibleName(/시작 날짜/)
    expect(dateInputs[1]).toHaveAccessibleName(/종료 날짜/)
  })

  describe('데스크톱 날짜 선택기', () => {
    const original = window.matchMedia

    beforeEach(() => {
      window.matchMedia = jest.fn().mockReturnValue({
        matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
      })
    })

    afterEach(() => {
      window.matchMedia = original
    })

    it('이전 달을 선택하면 시작과 종료에 반영하고 초점을 복원한다', () => {
      render(<EventFormModal {...defaultProps} initial={appointment} />)
      const start = screen.getByTestId('start-date-button')
      fireEvent.click(start)
      const panel = within(screen.getByRole('dialog', { name: '시작 날짜' }))
      expect(panel.getByText('18')).toHaveFocus()
      fireEvent.click(panel.getByLabelText('이전 달'))
      fireEvent.click(panel.getByText('21'))
      expect(start).toHaveFocus()
      expect(start).toHaveTextContent('2026년 12월 21일')
      expect(screen.getByTestId('end-date-button')).toHaveTextContent('2026년 12월 21일')
      expect(screen.queryByRole('dialog', { name: '시작 날짜' })).toBeNull()
    })

    it('방향키로 이동하고 Escape 또는 외부 클릭으로 선택 없이 닫는다', () => {
      render(<EventFormModal {...defaultProps} initial={appointment} />)
      const end = screen.getByTestId('end-date-button')
      fireEvent.click(end)
      const panel = screen.getByRole('dialog', { name: '종료 날짜' })
      fireEvent.keyDown(panel, { key: 'ArrowRight' })
      expect(within(panel).getByText('19')).toHaveFocus()
      fireEvent.keyDown(panel, { key: 'Escape' })
      expect(end).toHaveFocus()
      expect(end).toHaveTextContent('2027년 1월 18일')
      fireEvent.click(end)
      fireEvent.pointerDown(document.body)
      expect(end).toHaveAttribute('aria-expanded', 'false')
    })
  })

  it('모바일 날짜 버튼 클릭 시 기본 날짜 picker를 연다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    const dateInputs = document.querySelectorAll('input[type="date"]')
    const startShowPicker = jest.fn()
    const endShowPicker = jest.fn()
    Object.defineProperty(dateInputs[0], 'showPicker', { value: startShowPicker, configurable: true })
    Object.defineProperty(dateInputs[1], 'showPicker', { value: endShowPicker, configurable: true })

    fireEvent.click(screen.getByTestId('start-date-button'))
    fireEvent.click(screen.getByTestId('end-date-button'))

    expect(startShowPicker).toHaveBeenCalledTimes(1)
    expect(endShowPicker).toHaveBeenCalledTimes(1)
  })

  it('모바일 기본 제목 크기를 컴팩트하게 유지한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    expect(screen.getByPlaceholderText('제목')).toHaveClass('text-[1.625rem]')
    expect(screen.getByPlaceholderText('제목')).toHaveClass('sm:text-[2rem]')
  })

  it('메모 입력창은 iOS 확대를 막기 위해 모바일에서도 text-base를 유지한다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    expect(screen.getByPlaceholderText('메모 (선택)')).toHaveClass('text-base')
    expect(screen.getByPlaceholderText('메모 (선택)')).not.toHaveClass('text-sm')
  })

  it('메모 입력창은 내용이 길어지면 높이를 자동으로 늘린다', () => {
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        return 160
      },
    })

    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)

    const textarea = screen.getByPlaceholderText('메모 (선택)') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '첫 줄\n둘째 줄\n셋째 줄\n넷째 줄' } })

    expect(textarea.style.height).toBe('160px')
    expect(textarea.style.overflowY).toBe('hidden')

    delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight
  })

  it('showPicker()가 없는 브라우저에서는 native 날짜 input 기본 동작을 막지 않는다', () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-03-31')} />)
    const dateInputs = document.querySelectorAll('input[type="date"]')
    // showPicker 메서드가 없는 환경 시뮬레이션
    Object.defineProperty(dateInputs[0], 'showPicker', { value: undefined, configurable: true })
    Object.defineProperty(dateInputs[1], 'showPicker', { value: undefined, configurable: true })

    const startClick = createEvent.click(screen.getByTestId('start-date-button'))
    const endClick = createEvent.click(screen.getByTestId('end-date-button'))
    const startPreventDefault = jest.spyOn(startClick, 'preventDefault')
    const endPreventDefault = jest.spyOn(endClick, 'preventDefault')

    fireEvent(screen.getByTestId('start-date-button'), startClick)
    fireEvent(screen.getByTestId('end-date-button'), endClick)

    expect(startPreventDefault).not.toHaveBeenCalled()
    expect(endPreventDefault).not.toHaveBeenCalled()
  })

  it('시간 버튼 클릭 시 wheel picker가 나타난다', () => {
    render(<EventFormModal {...defaultProps} />)
    // 종일 해제
    fireEvent.click(screen.getByRole('button', { name: '종일' }))

    expect(screen.queryByTestId('time-wheel-picker')).not.toBeInTheDocument()

    // 시작 시간 버튼 클릭
    fireEvent.click(screen.getByText('09:00'))
    expect(screen.getByTestId('time-wheel-picker')).toBeInTheDocument()

    // 다시 클릭하면 닫힘
    fireEvent.click(screen.getByText('09:00'))
    expect(screen.queryByTestId('time-wheel-picker')).not.toBeInTheDocument()
  })

  it('반복 일정 following 편집에서는 시작 날짜만 anchor 이후로 수정할 수 있다', async () => {
    const initial = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '반복 일정',
      description: null,
      start_at: '2026-03-31T09:00:00.000Z',
      end_at: '2026-03-31T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: 'series-1',
      series_occurrence_date: '2026-03-31',
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal
      {...defaultProps}
      initial={initial}
      recurrenceScope="following"
      initialReminderMinutes={[-1]}
      initialRecurrence={{ freq: 'daily', interval: 1 }}
    />)

    const dateInputs = document.querySelectorAll('input[type="date"]')
    expect((dateInputs[0] as HTMLInputElement).disabled).toBe(false)
    expect((dateInputs[0] as HTMLInputElement).min).toBe('2026-03-31')
    expect((dateInputs[1] as HTMLInputElement).disabled).toBe(true)

    fireEvent.change(dateInputs[0] as HTMLInputElement, { target: { value: '2026-04-01' } })
    expect((dateInputs[1] as HTMLInputElement).value).toBe('2026-04-01')
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '반복 일정 수정' } })

    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        localStartDate: '2026-04-01',
        localEndDate: '2026-04-01',
        remindersChanged: false,
      })
    )
  })

  it('반복 일정 following 편집에서 anchor 이전 시작 날짜 저장을 막는다', async () => {
    const initial = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '반복 일정',
      description: null,
      start_at: '2026-03-31T09:00:00.000Z',
      end_at: '2026-03-31T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: 'series-1',
      series_occurrence_date: '2026-03-31',
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} recurrenceScope="following" />)

    const dateInputs = document.querySelectorAll('input[type="date"]')
    fireEvent.change(dateInputs[0] as HTMLInputElement, { target: { value: '2026-03-30' } })
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '반복 일정 수정' } })

    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).not.toHaveBeenCalled()
    expect(screen.getByText('이후 일정은 선택한 일정 날짜 이후로만 이동할 수 있어요.')).toBeInTheDocument()
  })

  it('반복 일정 전체 편집에서는 날짜 input이 비활성화된다', () => {
    const initial = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '반복 일정',
      description: null,
      start_at: '2026-03-31T09:00:00.000Z',
      end_at: '2026-03-31T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: 'series-1',
      series_occurrence_date: '2026-03-31',
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} recurrenceScope="all" />)

    const dateInputs = document.querySelectorAll('input[type="date"]')
    expect((dateInputs[0] as HTMLInputElement).disabled).toBe(true)
    expect((dateInputs[1] as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('전체 반복 일정에서는 제목, 시간, 알림 등 공통 정보만 변경할 수 있어요.')).toBeInTheDocument()
    expect(screen.queryByText('일정부터 변경', { exact: false })).not.toBeInTheDocument()
  })

  it('사용자화 반복 간격을 수정해 저장할 수 있다', async () => {
    render(<EventFormModal {...defaultProps} initialDate={new Date('2026-04-17T00:00:00')} />)

    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '반복 회의' } })
    fireEvent.click(screen.getByText('안 함'))
    fireEvent.click(screen.getByText('사용자화'))

    const intervalInput = screen.getByLabelText('반복 간격') as HTMLInputElement
    fireEvent.change(intervalInput, { target: { value: '2' } })

    expect(intervalInput.value).toBe('2')
    expect(screen.getByText('반복 간격')).toBeInTheDocument()
    expect(screen.getByText('2주마다 금요일')).toBeInTheDocument()
    expect(screen.getByText('종료일을 설정하지 않으면 시작일 기준 1년 동안 반복 일정을 생성해요.')).toBeInTheDocument()

    fireEvent.click(screen.getByText('완료'))
    expect(screen.getByText('2주마다 금요일')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '반복 회의',
        recurrence: expect.objectContaining({
          freq: 'weekly',
          interval: 2,
          daysOfWeek: [5],
        }),
      })
    )
  })

  it('일반 일정 편집에서 반복 규칙을 선택하면 확인 후 전환 저장한다', async () => {
    jest.setSystemTime(new Date('2026-08-20T00:00:00Z'))
    const onSave = jest.fn().mockResolvedValue(undefined)
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-regular-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '일반 일정',
      description: '메모',
      start_at: '2026-09-02T01:00:00.000Z',
      end_at: '2026-09-02T02:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} onSave={onSave} />)

    fireEvent.click(screen.getByText('안 함'))
    fireEvent.click(screen.getByText('매주'))
    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByTestId('recurrence-conversion-confirm')).toBeInTheDocument()
    expect(screen.getByText('반복 해제는 아직 지원하지 않아요.', { exact: false })).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByText('반복으로 전환'))
    })

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '일반 일정',
        localStartDate: '2026-09-02',
        localEndDate: '2026-09-02',
        recurrence: { freq: 'weekly', interval: 1 },
      })
    )
  })

  it('일반 일정의 반복 전환 확인을 취소하면 저장하지 않는다', async () => {
    jest.setSystemTime(new Date('2026-08-20T00:00:00Z'))
    const onSave = jest.fn().mockResolvedValue(undefined)
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-regular-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '일반 일정',
      description: null,
      start_at: '2026-09-02T01:00:00.000Z',
      end_at: '2026-09-02T02:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} onSave={onSave} />)
    fireEvent.click(screen.getByText('안 함'))
    fireEvent.click(screen.getByText('매일'))
    fireEvent.click(screen.getByText('저장'))
    fireEvent.click(screen.getByText('취소'))

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.queryByTestId('recurrence-conversion-confirm')).not.toBeInTheDocument()
  })

  it('과거 일반 일정은 반복 일정으로 전환할 수 없다', () => {
    jest.setSystemTime(new Date('2026-08-20T00:00:00Z'))
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-past',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '과거 일정',
      description: null,
      start_at: '2026-08-18T01:00:00.000Z',
      end_at: '2026-08-18T02:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} />)
    fireEvent.click(screen.getByText('안 함'))
    fireEvent.click(screen.getByText('매일'))

    expect(screen.getByText('과거 일정은 반복 일정으로 전환할 수 없어요.')).toBeInTheDocument()
    expect(screen.getByText('저장')).toBeDisabled()
  })

  it('여러 날에 걸친 일반 일정은 반복 일정으로 전환할 수 없다', () => {
    jest.setSystemTime(new Date('2026-08-20T00:00:00Z'))
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-multi-day',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '여러 날 일정',
      description: null,
      start_at: '2026-09-02T01:00:00.000Z',
      end_at: '2026-09-03T02:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }

    render(<EventFormModal {...defaultProps} initial={initial} />)
    fireEvent.click(screen.getByText('안 함'))
    fireEvent.click(screen.getByText('매일'))

    expect(screen.getByText('여러 날에 걸친 일정은 아직 반복 일정으로 전환할 수 없어요.')).toBeInTheDocument()
    expect(screen.getByText('저장')).toBeDisabled()
  })

  it.each([
    ['2026-12-17T14:59:59Z', false],
    ['2026-12-17T15:00:00Z', true],
  ])('도쿄의 날짜가 넘어갈 때 경고를 표시하고 날짜를 바꿔도 기준일은 유지한다 (%s)', (now, past) => {
    jest.setSystemTime(new Date(now))
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-cutoff',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '가족 회의',
      description: null,
      start_at: '2026-12-17T01:00:00Z',
      end_at: '2026-12-17T02:00:00Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: 'series-1',
      series_occurrence_date: '2026-12-17',
      created_at: '',
      updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} recurrenceScope="following" />)

    const dialog = screen.getByRole('dialog', { name: '일정 수정' })
    const warning = '이미 지난 일정도 바뀔 수 있어요.'
    const expected = '12월 17일 일정부터 변경' + (past ? ' ' + warning : '')
    expect(dialog).toHaveAccessibleDescription(expected)

    const start = screen.getByLabelText(/^시작 날짜/)
    fireEvent.change(start, { target: { value: '2026-12-21' } })
    expect(screen.getByLabelText(/^시작 날짜/)).toHaveValue('2026-12-21')
    expect(dialog).toHaveAccessibleDescription(expected)
  })

  it('following 반복 일정은 기존 반복 규칙을 표시하고 변경된 규칙을 저장한다', async () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '반복 일정',
      description: null,
      start_at: '2026-03-31T09:00:00.000Z',
      end_at: '2026-03-31T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: 'series-1',
      series_occurrence_date: '2026-03-31',
      created_at: '',
      updated_at: '',
    }

    render(
      <EventFormModal
        {...defaultProps}
        initial={initial}
        recurrenceScope="following"
        initialRecurrence={{ freq: 'weekly', interval: 1, daysOfWeek: [2] }}
      />
    )

    expect(screen.getByText('매주 화요일')).toBeInTheDocument()

    fireEvent.click(screen.getByText('매주 화요일'))
    expect(screen.queryByText('안 함')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('사용자화'))

    const intervalInput = screen.getByLabelText('반복 간격') as HTMLInputElement
    fireEvent.change(intervalInput, { target: { value: '2' } })
    fireEvent.click(screen.getByText('완료'))

    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '반복 일정 수정' } })
    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        recurrence: expect.objectContaining({
          freq: 'weekly',
          interval: 2,
          daysOfWeek: [2],
        }),
      })
    )
  })
})

// ── 일정 제목 추천 ───────────────────────────────────────────

describe('일정 제목 추천', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockGetEventSuggestions.mockResolvedValue([])
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('추천 선택 시 날짜를 유지하고 이전 일정 설정을 적용한다', async () => {
    const sourceStart = new Date(2026, 0, 1, 15, 30)
    const sourceEnd = new Date(sourceStart.getTime() + 90 * 60 * 1000)
    mockGetEventSuggestions.mockResolvedValueOnce([{
      id: 'evt-suggestion',
      title: '태하병원',
      calendar_id: 'cal-2',
      start_at: sourceStart.toISOString(),
      end_at: sourceEnd.toISOString(),
      is_all_day: false,
      label_color: '#3b82f6',
      event_reminders: [
        { remind_minutes_before: 10 },
        { remind_minutes_before: 30 },
      ],
    }])

    render(
      <EventFormModal
        {...defaultProps}
        calendars={multipleCalendars}
        initialDate={new Date(2026, 8, 7)}
        familyId="fam-1"
        userId="user-1"
      />
    )

    const titleInput = screen.getByPlaceholderText('제목')
    act(() => { titleInput.focus() })
    fireEvent.change(titleInput, { target: { value: '태' } })
    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })

    expect(mockGetEventSuggestions).toHaveBeenCalledWith('fam-1', 'user-1', '태')
    const option = screen.getByRole('option', { name: /태하병원/ })
    // WebKit blurs the title before click when the primary press is not canceled.
    if (fireEvent.mouseDown(option, { button: 0 })) {
      act(() => { titleInput.blur() })
    }
    expect(titleInput).toHaveValue('태')
    fireEvent.click(option)
    expect(titleInput).toHaveValue('태하병원')
    expect(titleInput).not.toHaveFocus()
    expect(screen.queryByRole('option', { name: /태하병원/ })).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('저장')) })

    const saved = defaultProps.onSave.mock.calls[0][0]
    expect(saved).toEqual(expect.objectContaining({
      calendarId: 'cal-2',
      title: '태하병원',
      localStartDate: '2026-09-07',
      isAllDay: false,
      reminderMinutes: [10, 30],
      recurrence: null,
      labelColor: '#3b82f6',
    }))
    expect(new Date(saved.startAt).getHours()).toBe(15)
    expect(new Date(saved.startAt).getMinutes()).toBe(30)
    expect(new Date(saved.endAt!).getTime() - new Date(saved.startAt).getTime()).toBe(90 * 60 * 1000)
  })

  it('일본어 입력 조합이 끝난 뒤에만 접두어를 검색한다', async () => {
    render(
      <EventFormModal
        {...defaultProps}
        familyId="fam-1"
        userId="user-1"
      />
    )

    const titleInput = screen.getByPlaceholderText('제목')
    fireEvent.compositionStart(titleInput)
    fireEvent.change(titleInput, { target: { value: 'レ' } })
    await act(async () => { jest.advanceTimersByTime(300) })
    expect(mockGetEventSuggestions).not.toHaveBeenCalled()

    fireEvent.compositionEnd(titleInput, { data: 'レ' })
    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })
    expect(mockGetEventSuggestions).toHaveBeenCalledWith('fam-1', 'user-1', 'レ')
  })

  it('기존 일정 편집에서는 제목 추천을 조회하지 않는다', async () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1', family_id: 'fam-1', calendar_id: 'cal-1', created_by: 'user-1',
      title: '기존 일정', description: null, start_at: '2026-09-07T09:00:00Z',
      end_at: '2026-09-07T10:00:00Z', is_all_day: false, label_color: null,
      series_id: null, series_occurrence_date: null, is_cancelled: false,
      created_at: '', updated_at: '',
    }
    render(
      <EventFormModal
        {...defaultProps}
        initial={initial}
        familyId="fam-1"
        userId="user-1"
      />
    )

    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '태' } })
    await act(async () => { jest.advanceTimersByTime(300) })
    expect(mockGetEventSuggestions).not.toHaveBeenCalled()
  })
})

// ── 라벨 색상 ────────────────────────────────────────────────

describe('라벨 색상', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('기본값이 없으면 "캘린더 색상 사용"으로 표시된다', () => {
    render(<EventFormModal {...defaultProps} />)
    expect(screen.getByText('캘린더 색상 사용')).toBeInTheDocument()
  })

  it('defaultLabelColor가 있으면 색상 이름이 표시된다', () => {
    render(<EventFormModal {...defaultProps} defaultLabelColor="#10b981" />)
    expect(screen.getByText('비취색')).toBeInTheDocument()
  })

  it('캘린더별 기본 색상이 계정 기본 색상보다 우선한다', () => {
    render(
      <EventFormModal
        {...defaultProps}
        defaultLabelColor="#f97316"
        defaultLabelColorsByCalendar={{ 'cal-1': '#10b981' }}
      />
    )
    expect(screen.getByText('비취색')).toBeInTheDocument()
  })

  it('색상을 직접 고르기 전에는 캘린더 변경에 맞춰 기본 색상이 바뀐다', () => {
    render(
      <EventFormModal
        {...defaultProps}
        calendars={multipleCalendars}
        defaultLabelColor="#f97316"
        defaultLabelColorsByCalendar={{
          'cal-1': '#10b981',
          'cal-2': '#3b82f6',
        }}
      />
    )

    fireEvent.click(screen.getByText('개인'))
    expect(screen.getByText('연한 파랑')).toBeInTheDocument()
  })

  it('사용자가 직접 고른 색상은 캘린더를 변경해도 유지한다', () => {
    render(
      <EventFormModal
        {...defaultProps}
        calendars={multipleCalendars}
        defaultLabelColorsByCalendar={{
          'cal-1': '#10b981',
          'cal-2': '#f97316',
        }}
      />
    )

    fireEvent.click(screen.getByText('라벨'))
    fireEvent.click(screen.getByTitle('연한 파랑'))
    fireEvent.click(screen.getByText('개인'))
    expect(screen.getByText('연한 파랑')).toBeInTheDocument()
  })

  it('캘린더별 null 설정은 계정 기본 색상보다 우선한다', () => {
    render(
      <EventFormModal
        {...defaultProps}
        defaultLabelColor="#f97316"
        defaultLabelColorsByCalendar={{ 'cal-1': null }}
      />
    )
    expect(screen.getByText('캘린더 색상 사용')).toBeInTheDocument()
  })

  it('백그라운드에서 캘린더별 색상을 불러오면 미조작 신규 폼에 반영한다', () => {
    const { rerender } = render(
      <EventFormModal {...defaultProps} defaultLabelColor="#f97316" />
    )
    expect(screen.getByText('살구색')).toBeInTheDocument()

    rerender(
      <EventFormModal
        {...defaultProps}
        defaultLabelColor="#f97316"
        defaultLabelColorsByCalendar={{ 'cal-1': '#10b981' }}
      />
    )
    expect(screen.getByText('비취색')).toBeInTheDocument()
  })

  it('기존 이벤트의 label_color가 defaultLabelColor보다 우선한다', () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1', family_id: 'fam-1', calendar_id: 'cal-1', created_by: 'user-1',
      title: '테스트', description: null, start_at: '2026-04-18T09:00:00Z',
      end_at: null, is_all_day: false, label_color: '#3b82f6',
      series_id: null, series_occurrence_date: null, is_cancelled: false,
      created_at: '', updated_at: '',
    }
    render(
      <EventFormModal
        {...defaultProps}
        initial={initial}
        defaultLabelColor="#10b981"
        defaultLabelColorsByCalendar={{ 'cal-1': '#f97316' }}
      />
    )
    expect(screen.getByText('연한 파랑')).toBeInTheDocument()
  })

  it('기존 이벤트의 label_color가 null이면 defaultLabelColor를 무시하고 null을 유지한다', async () => {
    const initial: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-1', family_id: 'fam-1', calendar_id: 'cal-1', created_by: 'user-1',
      title: '테스트', description: null, start_at: '2026-04-18T00:00:00Z',
      end_at: null, is_all_day: true, label_color: null,
      series_id: null, series_occurrence_date: null, is_cancelled: false,
      created_at: '', updated_at: '',
    }
    render(<EventFormModal {...defaultProps} initial={initial} defaultLabelColor="#f97316" />)
    expect(screen.getByText('캘린더 색상 사용')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ labelColor: null })
    )
  })

  it('파스텔에 기존 12색을 표시하고 선택 후 이전 ID를 저장한다', async () => {
    render(<EventFormModal {...defaultProps} defaultLabelColor="#f97316" />)
    const toggle = screen.getByRole('button', { name: /^라벨/ })
    fireEvent.click(toggle)
    const palette = screen.getByRole('group', { name: '파스텔' })
    expect(within(palette).getAllByRole('button')).toHaveLength(12)
    expect(within(palette).getByRole('button', { name: '살구색' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(palette).getByRole('button', { name: '연두색' }))
    expect(toggle).toHaveTextContent('연두색')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '새 라벨 테스트' } })
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ labelColor: '#22c55e' })
    )
  })

  it('선명한 6색을 따로 표시하고 캘린더 기본값 및 새 라벨을 보존한다', async () => {
    render(
      <EventFormModal
        {...defaultProps}
        defaultLabelColor="#f97316"
        defaultLabelColorsByCalendar={{ 'cal-1': '#a4c7ff' }}
      />
    )
    const toggle = screen.getByRole('button', { name: /^라벨/ })
    expect(toggle).toHaveTextContent('코발트')
    fireEvent.click(toggle)
    const vivid = screen.getByRole('group', { name: '비비드' })
    expect(within(vivid).getAllByRole('button')).toHaveLength(6)
    expect(within(vivid).getByRole('button', { name: '코발트' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(vivid).getByRole('button', { name: '핫핑크' }))
    expect(toggle).toHaveTextContent('핫핑크')
    expect(toggle).toHaveFocus()
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '새 라벨' } })
    await act(async () => { fireEvent.click(screen.getByText('저장')) })
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ labelColor: '#ffaccf' }))
  })

  it('같은 원형 선택과 요약 표시가 일정 종류에 맞는 색을 사용한다', () => {
    render(<EventFormModal {...defaultProps} defaultLabelColorsByCalendar={{ 'cal-1': '#ffaccf' }} />)
    const toggle = screen.getByRole('button', { name: /^라벨/ })
    const circleStyles = () => (within(screen.getByRole('group', { name: '비비드' }))
      .getByRole('button', { name: '핫핑크' }).querySelector('span[aria-hidden="true"]') as HTMLElement).style
    const summaryStyles = () => (toggle.querySelector('.event-label-tone') as HTMLElement).style

    fireEvent.click(toggle)
    expect(circleStyles().getPropertyValue('--event-label-light-fill')).toBe('#f64a96')
    expect(circleStyles().getPropertyValue('--event-label-light-ink')).toBe('#4d0027')
    expect(summaryStyles().getPropertyValue('--event-label-light-fill')).toBe('#f64a96')
    fireEvent.click(screen.getByRole('button', { name: '종일' }))
    expect(circleStyles().getPropertyValue('--event-label-light-fill')).toBe('#f7559c')
    expect(circleStyles().getPropertyValue('--event-label-dark-ink')).toBe('#ffd4e6')
    expect(summaryStyles().getPropertyValue('--event-label-light-fill')).toBe('#f7559c')
  })

  it('저장 시 onSave에 labelColor가 포함된다', async () => {
    render(<EventFormModal {...defaultProps} defaultLabelColor="#f97316" />)
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '테스트 일정' } })
    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ labelColor: '#f97316' })
    )
  })

  it('null 선택 시 onSave에 labelColor: null이 포함된다', async () => {
    render(<EventFormModal {...defaultProps} defaultLabelColor="#f97316" />)
    // 팔레트 열기
    fireEvent.click(screen.getByText('라벨'))
    // null 선택 (캘린더 색상 사용)
    fireEvent.click(screen.getByTitle('캘린더 색상 사용'))
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '테스트' } })
    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({ labelColor: null })
    )
  })

  it('duplicateSource가 있으면 필드를 미리 채우고 새 일정 추가 모드로 저장한다', async () => {
    const source: import('@/lib/calendar').CalendarEvent = {
      id: 'evt-source-1',
      family_id: 'fam-1',
      calendar_id: 'cal-2',
      created_by: 'user-1',
      title: '원본 일정',
      description: '복제될 메모',
      start_at: new Date('2026-05-10T14:00').toISOString(),
      end_at: new Date('2026-05-10T15:30').toISOString(),
      is_all_day: false,
      is_cancelled: false,
      label_color: '#10b981',
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }

    render(
      <EventFormModal
        {...defaultProps}
        calendars={multipleCalendars}
        duplicateSource={source}
        initialReminderMinutes={[30]}
      />
    )

    expect(screen.getByRole('dialog', { name: '일정 추가' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('제목')).toHaveValue('원본 일정')
    expect(screen.getByPlaceholderText('메모 (선택)')).toHaveValue('복제될 메모')
    expect(screen.getByText('14:00')).toBeInTheDocument()
    expect(screen.getByText('15:30')).toBeInTheDocument()
    expect(screen.getByText('안 함')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByText('저장'))
    })

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        calendarId: 'cal-2',
        title: '원본 일정',
        description: '복제될 메모',
        isAllDay: false,
        labelColor: '#10b981',
        reminderMinutes: [30],
      })
    )
    expect(defaultProps.onSave.mock.calls[0][0]).not.toHaveProperty('remindersChanged')
  })
})


describe('inline alarm permission offer', () => {
  const enable = jest.fn().mockResolvedValue(undefined)
  const props = { ...defaultProps, userId: 'actor-a', familyId: 'family-a',
    initialDate: new Date('2026-04-22T10:00:00+09:00'), onEnableEventAlarmPush: enable }
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers().setSystemTime(new Date('2026-04-20T00:00:00+09:00'))
    offerAvailable.mockReturnValue(true)
  })
  afterEach(() => jest.useRealTimers())

  it('shows only after an explicit eligible add and enables only on the approved button', () => {
    render(<EventFormModal {...props} />)
    expect(screen.queryByRole('group', { name: '알림을 받아볼까요?' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1일 전 추가' }))
    expect(screen.getByRole('group', { name: '알림을 받아볼까요?' })).toBeInTheDocument()
    expect(enable).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '알림 허용' }))
    expect(enable).toHaveBeenCalledWith('actor-a', 'family-a')
    expect(defaultProps.onSave).not.toHaveBeenCalled()
  })

  it('Later does not remove the alarm or couple permission to Save', async () => {
    render(<EventFormModal {...props} />)
    fireEvent.change(screen.getByPlaceholderText('제목'), { target: { value: '주말 산책' } })
    fireEvent.click(screen.getByRole('button', { name: '1일 전 추가' }))
    fireEvent.click(screen.getByRole('button', { name: '나중에' }))
    expect(dismissOffer).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('group', { name: '알림을 받아볼까요?' })).not.toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '저장' })))
    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ reminderMinutes: [1440] }))
    expect(enable).not.toHaveBeenCalled()
  })

  it('removing a new alarm removes its offer', () => {
    render(<EventFormModal {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '1일 전 추가' }))
    expect(screen.getByRole('button', { name: '알림 허용' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1일 전 삭제' }))
    expect(screen.queryByRole('button', { name: '알림 허용' })).not.toBeInTheDocument()
  })

  it('keeps loaded and already elapsed alarms quiet', () => {
    render(<EventFormModal {...props} initialDate={new Date('2026-04-21T10:00:00+09:00')} initialReminderMinutes={[1440]} />)
    expect(screen.queryByRole('button', { name: '알림 허용' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '2일 전 추가' }))
    expect(screen.queryByRole('button', { name: '알림 허용' })).not.toBeInTheDocument()
  })
})
