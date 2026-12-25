'use client'

import { useId } from 'react'
import { Plus, X } from 'lucide-react'
import { useModalFocus } from '@/hooks/useModalFocus'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import type { Calendar, CalendarEvent } from '@/lib/calendar'
import { resolveEventDisplayColor } from '@/lib/label-colors'
import { isEventOnDate } from '@/lib/calendar-grid'
import type { Holiday } from '@/types/holidays'

function formatHHMM(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatTimeRange(startAt: string, endAt: string | null, isAllDay: boolean): string {
  if (isAllDay) return '종일'
  const start = formatHHMM(startAt)
  if (!endAt) return start
  return `${start}~${formatHHMM(endAt)}`
}

function formatDate(date: Date): string {
  const days = ['일', '월', '화', '수', '목', '금', '토']
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${days[date.getDay()]})`
}

interface Props {
  date: Date
  events: CalendarEvent[]
  holidays?: Holiday[]
  calendars: Calendar[]
  onClose: () => void
  onSelectEvent: (event: CalendarEvent) => void
  onAddEvent: () => void
}

export function DayEventsSheet({ date, events, holidays = [], calendars, onClose, onSelectEvent, onAddEvent }: Props) {
  const { isOffline } = useOfflineMode()
  const calendarMap = new Map(calendars.map((c) => [c.id, c]))
  const titleId = useId()
  const dialogRef = useModalFocus(onClose)

  const dayEvents = events.filter((e) => isEventOnDate(e, date))
  const dateKey = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
  const dayHolidays = holidays.filter((holiday) => holiday.date === dateKey)
  const holidayTitleId = `${titleId}-holidays`

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end bg-stone-950/30 [&[inert]]:opacity-0" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg mx-auto bg-white dark:bg-stone-900 rounded-t-2xl max-h-[60dvh] flex flex-col pb-safe outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 핸들 */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-stone-200 dark:bg-stone-700" />
        </div>

        {/* 헤더 */}
        <div className="flex items-center justify-between gap-1 px-4 py-1.5">
          <h3 id={titleId} className="font-bold text-stone-800 dark:text-stone-100">{formatDate(date)}</h3>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="이 날짜에 일정 추가"
              onClick={onAddEvent}
              disabled={isOffline}
              className="flex min-h-11 items-center gap-1 px-3 rounded-xl text-accent-700 dark:text-accent-300 text-xs font-semibold hover:bg-accent-50 disabled:opacity-40 dark:hover:bg-accent-950/60 transition-colors"
            >
              <Plus size={13} />
              일정 추가
            </button>
            <button type="button" aria-label="하루 일정 닫기" onClick={onClose} className="grid size-11 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 일정 목록 */}
        <div className="overflow-y-auto flex-1 px-4 pb-4">
          {dayHolidays.length > 0 && (
            <section aria-labelledby={holidayTitleId} className={dayEvents.length > 0 ? 'mb-3' : undefined}>
              <h4 id={holidayTitleId} className="mb-1.5 text-xs font-semibold text-stone-600 dark:text-stone-400">공휴일</h4>
              <ul role="list" className="space-y-1.5">
                {dayHolidays.map((holiday) => (
                  <li
                    key={`${holiday.countryCode}-${holiday.localName}`}
                    lang={holiday.countryCode === 'JP' ? 'ja' : holiday.countryCode === 'KR' ? 'ko' : undefined}
                    className="whitespace-normal [overflow-wrap:anywhere] rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-950 dark:bg-red-950/40 dark:text-red-100"
                  >
                    {holiday.localName}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {dayEvents.length === 0 && dayHolidays.length === 0 && (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <p className="text-stone-600 dark:text-stone-400 text-sm">이날은 일정이 없어요.</p>
            </div>
          )}
          {dayEvents.length > 0 && (
            <div className="space-y-2">
              {dayEvents.map((evt) => {
                const cal = evt.calendar_id ? calendarMap.get(evt.calendar_id) : null
                return (
                  <button
                    key={evt.id}
                    type="button"
                    onClick={() => onSelectEvent(evt)}
                    className="w-full flex items-center gap-3 p-3 rounded-xl bg-stone-50 dark:bg-stone-800 hover:bg-stone-100 dark:hover:bg-stone-700 text-left transition-colors"
                  >
                    <div
                      className="w-1 self-stretch rounded-full shrink-0"
                      style={{ backgroundColor: resolveEventDisplayColor(evt.label_color, cal?.color) ?? 'var(--color-stone-400)' }}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-stone-800 dark:text-stone-100 truncate">
                        {evt.title}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5 tabular-nums">
                        {formatTimeRange(evt.start_at, evt.end_at, evt.is_all_day)}
                        {cal && <span className="ml-2">{cal.name}</span>}
                      </p>
                      {evt.description && (
                        <p className="text-xs text-stone-600 dark:text-stone-400 mt-1 line-clamp-2 leading-relaxed">
                          {evt.description}
                        </p>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
