import { render, screen, fireEvent, createEvent } from '@testing-library/react'
import { RecurrenceCustomModal } from '@/components/calendar/RecurrenceCustomModal'
import { RecurrencePickerSheet } from '@/components/calendar/RecurrencePickerSheet'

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
    it('연도 목록에서 최대 연도까지 점프할 수 있다', () => {
      render(<RecurrenceCustomModal {...defaultProps}
        initial={{ freq: 'yearly', interval: 1, endDate: '2027-05-22' }} />)
      fireEvent.click(screen.getByTestId('recurrence-end-date-button'))
      fireEvent.click(screen.getByLabelText('연도 선택'))
      expect(screen.getByRole('listbox', { name: '연도' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('option', { name: '2046년' }))
      expect(screen.getByText('2046년')).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText(/2046년 5월 22일/))
      fireEvent.click(screen.getByText('완료'))
      expect(defaultProps.onSave).toHaveBeenCalledWith(
        { freq: 'yearly', interval: 1, endDate: '2046-05-22' }
      )
    })

    it('월 목록에서 점프하고 범위 밖 달은 비활성화된다', () => {
      render(<RecurrenceCustomModal {...defaultProps} />)
      fireEvent.click(screen.getByTestId('recurrence-end-date-button'))
      fireEvent.click(screen.getByLabelText('월 선택'))
      expect(screen.getByRole('option', { name: '4월' })).toBeDisabled()
      fireEvent.click(screen.getByRole('option', { name: '9월' }))
      expect(screen.getByText('9월')).toBeInTheDocument()
    })

    it('윤일에서 평년으로 점프하면 커서가 2월 말일로 당겨진다', () => {
      render(<RecurrenceCustomModal {...defaultProps} startDate="2028-02-29"
        initial={{ freq: 'yearly', interval: 1, endDate: '2028-02-29' }} />)
      fireEvent.click(screen.getByTestId('recurrence-end-date-button'))
      fireEvent.click(screen.getByLabelText('연도 선택'))
      fireEvent.click(screen.getByRole('option', { name: '2029년' }))
      expect(screen.getByLabelText(/2029년 2월 28일/)).toHaveFocus()
    })

    it('Esc는 연도 목록만 먼저 닫고 다시 누르면 팝업을 닫는다', () => {
      render(<RecurrenceCustomModal {...defaultProps} />)
      const trigger = screen.getByTestId('recurrence-end-date-button')
      fireEvent.click(trigger)
      fireEvent.click(screen.getByLabelText('연도 선택'))
      const selected = screen.getByRole('option', { name: '2026년' })
      fireEvent.keyDown(selected, { key: 'Escape' })
      expect(screen.queryByRole('listbox', { name: '연도' })).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: '반복 종료일' })).toBeInTheDocument()
      fireEvent.keyDown(screen.getByText('22'), { key: 'Escape' })
      expect(screen.queryByRole('dialog', { name: '반복 종료일' })).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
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

  it('매년 반복은 종료일을 시작일 +20년까지 설정할 수 있고 프리셋이 동작한다', () => {
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'yearly', interval: 1, endDate: '2036-05-22' }} />)
    const input = screen.getByLabelText('반복 종료일') as HTMLInputElement
    expect(input.max).toBe('2046-05-22')
    expect(screen.getByText('종료일은 시작일로부터 최대 20년까지 설정할 수 있어요.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '10년 후' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: '5년 후' }))
    expect(input.value).toBe('2031-05-22')
    expect(screen.getByRole('button', { name: '5년 후' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      { freq: 'yearly', interval: 1, endDate: '2031-05-22' }
    )
  })

  it('매년 반복은 종료일 토글이 꺼져 있어도 프리셋이 보이고 누르면 종료일이 설정된다', () => {
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'yearly', interval: 1 }} />)
    const preset = screen.getByRole('button', { name: '10년 후' })
    expect(preset).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(preset)
    expect(screen.getByRole('button', { name: '10년 후' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      { freq: 'yearly', interval: 1, endDate: '2036-05-22' }
    )
  })

  it('매년 반복이 아니면 프리셋이 없고 상한 안내가 2년이다', () => {
    render(<RecurrenceCustomModal {...defaultProps} />)
    expect(screen.queryByRole('button', { name: '5년 후' })).not.toBeInTheDocument()
    expect(screen.getByText('종료일은 시작일로부터 최대 2년까지 설정할 수 있어요.')).toBeInTheDocument()
  })

  it('종료일 미설정 도움말은 주기별 생성 기간을 보여준다', () => {
    const { unmount } = render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'yearly', interval: 1 }} />)
    expect(screen.getByText(
      '종료일을 설정하지 않으면 시작일 기준 20년 동안 반복 일정을 생성해요.'
    )).toBeInTheDocument()
    unmount()
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'monthly', interval: 1, dayOfMonth: 22 }} />)
    expect(screen.getByText(
      '종료일을 설정하지 않으면 시작일 기준 1년 동안 반복 일정을 생성해요.'
    )).toBeInTheDocument()
  })

  it('상한을 넘는 저장 종료일은 모달 진입 시 상한으로 당겨진다', () => {
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'weekly', interval: 1, daysOfWeek: [6], endDate: '2036-05-22' }} />)
    const input = screen.getByLabelText('반복 종료일') as HTMLInputElement
    expect(input.value).toBe('2028-05-22')
  })

  it('시작일보다 앞선 저장 종료일은 모달 진입 시 시작일로 당겨진다', () => {
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'weekly', interval: 1, daysOfWeek: [6], endDate: '2026-05-01' }} />)
    const input = screen.getByLabelText('반복 종료일') as HTMLInputElement
    expect(input.value).toBe('2026-05-22')
  })

  it('주기를 매년에서 매주로 바꾸면 종료일이 2년 상한으로 당겨진다', () => {
    render(<RecurrenceCustomModal {...defaultProps}
      initial={{ freq: 'yearly', interval: 1, endDate: '2036-05-22' }} />)
    fireEvent.click(screen.getByText(/매년/))
    fireEvent.click(screen.getByRole('button', { name: '매주' }))
    const input = screen.getByLabelText('반복 종료일') as HTMLInputElement
    expect(input.value).toBe('2028-05-22')
    expect(input.max).toBe('2028-05-22')
  })
})

describe('RecurrencePickerSheet', () => {
  it('종료일 미설정 도움말에 매년 20년과 그 외 1년을 함께 표시한다', () => {
    render(<RecurrencePickerSheet value={null} onSelect={jest.fn()} onCustomize={jest.fn()}
      customRule={null} onClose={jest.fn()} />)
    expect(screen.getByText(
      '종료일을 따로 설정하지 않으면 매년 반복(음력 포함)은 시작일 기준 20년, 그 외 반복은 1년 동안 반복 일정을 생성해요.'
    )).toBeInTheDocument()
  })
})
describe('RecurrenceCustomModal lunar', () => {
  it('매년 반복에서 음력을 고르면 도출된 음력 날짜를 보여주고 간격 행을 숨긴다', () => {
    render(<RecurrenceCustomModal {...defaultProps} startDate="2026-09-25"
      initial={{ freq: 'yearly', interval: 1 }} />)
    expect(screen.getByLabelText('반복 간격')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '음력' }))
    expect(screen.getByText('음력 8월 15일')).toBeInTheDocument()
    expect(screen.queryByLabelText('반복 간격')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '10년 후' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith({
      freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 15, lunarLeap: false,
    })
  })

  it('clamp된 발생일에서 열어도 저장된 음력 기준일을 표시하고 저장한다', () => {
    // Lunar 2027-08-30 does not exist; the occurrence was clamped to
    // lunar 8/29 = solar 2027-09-29. Deriving from it would rewrite day 30→29.
    render(<RecurrenceCustomModal {...defaultProps} startDate="2027-09-29"
      initial={{ freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 30, lunarLeap: false }} />)
    expect(screen.getByText('음력 8월 30일')).toBeInTheDocument()
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith({
      freq: 'lunar_yearly', interval: 1, lunarMonth: 8, lunarDay: 30, lunarLeap: false,
    })
  })

  it('윤달 대체된 발생일에서 열어도 저장된 윤달 기준일을 표시하고 저장한다', () => {
    // Stored anchor is leap lunar 6/1; 2026 has no leap 6th month, so the
    // occurrence fell on regular lunar 6/1 = solar 2026-07-14.
    render(<RecurrenceCustomModal {...defaultProps} startDate="2026-07-14"
      initial={{ freq: 'lunar_yearly', interval: 1, lunarMonth: 6, lunarDay: 1, lunarLeap: true }} />)
    expect(screen.getByText('음력 윤6월 1일')).toBeInTheDocument()
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith({
      freq: 'lunar_yearly', interval: 1, lunarMonth: 6, lunarDay: 1, lunarLeap: true,
    })
  })

  it('시작일이 음력 변환 범위를 넘으면 음력 선택 시 완료를 막고 오류를 보여준다', () => {
    const onSave = jest.fn()
    render(<RecurrenceCustomModal {...defaultProps} onSave={onSave} startDate="2051-01-01"
      initial={{ freq: 'yearly', interval: 1 }} />)
    fireEvent.click(screen.getByRole('button', { name: '음력' }))
    expect(screen.getByRole('alert')).toHaveTextContent('2050년')
    const done = screen.getByRole('button', { name: '완료' })
    expect(done).toBeDisabled()
    fireEvent.click(done)
    expect(onSave).not.toHaveBeenCalled()
    // Switching back to solar unblocks saving.
    fireEvent.click(screen.getByRole('button', { name: '양력' }))
    expect(done).not.toBeDisabled()
    fireEvent.click(done)
    expect(onSave).toHaveBeenCalledWith({ freq: 'yearly', interval: 1 })
  })

  it('음력 규칙으로 열면 매년+음력 상태로 표시된다', () => {
    render(<RecurrenceCustomModal {...defaultProps} startDate="2025-07-25"
      initial={{ freq: 'lunar_yearly', interval: 1, lunarMonth: 6, lunarDay: 1, lunarLeap: true }} />)
    expect(screen.getByText('음력 윤6월 1일')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '음력' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByText('완료'))
    expect(defaultProps.onSave).toHaveBeenCalledWith({
      freq: 'lunar_yearly', interval: 1, lunarMonth: 6, lunarDay: 1, lunarLeap: true,
    })
  })
})
