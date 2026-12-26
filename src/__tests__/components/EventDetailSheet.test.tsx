import { render, screen, fireEvent, act } from '@testing-library/react'
import { EventDetailSheet } from '@/components/calendar/EventDetailSheet'

jest.mock('@/lib/calendar', () => ({
  getRecurrenceRule: jest.fn(),
  getReminders: jest.fn().mockResolvedValue([]),
  REMINDER_OPTIONS: [],
}))

const mockUsePhoto = jest.fn()
jest.mock('@/hooks/usePhoto', () => ({
  usePhoto: (...args: unknown[]) => mockUsePhoto(...args),
}))

const { getRecurrenceRule, getReminders } = jest.requireMock('@/lib/calendar') as {
  getReminders: jest.Mock
  getRecurrenceRule: jest.Mock
}

const defaultProps = {
  event: {
    id: 'evt-1',
    family_id: 'fam-1',
    calendar_id: 'cal-1',
    created_by: 'user-1',
    title: '회의',
    description: null,
    start_at: '2026-04-08T09:00:00.000Z',
    end_at: '2026-04-08T10:00:00.000Z',
    is_all_day: false,
    is_cancelled: false,
    label_color: null,
    series_id: null,
    series_occurrence_date: null,
    created_at: '',
    updated_at: '',
  },
  calendars: [
    {
      id: 'cal-1',
      family_id: 'fam-1',
      created_by: 'user-1',
      name: '가족',
      color: '#f97316',
      created_at: '',
      updated_at: '',
    },
  ],
  onClose: jest.fn(),
  onEdit: jest.fn(),
  onDelete: jest.fn().mockRejectedValue(new Error('delete failed')),
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

describe('EventDetailSheet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getRecurrenceRule.mockResolvedValue(null)
    mockUsePhoto.mockReturnValue({ enabled: false, write: jest.fn(), reload: jest.fn() })
  })

  it('알람만 재조회하고 중복 클릭을 막으며 재실패 후에도 복구한다', async () => {
    const retry = deferred<never>()
    getReminders
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce([{ id: 'alarm', remind_minutes_before: 30 }])

    render(<EventDetailSheet {...defaultProps} event={{ ...defaultProps.event, series_id: 'series-1' }} />)
    expect(screen.queryByText('다시 시도')).not.toBeInTheDocument()
    expect(await screen.findByText('알람을 불러오지 못했어요.')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '다시 시도' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(getReminders).toHaveBeenCalledTimes(2)

    await act(async () => retry.reject(new Error('offline')))
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(await screen.findByText('30분 전')).toBeInTheDocument()
    expect(screen.queryByText('알람을 불러오지 못했어요.')).not.toBeInTheDocument()
    expect(getReminders.mock.calls).toEqual([['evt-1'], ['evt-1'], ['evt-1']])
    expect(getRecurrenceRule).toHaveBeenCalledTimes(1)
    expect(defaultProps.onEdit).not.toHaveBeenCalled()
    expect(defaultProps.onDelete).not.toHaveBeenCalled()
    expect(defaultProps.onClose).not.toHaveBeenCalled()
  })

  it('재조회 결과가 0건이면 오류와 알람 영역을 숨긴다', async () => {
    getReminders.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    const { container } = render(<EventDetailSheet {...defaultProps} />)
    const button = await screen.findByText('다시 시도')
    await act(async () => { fireEvent.click(button) })
    expect(screen.queryByText('다시 시도')).not.toBeInTheDocument()
    expect(screen.queryByText('알람을 불러오지 못했어요.')).not.toBeInTheDocument()
    expect(container.querySelector('.lucide-bell')).toBeNull()
  })

  it('새 일정이 0건이면 기존 알람을 숨기고 이전 일정의 늦은 오류도 무시한다', async () => {
    const pending = deferred<never>()
    getReminders
      .mockResolvedValueOnce([{ id: 'old', remind_minutes_before: 30 }])
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce([])
    const { rerender } = render(<EventDetailSheet {...defaultProps} />)
    expect(await screen.findByText('30분 전')).toBeInTheDocument()
    rerender(<EventDetailSheet {...defaultProps} event={{ ...defaultProps.event, id: 'evt-2' }} />)
    expect(screen.queryByText('30분 전')).not.toBeInTheDocument()
    await act(async () => {
      rerender(<EventDetailSheet {...defaultProps} event={{ ...defaultProps.event, id: 'evt-3' }} />)
    })
    await act(async () => pending.reject(new Error('offline')))
    expect(screen.queryByText('다시 시도')).not.toBeInTheDocument()
    expect(screen.queryByText('30분 전')).not.toBeInTheDocument()
  })

  it('일정을 바꾸면 이전 오류를 지우고 늦게 도착한 재조회 결과를 무시한다', async () => {
    const retry = deferred<unknown>()
    getReminders
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce([{ id: 'new', remind_minutes_before: 10 }])
    const { rerender } = render(<EventDetailSheet {...defaultProps} />)
    fireEvent.click(await screen.findByText('다시 시도'))
    rerender(<EventDetailSheet {...defaultProps} event={{ ...defaultProps.event, id: 'evt-2' }} />)
    expect(screen.queryByText('다시 시도')).not.toBeInTheDocument()
    expect(await screen.findByText('10분 전')).toBeInTheDocument()
    await act(async () => retry.resolve([{ id: 'old', remind_minutes_before: 30 }]))
    expect(screen.getByText('10분 전')).toBeInTheDocument()
    expect(screen.queryByText('30분 전')).not.toBeInTheDocument()
  })

  it('삭제 실패 시 에러 메시지를 표시하고 닫지 않는다', async () => {
    render(<EventDetailSheet {...defaultProps} />)

    fireEvent.click(screen.getByText('일정 삭제'))

    await act(async () => {
      fireEvent.click(screen.getByText('삭제 확인'))
    })

    expect(await screen.findByText('삭제에 실패했습니다. 다시 시도해주세요.')).toBeInTheDocument()
    expect(defaultProps.onClose).not.toHaveBeenCalled()
  })

  it('반복 일정이면 반복 규칙과 종료 정보를 표시한다', async () => {
    getRecurrenceRule.mockResolvedValue({
      freq: 'weekly',
      interval: 1,
      daysOfWeek: [3],
    })

    render(
      <EventDetailSheet
        {...defaultProps}
        event={{
          ...defaultProps.event,
          series_id: 'series-1',
          series_occurrence_date: '2026-04-08',
        }}
      />
    )

    expect(await screen.findByText('반복 일정')).toBeInTheDocument()
    expect(screen.getByText('매주 수요일')).toBeInTheDocument()
    expect(screen.getByText('종료일 미설정')).toBeInTheDocument()
  })

  it('메모 상세는 개행을 보존해서 표시한다', () => {
    const { container } = render(
      <EventDetailSheet
        {...defaultProps}
        event={{
          ...defaultProps.event,
          description: '첫 줄\n둘째 줄',
        }}
      />
    )

    const note = container.querySelector('.whitespace-pre-wrap') as HTMLElement
    expect(note.firstChild?.nodeValue).toBe('첫 줄\n둘째 줄')
    expect(note).toHaveClass('whitespace-pre-wrap')
    expect(note).toHaveClass('break-words')
  })

  it('작성자 이름이 있으면 이니셜과 작성자 정보를 표시하고 없으면 생략한다', () => {
    const { rerender } = render(<EventDetailSheet {...defaultProps} creatorName="민지" />)
    expect(screen.getByText('작성자 · 민지')).toBeInTheDocument()
    expect(screen.getByText('민')).toBeInTheDocument()

    rerender(<EventDetailSheet {...defaultProps} creatorName={null} />)
    expect(screen.queryByText(/작성자 ·/)).not.toBeInTheDocument()

    rerender(<EventDetailSheet {...defaultProps} creatorName="   " />)
    expect(screen.queryByText(/작성자 ·/)).not.toBeInTheDocument()
  })

  it('작성자의 공개 프로필 사진이 있으면 사진을 표시하고 비공개이거나 created_by가 없으면 이니셜을 표시한다', () => {
    mockUsePhoto.mockReturnValue({
      src: 'blob:creator-photo',
      revision: 'rev-1',
      shared: true,
      enabled: true,
      write: jest.fn(),
      reload: jest.fn(),
    })

    const { container, rerender } = render(<EventDetailSheet {...defaultProps} creatorName="Jay" />)
    expect(mockUsePhoto).toHaveBeenCalledWith({ tab: 'calendar', kind: 'profile', id: 'user-1' })
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('src', 'blob:creator-photo')
    expect(screen.queryByText('J')).not.toBeInTheDocument()

    // 비공개 프로필 사진은 공유 화면에서 노출하지 않고 이니셜 폴백을 유지한다
    mockUsePhoto.mockReturnValue({
      src: 'blob:private-photo',
      revision: 'rev-2',
      shared: false,
      enabled: true,
      write: jest.fn(),
      reload: jest.fn(),
    })
    rerender(<EventDetailSheet {...defaultProps} creatorName="Jay" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('J')).toBeInTheDocument()

    // 타 가족 구성원의 공개 프로필은 서버가 revision/shared 헤더를 생략하므로 revision: null 형태로도 정상 표시된다
    mockUsePhoto.mockClear()
    mockUsePhoto.mockReturnValue({
      src: 'blob:other-member-photo',
      revision: null,
      shared: false,
      enabled: true,
      write: jest.fn(),
      reload: jest.fn(),
    })
    rerender(
      <EventDetailSheet
        {...defaultProps}
        event={{ ...defaultProps.event, id: 'evt-2', created_by: 'user-2' }}
        creatorName="민지"
      />
    )
    expect(mockUsePhoto).toHaveBeenCalledWith({ tab: 'calendar', kind: 'profile', id: 'user-2' })
    const otherImg = container.querySelector('img')
    expect(otherImg).not.toBeNull()
    expect(otherImg).toHaveAttribute('src', 'blob:other-member-photo')

    // created_by가 비어 있으면 Photo 조회 없이 이니셜만 표시한다
    mockUsePhoto.mockClear()
    rerender(
      <EventDetailSheet
        {...defaultProps}
        event={{ ...defaultProps.event, created_by: '' }}
        creatorName="Jay"
      />
    )
    expect(mockUsePhoto).not.toHaveBeenCalled()
    expect(screen.getByText('J')).toBeInTheDocument()
  })

  it('복제 버튼 클릭 시 onDuplicate를 호출하고 onDuplicate가 없으면 숨긴다', () => {
    const onDuplicate = jest.fn()
    const { rerender } = render(<EventDetailSheet {...defaultProps} onDuplicate={onDuplicate} />)

    const duplicateButton = screen.getByRole('button', { name: '복제' })
    fireEvent.click(duplicateButton)
    expect(onDuplicate).toHaveBeenCalledTimes(1)

    rerender(<EventDetailSheet {...defaultProps} />)
    expect(screen.queryByRole('button', { name: '복제' })).not.toBeInTheDocument()
  })
})
