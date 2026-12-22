import { render, act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { User } from '@supabase/supabase-js'
import { CalendarTab } from '@/components/tabs/CalendarTab'
import { deleteCalendar, getCalendarMembers, getEventsByRange, getFamilyMembers, getFollowingRecurrence, updateCalendar, type CalendarEvent } from '@/lib/calendar'
import { deleteWithAuth, patchJsonWithAuth, postJsonWithAuth } from '@/lib/api-client'
import {
  getUserCalendarPreferences,
  upsertUserCalendarLabelColor,
} from '@/lib/calendar-label-preferences'

// ── 의존성 모킹 ──────────────────────────────────────────────
const mockReloadCalendars = jest.fn()
jest.mock('@/hooks/useUserPreferences', () => ({
  useUserPreferences: () => ({ preferences: null, loading: false, updatePreferences: jest.fn() }),
}))
jest.mock('@/hooks/useHolidays', () => ({
  useHolidays: () => [],
}))
jest.mock('@/lib/calendar', () => ({
  getEventsByRange: jest.fn().mockResolvedValue([]),
  createCalendar: jest.fn(),
  updateCalendar: jest.fn(),
  deleteCalendar: jest.fn(),
  getCalendarMembers: jest.fn().mockResolvedValue([]),
  getCalendarMembersForCalendars: jest.fn().mockResolvedValue([]),
  getFamilyMembers: jest.fn().mockResolvedValue([]),
  getFollowingRecurrence: jest.fn().mockResolvedValue(null),
  createEvent: jest.fn(),
  updateEvent: jest.fn(),
  deleteEvent: jest.fn(),
  getReminders: jest.fn().mockResolvedValue([]),
  moveEventToDate: (event: CalendarEvent, targetDate: Date) => {
    const start = new Date(event.start_at)
    const end = event.end_at ? new Date(event.end_at) : null
    const nextStart = new Date(
      targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(),
      start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()
    )
    return {
      ...event,
      start_at: nextStart.toISOString(),
      end_at: end ? new Date(nextStart.getTime() + end.getTime() - start.getTime()).toISOString() : null,
    }
  },
  setReminders: jest.fn(),
  CALENDAR_COLORS: [],
  REMINDER_OPTIONS: [],
}))
jest.mock('@/lib/calendar-label-preferences', () => ({
  getUserCalendarPreferences: jest.fn().mockResolvedValue([]),
  upsertUserCalendarLabelColor: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } }),
    },
    channel: jest.fn(() => ({
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn().mockReturnThis(),
      send: jest.fn().mockResolvedValue('ok'),
    })),
    removeChannel: jest.fn(),
  },
}))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn() }),
}))
jest.mock('@/components/calendar/CalendarFilter', () => ({
  CalendarFilter: ({ onEdit, loading }: {
    loading?: boolean
    onEdit: (calendar: {
      id: string
      family_id: string
      created_by: string
      name: string
      color: string
      created_at: string
      updated_at: string
    }) => void
  }) => (
    <button
      data-testid="calendar-filter-edit"
      disabled={loading}
      onClick={() => onEdit({
        id: 'cal-1',
        family_id: 'fam-1',
        created_by: 'user-1',
        name: '가족',
        color: '#f97316',
        created_at: '',
        updated_at: '',
      })}
    >
      edit
    </button>
  ),
}))
jest.mock('@/components/calendar/CalendarGrid', () => ({
  CalendarGrid: ({ events, onSelectDate, onMoveEvent }: {
    events: CalendarEvent[]
    onSelectDate: (date: Date) => void
    onMoveEvent?: (event: CalendarEvent, date: Date) => void
  }) => (
    <div data-testid="calendar-grid">
      {events.map((event) => (
        <span key={event.id} data-testid={`event-start-${event.id}`} data-start-at={event.start_at}>
          {event.title}
        </span>
      ))}
      <button data-testid="select-date" onClick={() => onSelectDate(new Date('2026-04-17T00:00:00Z'))}>date</button>
      {events[0] && (
        <button
          data-testid="move-event"
          onClick={() => onMoveEvent?.(events[0], new Date(2026, 8, 10))}
        >
          move
        </button>
      )}
    </div>
  ),
}))
jest.mock('@/components/calendar/DayEventsSheet', () => ({
  DayEventsSheet: ({ onSelectEvent }: { onSelectEvent: (event: unknown) => void }) => (
    <div data-testid="day-events-sheet">
      <button
        data-testid="select-recurring-event"
        onClick={() => onSelectEvent({
          id: 'evt-series-1',
          family_id: 'fam-1',
          calendar_id: 'cal-1',
          title: '반복 일정',
          description: null,
          start_at: '2026-04-17T09:00:00.000Z',
          end_at: '2026-04-17T10:00:00.000Z',
          is_all_day: false,
          created_by: 'user-1',
          created_at: '',
          updated_at: '',
          series_id: 'series-1',
          series_occurrence_date: '2026-04-17',
          is_cancelled: false,
        })}
      >
        event
      </button>
      <button
        data-testid="select-regular-event"
        onClick={() => onSelectEvent({
          id: 'evt-regular-1',
          family_id: 'fam-1',
          calendar_id: 'cal-1',
          title: '일반 일정',
          description: null,
          start_at: '2026-04-17T09:00:00.000Z',
          end_at: '2026-04-17T10:00:00.000Z',
          is_all_day: false,
          created_by: 'user-1',
          created_at: '',
          updated_at: '',
          series_id: null,
          series_occurrence_date: null,
          is_cancelled: false,
          label_color: null,
        })}
      >
        regular event
      </button>
    </div>
  ),
}))
jest.mock('@/components/calendar/EventDetailSheet', () => ({
  EventDetailSheet: ({ event, creatorName, onEdit, onDuplicate, onDelete, onClose }: {
    event: CalendarEvent
    creatorName?: string | null
    onEdit: () => void
    onDuplicate?: () => void
    onDelete: () => Promise<void>
    onClose: () => void
  }) => (
    <div data-testid="event-detail-sheet" data-event-id={event.id} data-creator-name={creatorName ?? ''}>
      <button data-testid="detail-edit" onClick={onEdit}>
        edit
      </button>
      {onDuplicate && (
        <button data-testid="detail-duplicate" onClick={onDuplicate}>
          duplicate
        </button>
      )}
      <button
        data-testid="detail-delete"
        onClick={async () => {
          await onDelete()
          onClose()
        }}
      >
        delete
      </button>
    </div>
  ),
}))
jest.mock('@/components/calendar/EventFormModal', () => ({
  EventFormModal: ({ duplicateSource, initialRecurrence, defaultLabelColor, defaultLabelColorsByCalendar, onClose, onSave }: {
    duplicateSource?: CalendarEvent
    initialRecurrence?: import('@/types/recurrence').RecurrenceRule | null
    defaultLabelColor?: string | null
    defaultLabelColorsByCalendar?: Record<string, string | null>
    onClose: () => void
    onSave: (params: {
      calendarId: string | null
      title: string
      description: string | null
      startAt: string
      endAt: string | null
      localStartDate: string
      localEndDate: string
      isAllDay: boolean
      reminderMinutes: number[]
      recurrence: import('@/types/recurrence').RecurrenceRule | null
      labelColor: string | null
    }) => Promise<void>
  }) => {
    const saveAndClose = async (params: Parameters<typeof onSave>[0]) => {
      try {
        await onSave(params)
        onClose()
      } catch {
        // The real modal remains open and surfaces its own save error.
      }
    }

    return <>
    <div
      data-testid="event-form-modal"
      data-duplicate-source-id={duplicateSource?.id ?? ''}
      data-default-label-color={defaultLabelColor ?? ''}
      data-calendar-label-color={defaultLabelColorsByCalendar?.['cal-1'] ?? ''}
    />
    <button
      data-testid="event-form-save-new-single"
      onClick={() => void saveAndClose({
        calendarId: 'cal-1',
        title: '새 일반 일정',
        description: null,
        startAt: new Date().toISOString(),
        endAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        localStartDate: '2026-08-26',
        localEndDate: '2026-08-26',
        isAllDay: false,
        reminderMinutes: [],
        recurrence: null,
        labelColor: null,
      })}
    >
      save new single
    </button>
    <button
      data-testid="event-form-save-new-recurring"
      onClick={() => void saveAndClose({
        calendarId: 'cal-1',
        title: '새 반복 일정',
        description: null,
        startAt: new Date().toISOString(),
        endAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        localStartDate: '2026-08-26',
        localEndDate: '2026-08-26',
        isAllDay: false,
        reminderMinutes: [],
        recurrence: { freq: 'weekly', interval: 1 },
        labelColor: null,
      })}
    >
      save new recurring
    </button>
    <button
      data-testid="event-form-save-following-date"
      onClick={() => void saveAndClose({
        calendarId: 'cal-1',
        title: '반복 일정 수정',
        description: null,
        startAt: '2026-04-18T09:00:00.000Z',
        endAt: '2026-04-18T10:00:00.000Z',
        localStartDate: '2026-04-18',
        localEndDate: '2026-04-18',
        isAllDay: false,
        reminderMinutes: [],
        recurrence: null,
        labelColor: null,
      })}
    >
      save following date
    </button>
    <button
      data-testid="event-form-save-following-recurrence"
      data-initial-recurrence={initialRecurrence ? `${initialRecurrence.freq}:${initialRecurrence.interval}` : ''}
      onClick={() => void saveAndClose({
        calendarId: 'cal-1',
        title: '반복 일정 수정',
        description: null,
        startAt: '2026-04-17T09:00:00.000Z',
        endAt: '2026-04-17T10:00:00.000Z',
        localStartDate: '2026-04-17',
        localEndDate: '2026-04-17',
        isAllDay: false,
        reminderMinutes: [],
        recurrence: { freq: 'weekly', interval: 2, daysOfWeek: [6] },
        labelColor: null,
      })}
    >
      save following recurrence
    </button>
    <button
      data-testid="event-form-save-convert-recurrence"
      onClick={() => void saveAndClose({
        calendarId: 'cal-1',
        title: '일반 일정',
        description: null,
        startAt: '2026-09-02T01:00:00.000Z',
        endAt: '2026-09-02T02:00:00.000Z',
        localStartDate: '2026-09-02',
        localEndDate: '2026-09-02',
        isAllDay: false,
        reminderMinutes: [10],
        recurrence: { freq: 'weekly', interval: 1 },
        labelColor: '#f97316',
      })}
    >
      convert recurrence
    </button>
    </>
  },
}))
jest.mock('@/components/calendar/CalendarFormModal', () => ({
  CalendarFormModal: ({ onDelete }: { onDelete?: () => Promise<void> }) => (
    <div>{onDelete && <button data-testid="form-delete-calendar" onClick={onDelete} />}</div>
  ),
}))
jest.mock('@/components/calendar/CalendarListSheet', () => ({
  CalendarListSheet: ({
    familyMembers,
    onSave,
    onDelete,
  }: {
    familyMembers: { user_id: string }[]
    onSave: (calendarId: string, name: string, color: string, memberIds: string[] | null) => Promise<void>
    onDelete: (calendarId: string) => Promise<void>
  }) => (
    <div data-testid="calendar-list-sheet" data-member-count={familyMembers.length}>
      <button data-testid="list-save-null-members" onClick={() => { void onSave('cal-1', '가족', '#f97316', null).catch(() => undefined) }} />
      <button data-testid="list-save-with-members" onClick={() => { void onSave('cal-1', '가족', '#f97316', ['user-2']).catch(() => undefined) }} />
      <button data-testid="list-delete" onClick={() => onDelete('cal-1')} />
    </div>
  ),
}))
jest.mock('@/components/calendar/RecurrenceScopeSheet', () => ({
  RecurrenceScopeSheet: ({ onSelect }: { onSelect: (scope: 'single' | 'following' | 'all') => void }) => (
    <div data-testid="recurrence-scope-sheet">
      <button data-testid="scope-following" onClick={() => onSelect('following')}>following</button>
      <button data-testid="scope-all" onClick={() => onSelect('all')}>all</button>
    </div>
  ),
}))
jest.mock('@/lib/api-client', () => ({
  postJsonWithAuth: jest.fn(),
  patchJsonWithAuth: jest.fn(),
  deleteWithAuth: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('@/components/calendar/YearMonthPickerSheet', () => ({
  YearMonthPickerSheet: ({
    onConfirm,
    onClose,
    year,
    month,
  }: {
    onConfirm: (year: number, month: number) => void
    onClose: () => void
    year: number
    month: number
  }) => (
    <div data-testid="year-month-picker">
      <button data-testid="picker-confirm" onClick={() => onConfirm(year + 1, month)}>확인</button>
      <button data-testid="picker-cancel" onClick={onClose}>취소</button>
    </div>
  ),
}))

const mockGetEventsByRange = getEventsByRange as jest.MockedFunction<typeof getEventsByRange>
const mockGetFamilyMembers = getFamilyMembers as jest.MockedFunction<typeof getFamilyMembers>
const mockGetCalendarMembers = getCalendarMembers as jest.MockedFunction<typeof getCalendarMembers>
const mockGetRecurrenceRule = getFollowingRecurrence as jest.MockedFunction<typeof getFollowingRecurrence>
const mockUpdateCalendar = updateCalendar as jest.MockedFunction<typeof updateCalendar>
const mockDeleteWithAuth = deleteWithAuth as jest.MockedFunction<typeof deleteWithAuth>
const mockPatchJsonWithAuth = patchJsonWithAuth as jest.MockedFunction<typeof patchJsonWithAuth>
const mockPostJsonWithAuth = postJsonWithAuth as jest.MockedFunction<typeof postJsonWithAuth>
const mockGetUserCalendarPreferences = getUserCalendarPreferences as jest.MockedFunction<typeof getUserCalendarPreferences>
const mockUpsertUserCalendarLabelColor = upsertUserCalendarLabelColor as jest.MockedFunction<typeof upsertUserCalendarLabelColor>
let consoleErrorSpy: jest.SpyInstance
const mockCalendars = [{
  id: 'cal-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '가족',
  color: '#f97316',
  created_at: '',
  updated_at: '',
}]

const defaultProps = {
  preferences: null,
  updatePreferences: jest.fn().mockResolvedValue(undefined),
  user: { id: 'user-1' } as User,
  familyId: 'fam-1',
  isInitializing: false,
  calendars: mockCalendars,
  calendarsLoading: false,
  calendarsError: null,
  reloadCalendars: mockReloadCalendars,
}

function buildEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  const start = new Date()
  const end = new Date(start.getTime() + 60 * 60 * 1000)
  return {
    id: 'evt-created-1',
    family_id: 'fam-1',
    calendar_id: 'cal-1',
    title: '새 일반 일정',
    description: null,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    is_all_day: false,
    created_by: 'user-1',
    created_at: start.toISOString(),
    updated_at: start.toISOString(),
    series_id: null,
    series_occurrence_date: null,
    is_cancelled: false,
    label_color: null,
    ...overrides,
  }
}

describe('CalendarTab — touch-action 스크롤 차단', () => {
  beforeAll(() => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterAll(() => {
    consoleErrorSpy.mockRestore()
  })

  it('오류 화면도 app shell이 제공한 높이를 사용한다', async () => {
    render(<CalendarTab {...defaultProps} calendarsError={new Error('calendar failed')} />)
    await act(async () => {})

    expect(screen.getByTestId('calendar-tab-error')).toHaveClass('h-full', 'min-h-0')
    expect(screen.getByTestId('calendar-tab-error')).not.toHaveClass('min-h-screen')
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetEventsByRange.mockResolvedValue([])
    mockGetFamilyMembers.mockResolvedValue([])
    mockGetCalendarMembers.mockResolvedValue([])
    mockGetRecurrenceRule.mockResolvedValue({
      rule: { freq: 'weekly', interval: 1, daysOfWeek: [5] },
      snapshot: { id: 'rule-1', freq: 'weekly', interval: 1, days_of_week: [5], day_of_month: null,
        end_date: null, lunar_month: null, lunar_day: null, lunar_leap: null },
    })
    mockDeleteWithAuth.mockResolvedValue(undefined)
    mockPatchJsonWithAuth.mockResolvedValue(undefined)
  })

  it('일반 신규 일정은 목록 재조회 전에 확정 행을 표시하고 폼을 닫는다', async () => {
    let resolveRefresh: ((events: CalendarEvent[]) => void) | null = null
    const refreshPromise = new Promise<CalendarEvent[]>((resolve) => {
      resolveRefresh = resolve
    })
    const createdEvent = buildEvent()
    mockGetEventsByRange
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(refreshPromise)
    mockPostJsonWithAuth.mockResolvedValueOnce(createdEvent)

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    await waitFor(() => expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    expect(screen.getByText('새 일반 일정')).toBeInTheDocument()
    expect(mockGetEventsByRange).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolveRefresh?.([createdEvent])
      await refreshPromise
    })
  })

  it('일반 일정은 날짜 이동을 즉시 반영하고 시각 필드만 저장한다', async () => {
    const event = buildEvent({
      start_at: new Date(2026, 8, 7, 9, 30).toISOString(),
      end_at: new Date(2026, 8, 7, 10, 30).toISOString(),
    })
    let resolvePatch: (() => void) | null = null
    const patchPromise = new Promise<void>((resolve) => {
      resolvePatch = resolve
    })
    mockGetEventsByRange.mockResolvedValue([event])
    mockPatchJsonWithAuth.mockReturnValueOnce(patchPromise)

    render(<CalendarTab {...defaultProps} />)
    await screen.findByText('새 일반 일정')
    fireEvent.click(screen.getByTestId('move-event'))

    const movedStart = new Date(2026, 8, 10, 9, 30).toISOString()
    const movedEnd = new Date(2026, 8, 10, 10, 30).toISOString()
    expect(screen.getByTestId(`event-start-${event.id}`)).toHaveAttribute('data-start-at', movedStart)
    expect(mockPatchJsonWithAuth).toHaveBeenCalledWith(`/api/events/${event.id}`, {
      startAt: movedStart,
      endAt: movedEnd,
    })

    await act(async () => {
      resolvePatch?.()
      await patchPromise
    })
  })

  it('일정 날짜 이동 저장이 실패하면 원래 날짜로 복원한다', async () => {
    const event = buildEvent({
      start_at: new Date(2026, 8, 7, 9, 30).toISOString(),
      end_at: new Date(2026, 8, 7, 10, 30).toISOString(),
    })
    mockGetEventsByRange.mockResolvedValue([event])
    mockPatchJsonWithAuth.mockRejectedValueOnce(new Error('move failed'))

    render(<CalendarTab {...defaultProps} />)
    await screen.findByText('새 일반 일정')
    fireEvent.click(screen.getByTestId('move-event'))

    expect(await screen.findByText('일정을 옮기지 못했어요')).toBeInTheDocument()
    expect(screen.getByTestId(`event-start-${event.id}`)).toHaveAttribute('data-start-at', event.start_at)
  })

  it('신규 일정 폼을 열 때 캘린더별 라벨 색상을 불러와 전달한다', async () => {
    mockGetUserCalendarPreferences.mockResolvedValueOnce([{
      user_id: 'user-1',
      calendar_id: 'cal-1',
      last_label_color: '#10b981',
      created_at: '',
      updated_at: '',
    }])

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')
    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))

    await waitFor(() => expect(mockGetUserCalendarPreferences).toHaveBeenCalledWith('user-1'))
    await waitFor(() => {
      expect(screen.getByTestId('event-form-modal')).toHaveAttribute(
        'data-calendar-label-color',
        '#10b981'
      )
    })
  })

  it('신규 일정의 null 라벨 색상도 캘린더별로 기억한다', async () => {
    mockPostJsonWithAuth.mockResolvedValueOnce(buildEvent())

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')
    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    await waitFor(() => {
      expect(mockUpsertUserCalendarLabelColor).toHaveBeenCalledWith(
        'user-1',
        'cal-1',
        null
      )
    })
  })

  it('캘린더별 색상 저장 실패가 일정 저장을 실패시키지 않는다', async () => {
    mockPostJsonWithAuth.mockResolvedValueOnce(buildEvent())
    mockUpsertUserCalendarLabelColor.mockRejectedValueOnce(new Error('preference failed'))

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')
    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    await waitFor(() => expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
  })

  it('일정 저장 후 늦게 조회한 색상과 실패한 설정 저장은 다음 일정의 색상을 되돌리지 않는다', async () => {
    let resolveRead!: (rows: Awaited<ReturnType<typeof getUserCalendarPreferences>>) => void
    mockGetUserCalendarPreferences.mockReturnValueOnce(new Promise((resolve) => {
      resolveRead = resolve
    }))
    mockPostJsonWithAuth.mockResolvedValueOnce({ seriesId: 'series-1', eventCount: 2 })
    mockUpsertUserCalendarLabelColor.mockRejectedValueOnce(new Error('preference failed'))
    defaultProps.updatePreferences.mockRejectedValueOnce(new Error('preference failed'))

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')
    const add = screen.getByRole('button', { name: '일정 추가' })
    fireEvent.click(add)
    fireEvent.click(await screen.findByTestId('event-form-save-convert-recurrence'))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    await act(async () => {
      resolveRead([{
        user_id: 'user-1', calendar_id: 'cal-1', last_label_color: '#10b981',
        created_at: '', updated_at: '',
      }])
    })

    fireEvent.click(add)
    const form = await screen.findByTestId('event-form-modal')
    expect(form).toHaveAttribute('data-calendar-label-color', '#f97316')
    expect(form).toHaveAttribute('data-default-label-color', '#f97316')
    expect(mockGetUserCalendarPreferences).toHaveBeenCalledTimes(1)
  })

  it('느린 색상 저장 중에도 폼을 다시 열고 같은 캘린더의 다음 선택은 순서대로 저장한다', async () => {
    let rejectWrite!: (error: Error) => void
    mockUpsertUserCalendarLabelColor.mockReturnValueOnce(new Promise((_, reject) => {
      rejectWrite = reject
    }))
    mockPostJsonWithAuth
      .mockResolvedValueOnce({ seriesId: 'series-1', eventCount: 2 })
      .mockResolvedValueOnce(buildEvent())

    const { rerender } = render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')
    const add = screen.getByRole('button', { name: '일정 추가' })
    fireEvent.click(add)
    fireEvent.click(await screen.findByTestId('event-form-save-convert-recurrence'))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    fireEvent.click(add)
    expect(await screen.findByTestId('event-form-modal')).toHaveAttribute('data-calendar-label-color', '#f97316')
    fireEvent.click(screen.getByTestId('event-form-save-new-single'))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    expect(mockUpsertUserCalendarLabelColor).toHaveBeenCalledTimes(1)
    await act(async () => { rejectWrite(new Error('first preference failed')) })
    expect(mockUpsertUserCalendarLabelColor).toHaveBeenLastCalledWith('user-1', 'cal-1', null)
    expect(defaultProps.updatePreferences).toHaveBeenCalledTimes(1)
    fireEvent.click(add)
    const form = await screen.findByTestId('event-form-modal')
    expect(form).toHaveAttribute('data-calendar-label-color', '')
    expect(form).toHaveAttribute('data-default-label-color', '#f97316')

    rerender(<CalendarTab {...defaultProps} user={{ id: 'user-2' } as User} />)
    expect(form).toHaveAttribute('data-default-label-color', '')
  })

  it('반복 신규 일정은 발생 행을 추측하지 않고 목록 재조회와 별개로 폼을 닫는다', async () => {
    let resolveRefresh: ((events: CalendarEvent[]) => void) | null = null
    const refreshPromise = new Promise<CalendarEvent[]>((resolve) => {
      resolveRefresh = resolve
    })
    mockGetEventsByRange
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(refreshPromise)
    mockPostJsonWithAuth.mockResolvedValueOnce({ seriesId: 'series-created-1', eventCount: 8 })
    const recurringEvent = buildEvent({
      id: 'evt-series-created-1',
      title: '새 반복 일정',
      series_id: 'series-created-1',
      series_occurrence_date: '2026-08-26',
    })

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-recurring'))

    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    expect(screen.queryByText('새 반복 일정')).not.toBeInTheDocument()
    expect(mockGetEventsByRange).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolveRefresh?.([recurringEvent])
      await refreshPromise
    })
    expect(screen.getByText('새 반복 일정')).toBeInTheDocument()
  })

  it('현재 표시 범위 밖에 생성된 일반 일정은 현재 달에 임시로 표시하지 않는다', async () => {
    let resolveRefresh: ((events: CalendarEvent[]) => void) | null = null
    const refreshPromise = new Promise<CalendarEvent[]>((resolve) => {
      resolveRefresh = resolve
    })
    const outOfRangeEvent = buildEvent({
      title: '다른 달 일정',
      start_at: '2035-01-01T09:00:00.000Z',
      end_at: '2035-01-01T10:00:00.000Z',
    })
    mockGetEventsByRange
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(refreshPromise)
    mockPostJsonWithAuth.mockResolvedValueOnce(outOfRangeEvent)

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    expect(screen.queryByText('다른 달 일정')).not.toBeInTheDocument()

    await act(async () => {
      resolveRefresh?.([])
      await refreshPromise
    })
  })

  it('저장 요청 중 가족이 바뀌면 이전 가족의 완료 결과를 새 가족 화면에 반영하지 않는다', async () => {
    let resolveSave: ((event: CalendarEvent) => void) | null = null
    const savePromise = new Promise<CalendarEvent>((resolve) => {
      resolveSave = resolve
    })
    mockGetEventsByRange.mockResolvedValue([])
    mockPostJsonWithAuth.mockReturnValueOnce(savePromise)

    const { rerender } = render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))
    await waitFor(() => expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1))

    rerender(
      <CalendarTab
        {...defaultProps}
        familyId="fam-2"
        calendars={[{ ...mockCalendars[0], id: 'cal-2', family_id: 'fam-2' }]}
      />
    )
    await act(async () => {})

    await act(async () => {
      resolveSave?.(buildEvent({ title: '이전 가족 일정' }))
      await savePromise
    })

    expect(screen.queryByText('이전 가족 일정')).not.toBeInTheDocument()
    expect(mockUpsertUserCalendarLabelColor).not.toHaveBeenCalled()
  })

  it('저장 후 목록 재조회가 실패해도 기존 일정과 생성 행을 유지하고 동기화 경고를 표시한다', async () => {
    const existingEvent = buildEvent({ id: 'evt-existing-1', title: '기존 일정' })
    const createdEvent = buildEvent()
    mockGetEventsByRange
      .mockResolvedValueOnce([existingEvent])
      .mockRejectedValueOnce(new Error('refresh failed'))
    mockPostJsonWithAuth.mockResolvedValueOnce(createdEvent)

    render(<CalendarTab {...defaultProps} />)
    expect(await screen.findByText('기존 일정')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    expect(await screen.findByText('일정은 저장됐지만 최신 목록을 확인하지 못했어요')).toBeInTheDocument()
    expect(screen.getByText('기존 일정')).toBeInTheDocument()
    expect(screen.getByText('새 일반 일정')).toBeInTheDocument()
    expect(screen.queryByText('이번 달 일정을 불러오지 못했어요.')).not.toBeInTheDocument()
  })

  it('저장 API가 실패하면 폼을 유지하고 목록 재조회를 시작하지 않는다', async () => {
    mockGetEventsByRange.mockResolvedValueOnce([])
    mockPostJsonWithAuth.mockRejectedValueOnce(new Error('save failed'))

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByRole('button', { name: '일정 추가' }))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    expect(await screen.findByText('일정을 저장하지 못했어요')).toBeInTheDocument()
    expect(screen.getByTestId('event-form-modal')).toBeInTheDocument()
    expect(mockGetEventsByRange).toHaveBeenCalledTimes(1)
    expect(mockUpsertUserCalendarLabelColor).not.toHaveBeenCalled()
    expect(defaultProps.updatePreferences).not.toHaveBeenCalled()
  })

  it('기존 일정 수정도 목록 재조회 전에 폼을 닫는다', async () => {
    let resolveRefresh: ((events: CalendarEvent[]) => void) | null = null
    const refreshPromise = new Promise<CalendarEvent[]>((resolve) => {
      resolveRefresh = resolve
    })
    mockGetEventsByRange
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(refreshPromise)
    mockPatchJsonWithAuth.mockResolvedValueOnce(undefined)

    render(<CalendarTab {...defaultProps} />)
    await screen.findByTestId('calendar-grid')

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-regular-event'))
    fireEvent.click(await screen.findByTestId('detail-edit'))
    fireEvent.click(await screen.findByTestId('event-form-save-new-single'))

    await waitFor(() => expect(mockPatchJsonWithAuth).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('event-form-modal')).not.toBeInTheDocument())
    expect(mockGetEventsByRange).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolveRefresh?.([])
      await refreshPromise
    })
  })

  it('캘린더 목록 로딩 중에는 목록 의존 진입점을 비활성화한다', () => {
    render(<CalendarTab {...defaultProps} calendars={[]} calendarsLoading />)

    expect(screen.getByTestId('calendar-filter-edit')).toBeDisabled()
    expect(screen.getByRole('button', { name: '캘린더 리스트' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '일정 추가' })).toBeDisabled()

    fireEvent.click(screen.getByTestId('select-date'))
    expect(screen.queryByTestId('day-events-sheet')).not.toBeInTheDocument()
  })

  it('가족 단위 채널명을 사용하고 연/월을 포함하지 않는다', async () => {
    const { supabase: mockSupabase } = jest.requireMock('@/lib/supabase') as { supabase: { channel: jest.Mock } }
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})
    expect(mockSupabase.channel).toHaveBeenCalledWith('family_events_fam-1')
    expect(mockSupabase.channel).not.toHaveBeenCalledWith(expect.stringMatching(/_\d{4}_\d{1,2}$/))
  })

  it('상단 헤더를 압축된 탭 공통 시작점에 맞춘다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})
    const header = screen.getByTestId('calendar-tab-header')
    expect(header).toHaveStyle({ marginTop: 'var(--ios-header-gap)' })
    expect(header.className).toContain('pt-1.5')
    expect(header.className).not.toContain('pt-8')
  })

  it('broadcast 수신 시 다른 표시 범위의 캐시도 무효화하여 재탐색 시 새로 불러온다', async () => {
    let broadcastCb: (() => void) | undefined
    const { supabase: mockSupabase } = jest.requireMock('@/lib/supabase') as {
      supabase: { channel: jest.Mock }
    }
    const channelStub = {
      on: jest.fn().mockImplementation((_t: string, _f: unknown, cb: () => void) => {
        broadcastCb = cb
        return channelStub
      }),
      subscribe: jest.fn().mockReturnThis(),
      send: jest.fn().mockResolvedValue('ok'),
    }
    mockSupabase.channel.mockReturnValueOnce(channelStub)

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    // month+2를 방문해 캐시에 올린다
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }))
    await act(async () => {})

    // 현재 달로 돌아온다
    fireEvent.click(screen.getByRole('button', { name: '이전 달' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '이전 달' }))
    await act(async () => {})

    const callsBefore = mockGetEventsByRange.mock.calls.length

    // broadcast 수신 → 전체 캐시 무효화
    await act(async () => { broadcastCb?.() })

    // month+1로 이동
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }))
    await act(async () => {})

    const callsAfter = mockGetEventsByRange.mock.calls.length

    // 캐시가 무효화됐으므로 broadcast 후 재탐색 시 새로 불러온 횟수가 증가해야 한다
    expect(callsAfter).toBeGreaterThan(callsBefore)
  })

  it('모달이 없을 때 달력 스와이프 전용 터치 규칙이 적용된다', async () => {
    const { container } = render(
      <CalendarTab {...defaultProps} />
    )
    await act(async () => {})

    const wrapper = container.firstChild as HTMLElement
    expect(wrapper).toHaveClass('calendar-touch-navigation')
  })

  it('일정 추가는 달력의 날짜와 겹치지 않도록 헤더에 배치한다', async () => {
    const { container } = render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    const wrapper = container.firstChild as HTMLElement
    const addButton = screen.getByRole('button', { name: '일정 추가' })

    expect(wrapper).toHaveClass('relative')
    expect(screen.getByTestId('calendar-tab-header')).toContainElement(addButton)
    expect(addButton).not.toHaveClass('absolute', 'fixed')
  })

  it('초기 이벤트 로드 실패 시 전체 스피너 대신 오류 배너와 캘린더 그리드를 유지한다', async () => {
    mockGetEventsByRange.mockRejectedValue(new Error('load failed'))

    render(<CalendarTab {...defaultProps} />)

    expect(await screen.findByText('이번 달 일정을 불러오지 못했어요.')).toBeInTheDocument()
    expect(screen.getByTestId('calendar-grid')).toBeInTheDocument()
    expect(screen.getByText('다시 시도')).toBeInTheDocument()
  })

  it('초기 이벤트 로딩 중이나 빈 상태에서는 메인 상태 문구를 표시하지 않는다', async () => {
    render(<CalendarTab {...defaultProps} />)

    expect(screen.getByTestId('calendar-grid')).toBeInTheDocument()
    expect(screen.queryByText('이번 달 일정을 불러오는 중이에요.')).not.toBeInTheDocument()
    expect(screen.queryByText('이번 달 등록된 일정이 없어요.')).not.toBeInTheDocument()
    await act(async () => {})
    expect(screen.queryByText('이번 달 등록된 일정이 없어요.')).not.toBeInTheDocument()
  })

  it('초기 렌더에서는 가족 멤버를 즉시 불러오지 않는다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    expect(mockGetFamilyMembers).not.toHaveBeenCalled()
  })

  it('캘린더 리스트를 열 때 가족 멤버를 준비한 뒤 시트를 표시한다', async () => {
    mockGetFamilyMembers.mockResolvedValueOnce([
      {
        user_id: 'user-2',
        display_name: '보호자',
      } as Awaited<ReturnType<typeof getFamilyMembers>>[number],
    ])

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: '캘린더 리스트' }))

    const sheet = await screen.findByTestId('calendar-list-sheet')
    expect(sheet).toHaveAttribute('data-member-count', '1')
    expect(mockGetFamilyMembers).toHaveBeenCalledTimes(1)
  })

  it('가족 멤버 로드 실패 시 캘린더 리스트를 열지 않고 에러 배너를 표시한다', async () => {
    mockGetFamilyMembers.mockRejectedValueOnce(new Error('family members failed'))

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: '캘린더 리스트' }))

    expect(await screen.findByText('가족 멤버를 불러오지 못했어요')).toBeInTheDocument()
    expect(screen.queryByTestId('calendar-list-sheet')).not.toBeInTheDocument()
  })

  it.each([
    ['목록', 'list-delete'],
    ['편집', 'form-delete-calendar'],
  ])('%s에서 삭제 후 가족 멤버 확인이 안 되면 재시도 성공까지 편집을 막는다', async (entry, deleteButton) => {
    const member = { user_id: 'user-1', display_name: '가족' } as Awaited<ReturnType<typeof getFamilyMembers>>[number]
    mockGetFamilyMembers
      .mockResolvedValueOnce([member])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([member])

    render(<CalendarTab {...defaultProps} />)
    fireEvent.click(entry === '목록'
      ? screen.getByRole('button', { name: '캘린더 리스트' })
      : screen.getByTestId('calendar-filter-edit'))
    fireEvent.click(await screen.findByTestId(deleteButton))

    expect(await screen.findByTestId('calendar-tab-error')).toBeInTheDocument()
    expect(deleteCalendar).toHaveBeenCalledWith('cal-1')
    expect(screen.queryByTestId(deleteButton)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByTestId('calendar-grid')).toBeInTheDocument()
    expect(mockGetFamilyMembers).toHaveBeenCalledTimes(3)
  })

  it('가족 멤버 로드 중 가족이 바뀌면 이전 요청 완료로 캘린더 리스트를 열지 않는다', async () => {
    let resolveMembers: ((members: Awaited<ReturnType<typeof getFamilyMembers>>) => void) | null = null
    const membersPromise = new Promise<Awaited<ReturnType<typeof getFamilyMembers>>>((resolve) => {
      resolveMembers = resolve
    })
    mockGetFamilyMembers.mockReturnValueOnce(membersPromise)

    const { rerender } = render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: '캘린더 리스트' }))

    rerender(<CalendarTab {...defaultProps} familyId="fam-2" calendars={[{
      id: 'cal-2',
      family_id: 'fam-2',
      created_by: 'user-1',
      name: '다른 가족',
      color: '#3b82f6',
      created_at: '',
      updated_at: '',
    }]} />)
    await act(async () => {})

    await act(async () => {
      resolveMembers?.([
        {
          user_id: 'user-2',
          display_name: '이전 가족',
        } as Awaited<ReturnType<typeof getFamilyMembers>>[number],
      ])
      await membersPromise
    })

    expect(screen.queryByTestId('calendar-list-sheet')).not.toBeInTheDocument()
    expect(screen.queryByText('가족 멤버를 불러오지 못했어요')).not.toBeInTheDocument()
  })

  it('silent preload 실패를 사용자 열기가 재사용해도 에러 배너를 표시하고 리스트를 닫는다', async () => {
    jest.useFakeTimers()
    let rejectMembers: ((error: Error) => void) | null = null
    const membersPromise = new Promise<Awaited<ReturnType<typeof getFamilyMembers>>>((_, reject) => {
      rejectMembers = reject
    })
    mockGetFamilyMembers.mockReturnValueOnce(membersPromise)

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    act(() => {
      jest.advanceTimersByTime(1800)
    })
    expect(mockGetFamilyMembers).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '캘린더 리스트' }))

    await act(async () => {
      rejectMembers?.(new Error('preload failed'))
      await membersPromise.catch(() => {})
    })

    expect(await screen.findByText('가족 멤버를 불러오지 못했어요')).toBeInTheDocument()
    expect(screen.queryByTestId('calendar-list-sheet')).not.toBeInTheDocument()
  })

  it('재시도 버튼 클릭 시 캘린더 데이터를 다시 불러온다', async () => {
    mockGetEventsByRange
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValue([])

    render(<CalendarTab {...defaultProps} />)

    const retryButton = await screen.findByText('다시 시도')
    fireEvent.click(retryButton)

    await waitFor(() => expect(mockReloadCalendars).toHaveBeenCalled())
    await waitFor(() => expect(mockGetEventsByRange).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId('calendar-grid')).toBeInTheDocument())
  })

  it('캘린더 멤버 조회 실패 시 mutation error를 표시한다', async () => {
    mockGetCalendarMembers.mockRejectedValueOnce(new Error('members failed'))

    render(<CalendarTab {...defaultProps} />)

    fireEvent.click(await screen.findByTestId('calendar-filter-edit'))

    expect(await screen.findByText('캘린더 멤버를 불러오지 못했어요')).toBeInTheDocument()
  })

  it('연월 헤더 버튼 클릭 시 YearMonthPickerSheet가 열린다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    const today = new Date()
    const headerButton = screen.getByRole('button', { name: new RegExp(`${today.getFullYear()}년`) })
    fireEvent.click(headerButton)

    expect(await screen.findByTestId('year-month-picker')).toBeInTheDocument()
  })

  it('피커 취소 시 연월이 변경되지 않고 피커가 닫힌다', async () => {
    const today = new Date()
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${today.getFullYear()}년`) }))
    expect(await screen.findByTestId('year-month-picker')).toBeInTheDocument()

    fireEvent.click(await screen.findByTestId('picker-cancel'))

    expect(screen.queryByTestId('year-month-picker')).not.toBeInTheDocument()
    expect(screen.getByText(`${today.getFullYear()}년 ${today.getMonth() + 1}월`)).toBeInTheDocument()
  })

  it('피커 확인 시 선택한 연월로 이동하고 피커가 닫힌다', async () => {
    const today = new Date()
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${today.getFullYear()}년`) }))
    fireEvent.click(await screen.findByTestId('picker-confirm'))

    await waitFor(() => {
      expect(screen.queryByTestId('year-month-picker')).not.toBeInTheDocument()
      expect(screen.getByText(`${today.getFullYear() + 1}년 ${today.getMonth() + 1}월`)).toBeInTheDocument()
    })
  })

  it('피커가 열린 상태에서는 달력 스와이프 전용 터치 규칙이 해제된다', async () => {
    const today = new Date()
    const { container } = render(
      <CalendarTab {...defaultProps} />
    )
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${today.getFullYear()}년`) }))

    const wrapper = container.firstChild as HTMLElement
    expect(wrapper).not.toHaveClass('calendar-touch-navigation')
  })

  it('월 이동 중에도 전체 스피너 대신 캘린더 그리드를 유지한다', async () => {
    const today = new Date()
    const initialYear = today.getFullYear()
    const initialMonth = today.getMonth()
    const nextYear = initialMonth === 11 ? initialYear + 1 : initialYear
    const nextMonth = initialMonth === 11 ? 0 : initialMonth + 1
    let resolvePrefetch: ((value: []) => void) | null = null
    mockGetEventsByRange
      .mockResolvedValueOnce([])
      .mockImplementation(() => new Promise((resolve) => {
        resolvePrefetch = resolve as (value: []) => void
      }))

    render(<CalendarTab {...defaultProps} />)

    expect(await screen.findByTestId('calendar-grid')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '다음 달' }))

    expect(screen.getByTestId('calendar-grid')).toBeInTheDocument()
    expect(screen.getByText(`${nextYear}년 ${nextMonth + 1}월`)).toBeInTheDocument()

    await act(async () => {
      resolvePrefetch?.([])
    })
  })

  it('반복 일정 삭제 scope 선택 후에도 대상 이벤트를 유지해 all 삭제를 호출한다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-recurring-event'))
    fireEvent.click(await screen.findByTestId('detail-delete'))
    fireEvent.click(await screen.findByTestId('scope-all'))

    await waitFor(() => {
      expect(mockDeleteWithAuth).toHaveBeenCalledWith(
        '/api/events/evt-series-1?scope=all&anchorOccurrenceDate=2026-04-17'
      )
    })
  })

  it('반복 일정 following 날짜 변경은 startAt과 localStartDate를 함께 PATCH한다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-recurring-event'))
    fireEvent.click(await screen.findByTestId('detail-edit'))
    fireEvent.click(await screen.findByTestId('scope-following'))
    fireEvent.click(await screen.findByTestId('event-form-save-following-date'))

    await waitFor(() => {
      expect(mockPatchJsonWithAuth).toHaveBeenCalledWith(
        '/api/events/evt-series-1',
        expect.objectContaining({
          scope: 'following',
          anchorOccurrenceDate: '2026-04-17',
          startAt: '2026-04-18T09:00:00.000Z',
          endAt: '2026-04-18T10:00:00.000Z',
          localStartDate: '2026-04-18',
          localEndDate: '2026-04-18',
        })
      )
    })
  })

  it('반복 일정 following 규칙 변경은 기존 규칙을 로드하고 recurrence와 startAt을 함께 PATCH한다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-recurring-event'))
    fireEvent.click(await screen.findByTestId('detail-edit'))
    fireEvent.click(await screen.findByTestId('scope-following'))

    const saveButton = await screen.findByTestId('event-form-save-following-recurrence')
    expect(mockGetRecurrenceRule).toHaveBeenCalledWith('series-1')
    expect(saveButton).toHaveAttribute('data-initial-recurrence', 'weekly:1')

    fireEvent.click(saveButton)

    await waitFor(() => {
      expect(mockPatchJsonWithAuth).toHaveBeenCalledWith(
        '/api/events/evt-series-1',
        expect.objectContaining({
          scope: 'following',
          anchorOccurrenceDate: '2026-04-17',
          startAt: '2026-04-17T09:00:00.000Z',
          endAt: '2026-04-17T10:00:00.000Z',
          localStartDate: '2026-04-17',
          recurrence: { freq: 'weekly', interval: 2, daysOfWeek: [6] },
        })
      )
    })
  })

  it('일반 일정 반복 전환은 scope 없이 recurrence와 local date를 PATCH한다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-regular-event'))
    fireEvent.click(await screen.findByTestId('detail-edit'))
    fireEvent.click(await screen.findByTestId('event-form-save-convert-recurrence'))

    await waitFor(() => {
      expect(mockPatchJsonWithAuth).toHaveBeenCalledWith(
        '/api/events/evt-regular-1',
        expect.objectContaining({
          startAt: '2026-09-02T01:00:00.000Z',
          endAt: '2026-09-02T02:00:00.000Z',
          localStartDate: '2026-09-02',
          localEndDate: '2026-09-02',
          recurrence: { freq: 'weekly', interval: 1 },
        })
      )
    })

    const payload = mockPatchJsonWithAuth.mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(payload).not.toHaveProperty('scope')
    expect(payload).not.toHaveProperty('anchorOccurrenceDate')
  })

  it('현재 달에서는 오늘 버튼을 숨기고 다른 달로 이동하면 표시하며 클릭 시 현재 달로 돌아간다', async () => {
    const today = new Date()
    const currentLabel = `${today.getFullYear()}년 ${today.getMonth() + 1}월`

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    expect(screen.queryByRole('button', { name: '오늘로 이동' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '다음 달' }))
    const todayButton = screen.getByRole('button', { name: '오늘로 이동' })
    expect(todayButton).toBeInTheDocument()

    fireEvent.click(todayButton)
    expect(screen.getByText(currentLabel)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '오늘로 이동' })).not.toBeInTheDocument()
  })

  it('일정 상세에서 복제를 누르면 duplicateSource로 새 일정 폼을 열고 POST로 저장한다', async () => {
    mockPostJsonWithAuth.mockResolvedValueOnce(buildEvent({ id: 'evt-dup-1', title: '새 일반 일정' }))

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    fireEvent.click(screen.getByTestId('select-date'))
    fireEvent.click(await screen.findByTestId('select-regular-event'))
    fireEvent.click(await screen.findByTestId('detail-duplicate'))

    expect(screen.queryByTestId('event-detail-sheet')).not.toBeInTheDocument()
    const form = await screen.findByTestId('event-form-modal')
    expect(form).toHaveAttribute('data-duplicate-source-id', 'evt-regular-1')

    fireEvent.click(screen.getByTestId('event-form-save-new-single'))

    await waitFor(() => expect(mockPostJsonWithAuth).toHaveBeenCalledWith('/api/events', expect.any(Object)))
    expect(mockPatchJsonWithAuth).not.toHaveBeenCalled()
  })

  it('URL 쿼리 ?date=&event= 딥링크로 해당 월로 이동하고 일정을 연 뒤 쿼리를 정리한다', async () => {
    const targetEvent = buildEvent({
      id: 'evt-deep-1',
      title: '딥링크 일정',
      start_at: '2026-07-15T09:00:00.000Z',
      end_at: '2026-07-15T10:00:00.000Z',
    })
    mockGetEventsByRange.mockResolvedValue([targetEvent])
    window.history.replaceState({}, '', '/calendar?date=2026-07-15&event=evt-deep-1')

    try {
      render(<CalendarTab {...defaultProps} />)

      expect(await screen.findByText('2026년 7월')).toBeInTheDocument()
      const detailSheet = await screen.findByTestId('event-detail-sheet')
      expect(detailSheet).toHaveAttribute('data-event-id', 'evt-deep-1')
      expect(window.location.search).toBe('')
    } finally {
      window.history.replaceState({}, '', '/')
    }
  })
})

describe('CalendarTab — 캘린더 필터 localStorage 복원', () => {
  let consoleErrorSpy: jest.SpyInstance

  beforeAll(() => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterAll(() => {
    consoleErrorSpy.mockRestore()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    mockGetEventsByRange.mockResolvedValue([])
    mockGetFamilyMembers.mockResolvedValue([])
    mockGetCalendarMembers.mockResolvedValue([])
  })

  it('저장된 값이 없으면 전체 선택 상태(빈 배열)를 저장한다', async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    const saved = JSON.parse(localStorage.getItem('koko_calendar_filter_fam-1') ?? 'null') as string[] | null
    expect(saved).toEqual([])
  })

  it('저장된 필터 ID를 복원하고 localStorage에 저장한다', async () => {
    localStorage.setItem('koko_calendar_filter_fam-1', JSON.stringify(['cal-1']))

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    const saved = JSON.parse(localStorage.getItem('koko_calendar_filter_fam-1') ?? '[]') as string[]
    expect(saved).toEqual(['cal-1'])
  })

  it('더 이상 존재하지 않는 캘린더 ID는 필터링되고 유효 ID는 보존된다', async () => {
    localStorage.setItem('koko_calendar_filter_fam-1', JSON.stringify(['cal-1', 'cal-deleted']))

    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})

    const saved = JSON.parse(localStorage.getItem('koko_calendar_filter_fam-1') ?? '[]') as string[]
    expect(saved).toEqual(['cal-1'])
  })

  it('가족 전환 시 이전 가족의 필터가 새 가족 키에 저장되지 않는다', async () => {
    const familyACalendars = [{ id: 'cal-a', family_id: 'fam-a', created_by: 'user-1', name: 'A캘린더', color: '#f97316', created_at: '', updated_at: '' }]
    const familyBCalendars = [{ id: 'cal-b', family_id: 'fam-b', created_by: 'user-1', name: 'B캘린더', color: '#3b82f6', created_at: '', updated_at: '' }]

    localStorage.setItem('koko_calendar_filter_fam-a', JSON.stringify(['cal-a']))

    const { rerender } = render(
      <CalendarTab {...defaultProps} familyId="fam-a" calendars={familyACalendars} />
    )
    await act(async () => {})

    rerender(
      <CalendarTab {...defaultProps} familyId="fam-b" calendars={familyBCalendars} />
    )
    await act(async () => {})

    const savedB = JSON.parse(localStorage.getItem('koko_calendar_filter_fam-b') ?? 'null') as string[] | null
    expect(savedB).not.toContain('cal-a')
    expect(savedB).toEqual([])
  })
})

describe('CalendarTab — handleCalendarUpdate', () => {
  let consoleErrorSpy: jest.SpyInstance

  beforeAll(() => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterAll(() => {
    consoleErrorSpy.mockRestore()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetEventsByRange.mockResolvedValue([])
    mockGetFamilyMembers.mockResolvedValue([])
    mockGetCalendarMembers.mockResolvedValue([])
    mockUpdateCalendar.mockResolvedValue(undefined)
  })

  const openCalendarList = async () => {
    render(<CalendarTab {...defaultProps} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: '캘린더 리스트' }))
    await screen.findByTestId('calendar-list-sheet')
  }

  it('멤버 로드 실패 시 기본 정보만 원자적으로 수정한다', async () => {
    await openCalendarList()

    fireEvent.click(screen.getByTestId('list-save-null-members'))

    await waitFor(() => {
      expect(mockUpdateCalendar).toHaveBeenCalledWith(
        'cal-1',
        'user-1',
        { name: '가족', color: '#f97316' },
        null
      )
    })
  })

  it('기본 정보와 멤버를 한 번에 수정한다', async () => {
    await openCalendarList()

    fireEvent.click(screen.getByTestId('list-save-with-members'))

    await waitFor(() => {
      expect(mockUpdateCalendar).toHaveBeenCalledWith(
        'cal-1',
        'user-1',
        { name: '가족', color: '#f97316' },
        ['user-2']
      )
    })
  })

  it('원자적 수정 실패 시 CalendarTab 에러 배너를 표시한다', async () => {
    mockUpdateCalendar.mockRejectedValue(new Error('save failed'))

    await openCalendarList()
    fireEvent.click(screen.getByTestId('list-save-with-members'))

    await waitFor(() => {
      expect(mockUpdateCalendar).toHaveBeenCalled()
      expect(screen.getByText('캘린더를 저장하지 못했어요')).toBeInTheDocument()
    })
  })

  it('searchJumpRequest 수신 시 대상 월로 이동해 일정 상세를 열고, 다른 familyId 요청은 무시한다', async () => {
    const targetEvent = {
      id: 'evt-jump-1',
      family_id: 'fam-1',
      calendar_id: 'cal-1',
      created_by: 'user-1',
      title: '검색 점프 일정',
      description: null,
      start_at: '2027-03-15T09:00:00.000Z',
      end_at: '2027-03-15T10:00:00.000Z',
      is_all_day: false,
      is_cancelled: false,
      label_color: null,
      series_id: null,
      series_occurrence_date: null,
      created_at: '',
      updated_at: '',
    }
    mockGetEventsByRange.mockResolvedValue([targetEvent])

    const { rerender } = render(
      <CalendarTab
        {...defaultProps}
        searchJumpRequest={{ key: 1, familyId: 'other-family', year: 2027, month: 2, eventId: 'evt-jump-1' }}
      />
    )
    await act(async () => {})
    expect(screen.queryByTestId('event-detail-sheet')).not.toBeInTheDocument()

    rerender(
      <CalendarTab
        {...defaultProps}
        searchJumpRequest={{ key: 2, familyId: 'fam-1', year: 2027, month: 2, eventId: 'evt-jump-1' }}
      />
    )

    expect(await screen.findByText('2027년 3월')).toBeInTheDocument()
    const detail = await screen.findByTestId('event-detail-sheet')
    expect(detail).toHaveAttribute('data-event-id', 'evt-jump-1')
  })
})
