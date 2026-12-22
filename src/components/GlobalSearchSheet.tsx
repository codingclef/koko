'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Search, X } from 'lucide-react'
import { useModalFocus } from '@/hooks/useModalFocus'
import type { Calendar } from '@/lib/calendar'
import { resolveEventDisplayColor } from '@/lib/label-colors'
import { REMINDER_TIME_ZONE } from '@/lib/reminders'
import {
  searchFamilyContent,
  type EventSearchResult,
  type ReminderSearchResult,
} from '@/lib/search'

type SearchFilter = 'all' | 'events' | 'reminders'

interface Props {
  familyId: string
  calendars: Calendar[]
  onClose: () => void
  onSelectEvent: (event: EventSearchResult) => void
  onSelectReminder: (listId: string) => void
}

function formatSearchEventDate(startAt: string, isAllDay: boolean): string {
  const date = new Date(startAt)
  if (Number.isNaN(date.getTime())) return ''
  const dateStr = date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: REMINDER_TIME_ZONE,
  })
  if (isAllDay) return `${dateStr} · 종일`
  const timeStr = date.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: REMINDER_TIME_ZONE,
  })
  return `${dateStr} ${timeStr}`
}

export function GlobalSearchSheet({
  familyId,
  calendars,
  onClose,
  onSelectEvent,
  onSelectReminder,
}: Props) {
  const titleId = useId()
  const dialogRef = useModalFocus(onClose)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestSeqRef = useRef(0)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<SearchFilter>('all')
  const [searchState, setSearchState] = useState<{
    familyId: string
    query: string
    events: EventSearchResult[]
    reminders: ReminderSearchResult[]
    error: boolean
  } | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  const calendarMap = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar])),
    [calendars]
  )

  const trimmedQuery = query.trim()

  useEffect(() => {
    if (!trimmedQuery) {
      requestSeqRef.current += 1
      return
    }

    const requestId = ++requestSeqRef.current
    const timer = window.setTimeout(() => {
      searchFamilyContent(familyId, trimmedQuery)
        .then((result) => {
          if (requestSeqRef.current !== requestId) return
          setSearchState({
            familyId,
            query: trimmedQuery,
            events: result.events,
            reminders: result.reminders,
            error: false,
          })
        })
        .catch((err) => {
          if (requestSeqRef.current !== requestId) return
          console.error('[GlobalSearchSheet] search failed:', err)
          setSearchState({
            familyId,
            query: trimmedQuery,
            events: [],
            reminders: [],
            error: true,
          })
        })
    }, 250)

    return () => window.clearTimeout(timer)
  }, [familyId, trimmedQuery, retryCount])

  const settled =
    Boolean(trimmedQuery) &&
    searchState?.familyId === familyId &&
    searchState?.query === trimmedQuery
  const loading = Boolean(trimmedQuery) && !settled
  const events = settled ? searchState.events : []
  const reminders = settled ? searchState.reminders : []
  const error = settled ? searchState.error : false
  const hasSearched = settled
  const totalCount = events.length + reminders.length
  const showEventsSection = (filter === 'all' || filter === 'events') && events.length > 0
  const showRemindersSection = (filter === 'all' || filter === 'reminders') && reminders.length > 0
  const visibleCount =
    filter === 'all' ? totalCount : filter === 'events' ? events.length : reminders.length

  return (
    <div
      data-testid="global-search-backdrop"
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-stone-950/40 [&[inert]]:opacity-0"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="mx-auto flex h-[84dvh] w-full max-w-lg flex-col rounded-t-2xl border-t border-stone-200/80 bg-white pb-safe outline-none dark:border-stone-800 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="sr-only">일정 및 리마인더 통합 검색</h2>

        <div className="flex justify-center pt-3 pb-1">
          <div className="h-1 w-10 rounded-full bg-stone-200 dark:bg-stone-700" />
        </div>

        {/* 검색 입력 헤더 */}
        <div className="flex items-center gap-2 px-4 py-2">
          <div className="flex min-h-11 flex-1 items-center gap-2 rounded-2xl border border-stone-200 bg-stone-50 px-3 focus-within:border-accent-500 dark:border-stone-700 dark:bg-stone-800">
            <Search size={17} className="shrink-0 text-stone-500 dark:text-stone-400" aria-hidden="true" />
            <input
              ref={inputRef}
              data-autofocus
              type="search"
              value={query}
              onChange={(e) => {
                const next = e.target.value
                setQuery(next)
                if (!next.trim()) setSearchState(null)
              }}
              placeholder="일정 제목·메모, 리마인더 검색"
              aria-label="일정 및 리마인더 검색"
              className="min-w-0 flex-1 bg-transparent text-base text-stone-900 placeholder:text-stone-400 focus:outline-none dark:text-stone-100 dark:placeholder:text-stone-500 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => {
                  setQuery('')
                  setSearchState(null)
                  inputRef.current?.focus()
                }}
                className="grid size-7 shrink-0 place-items-center rounded-full bg-stone-200 text-stone-600 hover:bg-stone-300 dark:bg-stone-700 dark:text-stone-300 dark:hover:bg-stone-600"
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 shrink-0 rounded-xl px-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            닫기
          </button>
        </div>

        {/* 필터 칩 */}
        <div className="flex items-center gap-2 border-b border-stone-200/80 px-4 pt-1 pb-3 dark:border-stone-800">
          {(
            [
              { key: 'all', label: '전체', count: totalCount },
              { key: 'events', label: '일정', count: events.length },
              { key: 'reminders', label: '리마인더', count: reminders.length },
            ] as const
          ).map((tab) => {
            const active = filter === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.key)}
                className={`min-h-9 rounded-full px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700'
                }`}
              >
                {tab.label}
                {trimmedQuery && hasSearched && !error ? ` ${tab.count}` : ''}
              </button>
            )
          })}
        </div>

        {/* 결과 영역 */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {!trimmedQuery && (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <Search size={28} className="mb-3 text-stone-400 dark:text-stone-500" aria-hidden="true" />
              <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
                일정 제목·메모 또는 리마인더를 검색해 보세요
              </p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                결과를 누르면 해당 날짜나 리마인더 목록으로 바로 이동해요
              </p>
            </div>
          )}

          {trimmedQuery && loading && (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-stone-500 dark:text-stone-400">
              <div className="size-4 animate-spin rounded-full border-2 border-accent-300 border-t-accent-600" />
              검색 중…
            </div>
          )}

          {trimmedQuery && !loading && error && (
            <div role="alert" className="flex flex-col items-center justify-center py-12 text-center">
              <p className="text-sm font-medium text-red-700 dark:text-red-300">
                검색 결과를 불러오지 못했어요.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchState(null)
                  setRetryCount((c) => c + 1)
                }}
                className="mt-3 min-h-11 rounded-xl bg-stone-100 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700"
              >
                다시 시도
              </button>
            </div>
          )}

          {trimmedQuery && !loading && !error && hasSearched && visibleCount === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
                &lsquo;{trimmedQuery}&rsquo;에 대한 검색 결과가 없어요.
              </p>
            </div>
          )}

          {trimmedQuery && !loading && !error && (showEventsSection || showRemindersSection) && (
            <div className="space-y-6">
              {showEventsSection && (
                <section aria-label="일정 검색 결과">
                  <h3 className="mb-2 px-1 text-xs font-bold text-stone-500 dark:text-stone-400">
                    일정
                  </h3>
                  <div className="space-y-2">
                    {events.map((event) => {
                      const cal = event.calendar_id ? calendarMap.get(event.calendar_id) : null
                      const dotColor = resolveEventDisplayColor(event.label_color, cal?.color)
                      return (
                        <button
                          key={event.id}
                          type="button"
                          onClick={() => onSelectEvent(event)}
                          className="flex w-full items-start gap-3 rounded-2xl bg-stone-50 px-3.5 py-3 text-left transition-colors hover:bg-stone-100 dark:bg-stone-800/80 dark:hover:bg-stone-800"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-1.5 size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dotColor }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                {event.title}
                              </span>
                              {event.isRecurring && (
                                <span className="shrink-0 rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-bold text-accent-800 dark:bg-accent-950/80 dark:text-accent-300">
                                  반복
                                </span>
                              )}
                              {cal && (
                                <span className="ml-auto shrink-0 rounded-full bg-stone-200/80 px-2 py-0.5 text-[10px] font-medium text-stone-600 dark:bg-stone-700 dark:text-stone-300">
                                  {cal.name}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-stone-600 dark:text-stone-400">
                              {formatSearchEventDate(event.start_at, event.is_all_day)}
                            </p>
                            {event.description && (
                              <p className="mt-1 truncate text-xs text-stone-600 dark:text-stone-300">
                                {event.description}
                              </p>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )}

              {showRemindersSection && (
                <section aria-label="리마인더 검색 결과">
                  <h3 className="mb-2 px-1 text-xs font-bold text-stone-500 dark:text-stone-400">
                    리마인더
                  </h3>
                  <div className="space-y-2">
                    {reminders.map((reminder) => (
                      <button
                        key={reminder.listId}
                        type="button"
                        onClick={() => onSelectReminder(reminder.listId)}
                        className="flex w-full items-center gap-3 rounded-2xl bg-stone-50 px-3.5 py-3 text-left transition-colors hover:bg-stone-100 dark:bg-stone-800/80 dark:hover:bg-stone-800"
                      >
                        <span
                          aria-hidden="true"
                          className="grid size-7 shrink-0 place-items-center rounded-lg bg-stone-200 text-stone-700 dark:bg-stone-700 dark:text-stone-200"
                        >
                          <Check size={14} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                            {reminder.listName}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-stone-600 dark:text-stone-400">
                            {reminder.matchedItems.length > 0
                              ? `일치 항목 · ${reminder.matchedItems.slice(0, 3).join(', ')}`
                              : '목록 이름 일치'}
                          </p>
                        </div>
                        <ChevronRight size={16} className="shrink-0 text-stone-400 dark:text-stone-500" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
