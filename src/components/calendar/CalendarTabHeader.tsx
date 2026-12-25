'use client'

import type { RefObject } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, List, Plus, Search } from 'lucide-react'
import { CalendarFilter } from '@/components/calendar/CalendarFilter'
import type { Calendar } from '@/lib/calendar'

interface Props {
  year: number
  month: number
  showYearMonthPicker: boolean
  yearMonthButtonRef: RefObject<HTMLButtonElement | null>
  calendarContextReady: boolean
  calendars: Calendar[]
  calendarsLoading: boolean
  activeIds: Set<string>
  mutationError: string | null
  eventSyncWarning: string | null
  eventsLoading: boolean
  eventsError: unknown
  isOffline?: boolean
  onPrevMonth: () => void
  onNextMonth: () => void
  showTodayButton?: boolean
  onGoToToday?: () => void
  onOpenSearch?: () => void
  onToggleYearMonthPicker: () => void
  onAddEvent: () => void
  onToggleCalendar: (id: string) => void
  onAddCalendar: () => void
  onEditCalendar: (cal: Calendar) => void
  onOpenCalendarList: () => void
  onRetry: () => void
}

export function CalendarTabHeader({
  year,
  month,
  showYearMonthPicker,
  yearMonthButtonRef,
  calendarContextReady,
  calendars,
  calendarsLoading,
  activeIds,
  mutationError,
  eventSyncWarning,
  eventsLoading,
  eventsError,
  isOffline = false,
  onPrevMonth,
  onNextMonth,
  showTodayButton = false,
  onGoToToday,
  onOpenSearch,
  onToggleYearMonthPicker,
  onAddEvent,
  onToggleCalendar,
  onAddCalendar,
  onEditCalendar,
  onOpenCalendarList,
  onRetry,
}: Props) {
  return (
    <div
      data-testid="calendar-tab-header"
      className="px-3 pt-1.5 pb-1 shrink-0"
      style={{ marginTop: 'var(--ios-header-gap)' }}
    >
      <div className="mb-1 flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center">
          <button type="button" onClick={onPrevMonth} aria-label="이전 달" className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 sm:w-11 dark:text-stone-400 dark:hover:bg-stone-800">
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            ref={yearMonthButtonRef}
            onClick={onToggleYearMonthPicker}
            aria-haspopup="dialog"
            aria-expanded={showYearMonthPicker}
            className="flex min-h-11 items-center gap-0.5 whitespace-nowrap rounded-xl text-base font-bold text-stone-800 sm:text-lg dark:text-stone-100"
          >
            {year}년 {month + 1}월
            <ChevronDown
              size={15}
              className={`motion-safe:transition-transform ${showYearMonthPicker ? 'rotate-180' : ''}`}
            />
          </button>
          <button type="button" onClick={onNextMonth} aria-label="다음 달" className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 sm:w-11 dark:text-stone-400 dark:hover:bg-stone-800">
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {onOpenSearch && (
            <button
              type="button"
              aria-label="검색"
              onClick={onOpenSearch}
              disabled={!calendarContextReady || isOffline}
              className="grid h-11 w-9 shrink-0 place-items-center rounded-full text-stone-600 hover:bg-stone-100 disabled:opacity-40 sm:w-11 dark:text-stone-400 dark:hover:bg-stone-800"
            >
              <Search size={19} aria-hidden="true" />
            </button>
          )}
          {showTodayButton && onGoToToday && (
            <button
              type="button"
              aria-label="오늘로 이동"
              onClick={onGoToToday}
              className="flex min-h-11 shrink-0 items-center justify-center rounded-full border border-accent-300 bg-accent-50 px-2.5 text-xs font-semibold text-accent-700 hover:bg-accent-100 sm:px-3 dark:border-accent-700 dark:bg-accent-950/60 dark:text-accent-300 dark:hover:bg-accent-900/60"
            >
              오늘
            </button>
          )}
          <button
            type="button"
            aria-label="일정 추가"
            onClick={onAddEvent}
            disabled={!calendarContextReady || isOffline}
            title={isOffline ? '오프라인에서는 일정을 추가할 수 없어요' : undefined}
            className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-full bg-accent-700 px-2.5 text-xs font-semibold text-white hover:brightness-90 disabled:opacity-40 sm:px-3 dark:bg-accent-300 dark:text-stone-950 dark:hover:brightness-110"
          >
            <Plus size={16} />
            일정
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <CalendarFilter
            calendars={calendars}
            loading={calendarsLoading}
            activeIds={activeIds}
            onToggle={onToggleCalendar}
            onAdd={onAddCalendar}
            onEdit={onEditCalendar}
          />
        </div>
        <button
          onClick={onOpenCalendarList}
          disabled={!calendarContextReady || isOffline}
          className="grid h-8 w-9 shrink-0 place-items-center rounded-lg text-stone-600 hover:bg-stone-100 disabled:cursor-default disabled:opacity-40 dark:text-stone-400 dark:hover:bg-stone-800"
          aria-label="캘린더 리스트"
        >
          <List size={18} aria-hidden="true" />
        </button>
      </div>

      {mutationError && (
        <div role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">
          {mutationError}
        </div>
      )}

      {eventSyncWarning && (
        <div role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          {eventSyncWarning}
          <button onClick={onRetry} className="ml-2 font-semibold underline underline-offset-2">
            목록 새로고침
          </button>
        </div>
      )}

      {!eventsLoading && Boolean(eventsError) && (
        <div role="alert" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          이번 달 일정을 불러오지 못했어요.
          <button onClick={onRetry} className="ml-2 font-semibold underline underline-offset-2">
            다시 시도
          </button>
        </div>
      )}
    </div>
  )
}
