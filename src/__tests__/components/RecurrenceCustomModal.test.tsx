import { render, screen, fireEvent, createEvent } from '@testing-library/react'
import { RecurrenceCustomModal } from '@/components/calendar/RecurrenceCustomModal'

const defaultProps = {
  initial: { freq: 'weekly' as const, interval: 1, daysOfWeek: [6], endDate: '2026-08-22' },
  startDate: '2026-05-22',
  onSave: jest.fn(),
  onBack: jest.fn(),
}

describe('RecurrenceCustomModal', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('상태 표시줄 아래에 헤더를 두고 완료로 매년 반복 설정을 적용한다', () => {
    const rule = { freq: 'yearly' as const, interval: 1, endDate: '2036-04-05' }
    const { container } = render(<RecurrenceCustomModal {...defaultProps} initial={rule} />)
    expect(container.firstElementChild).toHaveStyle({
      paddingTop: 'var(--ios-overlay-top)',
    })
    fireEvent.click(screen.getByRole('button', { name: '완료' }))
    expect(defaultProps.onSave).toHaveBeenCalledWith(rule)
  })

  describe('데스크톱 반복 종료일', () => {
    const original = window.matchMedia

    beforeEach(() => {
      window.matchMedia = jest.fn().mockReturnValue({
        matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
      })
      jest.useFakeTimers().setSystemTime(new Date(2025, 0, 1))
    })

    afterEach(() => {
      window.matchMedia = original
      jest.useRealTimers()
    })

    it('공통 달력에서 날짜를 고르고 완료하면 반복 설정을 저장한다', () => {
      render(<RecurrenceCustomModal {...defaultProps} />)
      const trigger = screen.getByTestId('recurrence-end-date-button')
      fireEvent.click(trigger)
      expect(screen.getByRole('dialog', { name: '반복 종료일' })).toBeVisible()
      expect(screen.getByText('오늘')).toBeDisabled()
      fireEvent.click(screen.getByLabelText('다음 달'))
      fireEvent.click(screen.getByLabelText(/2026년 9월 5일/))
      expect(trigger).toHaveFocus()
      expect(trigger).toHaveTextContent('2026-09-05')
      fireEvent.click(screen.getByText('완료'))
      expect(defaultProps.onSave).toHaveBeenCalledWith({ ...defaultProps.initial, endDate: '2026-09-05' })
    })

    it('윤일에 시작하면 2년 후 2월 말일까지 선택할 수 있다', () => {
      render(<RecurrenceCustomModal {...defaultProps} startDate="2028-02-29"
        initial={{ ...defaultProps.initial, endDate: '2030-02-27' }} />)
      fireEvent.click(screen.getByTestId('recurrence-end-date-button'))
      expect(screen.getByLabelText('다음 달')).toBeDisabled()
      expect(screen.getByLabelText(/2030년 3월 1일/)).toBeDisabled()
      fireEvent.click(screen.getByLabelText(/2030년 2월 28일/))
      fireEvent.click(screen.getByText('완료'))
      expect(defaultProps.onSave).toHaveBeenCalledWith({ ...defaultProps.initial, endDate: '2030-02-28' })
    })

    it.each([
      ['2026-05-22', '이전 달', 'ArrowLeft', '2026년 5월 21일'],
      ['2028-05-22', '다음 달', 'ArrowRight', '2028년 5월 23일'],
    ])('%s 경계에서 월 이동, 방향키, 날짜 선택을 제한한다', (endDate, nav, key, outside) => {
      render(<RecurrenceCustomModal {...defaultProps} initial={{ ...defaultProps.initial, endDate }} />)
      fireEvent.click(screen.getByTestId('recurrence-end-date-button'))
      expect(screen.getByLabelText(nav)).toBeDisabled()
      expect(screen.getByLabelText(new RegExp(outside))).toBeDisabled()
      const day = screen.getByText('22')
      expect(day).toHaveFocus()
      fireEvent.keyDown(day, { key })
      expect(day).toHaveFocus()
    })
  })

  it('모바일에서 윤일 기준 2년 상한을 넘는 입력은 적용하지 않는다', () => {
    render(<RecurrenceCustomModal {...defaultProps} startDate="2028-02-29"
      initial={{ ...defaultProps.initial, endDate: '2030-02-27' }} />)
    const input = screen.getByLabelText('반복 종료일')
    expect(input).toHaveAttribute('max', '2030-02-28')
    fireEvent.change(input, { target: { value: '2030-02-28' } })
    fireEvent.change(input, { target: { value: '2030-03-01' } })
    expect(input).toHaveValue('2030-02-28')
  })

  it('모바일 종료일 행 클릭 시 기본 날짜 picker를 연다', () => {
    render(<RecurrenceCustomModal {...defaultProps} />)

    const endDateInput = screen.getByLabelText('반복 종료일') as HTMLInputElement
    const showPicker = jest.fn()
    Object.defineProperty(endDateInput, 'showPicker', { value: showPicker, configurable: true })

    fireEvent.click(screen.getByTestId('recurrence-end-date-button'))

    expect(showPicker).toHaveBeenCalledTimes(1)
  })

  it('showPicker()가 없는 브라우저에서는 native 날짜 input 기본 동작을 막지 않는다', () => {
    render(<RecurrenceCustomModal {...defaultProps} />)

    const endDateInput = screen.getByLabelText('반복 종료일') as HTMLInputElement
    Object.defineProperty(endDateInput, 'showPicker', { value: undefined, configurable: true })

    const click = createEvent.click(screen.getByTestId('recurrence-end-date-button'))
    const preventDefault = jest.spyOn(click, 'preventDefault')
    fireEvent(screen.getByTestId('recurrence-end-date-button'), click)

    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('반복 종료일은 시작일 이후의 가까운 날짜를 선택할 수 있다', () => {
    render(
      <RecurrenceCustomModal
        {...defaultProps}
        startDate="2026-05-23"
        initial={{ freq: 'weekly', interval: 1, daysOfWeek: [6], endDate: '2026-05-30' }}
      />
    )

    const endDateInput = screen.getByLabelText('반복 종료일') as HTMLInputElement
    expect(endDateInput.max).toBe('2028-05-23')
    expect(endDateInput.min).toBe('2026-05-23')
    expect(endDateInput.value).toBe('2026-05-30')
  })
})
