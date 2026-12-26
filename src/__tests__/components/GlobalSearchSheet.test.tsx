import { render, screen, fireEvent, act } from '@testing-library/react'
import { GlobalSearchSheet } from '@/components/GlobalSearchSheet'
import { searchFamilyContent } from '@/lib/search'

jest.mock('@/lib/search', () => ({
  searchFamilyContent: jest.fn(),
}))

const mockSearchFamilyContent = searchFamilyContent as jest.MockedFunction<typeof searchFamilyContent>

const calendars = [
  {
    id: 'cal-1',
    family_id: 'fam-1',
    created_by: 'user-1',
    name: 'JGBB',
    color: '#38bdf8',
    created_at: '',
    updated_at: '',
  },
]

const sampleResult = {
  events: [
    {
      id: 'evt-1',
      title: 'BCG예방접종',
      description: '소아과 수첩 챙기기',
      calendar_id: 'cal-1',
      start_at: '2026-01-19T15:00:00.000Z',
      end_at: null,
      is_all_day: true,
      label_color: null,
      series_id: 'series-1',
      isRecurring: true,
    },
  ],
  reminders: [
    {
      listId: 'list-1',
      listName: '아기 병원 준비물',
      listType: 'delete' as const,
      matchedListName: false,
      matchedItems: ['예방접종 수첩'],
    },
  ],
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('GlobalSearchSheet', () => {
  it('디바운스 검색 후 일정·리마인더 결과를 표시하고 필터와 선택 콜백을 동작시킨다', async () => {
    mockSearchFamilyContent.mockResolvedValue(sampleResult)
    const onClose = jest.fn()
    const onSelectEvent = jest.fn()
    const onSelectReminder = jest.fn()

    render(
      <GlobalSearchSheet
        familyId="fam-1"
        calendars={calendars}
        onClose={onClose}
        onSelectEvent={onSelectEvent}
        onSelectReminder={onSelectReminder}
      />
    )

    expect(screen.getByText('일정 제목·메모 또는 리마인더를 검색해 보세요')).toBeInTheDocument()

    const input = screen.getByRole('searchbox', { name: '일정 및 리마인더 검색' })
    fireEvent.change(input, { target: { value: '예방접종' } })

    // 디바운스 전에는 호출되지 않음
    expect(mockSearchFamilyContent).not.toHaveBeenCalled()

    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })

    expect(mockSearchFamilyContent).toHaveBeenCalledWith('fam-1', '예방접종')
    expect(screen.getByText('BCG예방접종')).toBeInTheDocument()
    expect(screen.getByText('반복')).toBeInTheDocument()
    expect(screen.getByText('JGBB')).toBeInTheDocument()
    expect(screen.getByText('소아과 수첩 챙기기')).toBeInTheDocument()
    expect(screen.getByText('아기 병원 준비물')).toBeInTheDocument()
    expect(screen.getByText('일치 항목 · 예방접종 수첩')).toBeInTheDocument()

    // 일정 필터 전환 시 리마인더 섹션 숨김
    fireEvent.click(screen.getByRole('button', { name: /^일정/ }))
    expect(screen.getByText('BCG예방접종')).toBeInTheDocument()
    expect(screen.queryByText('아기 병원 준비물')).not.toBeInTheDocument()

    // 일정 결과 선택
    fireEvent.click(screen.getByText('BCG예방접종'))
    expect(onSelectEvent).toHaveBeenCalledWith(sampleResult.events[0])

    // 리마인더 필터 전환 후 리마인더 선택
    fireEvent.click(screen.getByRole('button', { name: /^리마인더/ }))
    expect(screen.queryByText('BCG예방접종')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('아기 병원 준비물'))
    expect(onSelectReminder).toHaveBeenCalledWith('list-1')
  })

  it('검색 실패 시 에러와 다시 시도 버튼을 표시하고 재시도로 복구한다', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    mockSearchFamilyContent
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ events: [], reminders: [] })

    render(
      <GlobalSearchSheet
        familyId="fam-1"
        calendars={calendars}
        onClose={jest.fn()}
        onSelectEvent={jest.fn()}
        onSelectReminder={jest.fn()}
      />
    )

    fireEvent.change(screen.getByRole('searchbox', { name: '일정 및 리마인더 검색' }), {
      target: { value: '없는일정' },
    })

    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })

    expect(screen.getByRole('alert')).toHaveTextContent('검색 결과를 불러오지 못했어요.')

    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })

    expect(screen.getByText(/없는일정/)).toBeInTheDocument()

    // 에러 후 검색어를 비웠다 같은 검색어를 다시 입력하면 이전 에러가 깜빡이지 않고 로딩으로 전환된다
    mockSearchFamilyContent.mockRejectedValueOnce(new Error('network2'))
    const input = screen.getByRole('searchbox', { name: '일정 및 리마인더 검색' })
    fireEvent.change(input, { target: { value: '재입력' } })
    await act(async () => {
      jest.advanceTimersByTime(250)
      await Promise.resolve()
    })
    expect(screen.getByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }))
    fireEvent.change(input, { target: { value: '재입력' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('검색 중…')).toBeInTheDocument()
    errorSpy.mockRestore()
  })

  it('닫기 버튼, 배경 클릭, 검색어 지우기를 지원한다', () => {
    const onClose = jest.fn()
    render(
      <GlobalSearchSheet
        familyId="fam-1"
        calendars={calendars}
        onClose={onClose}
        onSelectEvent={jest.fn()}
        onSelectReminder={jest.fn()}
      />
    )

    const input = screen.getByRole('searchbox', { name: '일정 및 리마인더 검색' })
    fireEvent.change(input, { target: { value: '병원' } })
    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }))
    expect(input).toHaveValue('')

    fireEvent.click(screen.getByRole('button', { name: '닫기' }))
    fireEvent.click(screen.getByTestId('global-search-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
