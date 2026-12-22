'use client'

import dynamic from 'next/dynamic'

// Keep dynamic render loaders and idle preload loaders identical so first-open chunks are actually warmed.
const loadCalendarListSheet = () =>
  import('@/components/calendar/CalendarListSheet').then((mod) => mod.CalendarListSheet)
const loadDayEventsSheet = () =>
  import('@/components/calendar/DayEventsSheet').then((mod) => mod.DayEventsSheet)
const loadEventDetailSheet = () =>
  import('@/components/calendar/EventDetailSheet').then((mod) => mod.EventDetailSheet)
const loadEventFormModal = () =>
  import('@/components/calendar/EventFormModal').then((mod) => mod.EventFormModal)
const loadCalendarFormModal = () =>
  import('@/components/calendar/CalendarFormModal').then((mod) => mod.CalendarFormModal)
const loadYearMonthPickerSheet = () =>
  import('@/components/calendar/YearMonthPickerSheet').then((mod) => mod.YearMonthPickerSheet)
const loadRecurrenceScopeSheet = () =>
  import('@/components/calendar/RecurrenceScopeSheet').then((mod) => mod.RecurrenceScopeSheet)

export function CalendarOverlayFallback() {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/20 backdrop-blur-[1px]"
      role="status"
      aria-live="polite"
    >
      <div className="h-8 w-8 rounded-full border-2 border-white/80 border-t-accent-400 animate-spin" />
      <span className="sr-only">화면을 준비 중이에요</span>
    </div>
  )
}

export const CalendarListSheet = dynamic(loadCalendarListSheet, { loading: CalendarOverlayFallback })
export const DayEventsSheet = dynamic(loadDayEventsSheet, { loading: CalendarOverlayFallback })
export const EventDetailSheet = dynamic(loadEventDetailSheet, { loading: CalendarOverlayFallback })
export const EventFormModal = dynamic(loadEventFormModal, { loading: CalendarOverlayFallback })
export const CalendarFormModal = dynamic(loadCalendarFormModal, { loading: CalendarOverlayFallback })
export const YearMonthPickerSheet = dynamic(loadYearMonthPickerSheet, { loading: CalendarOverlayFallback })
export const RecurrenceScopeSheet = dynamic(loadRecurrenceScopeSheet, { loading: CalendarOverlayFallback })

export const calendarOverlayLoaders = [
  loadCalendarListSheet,
  loadDayEventsSheet,
  loadEventDetailSheet,
  loadEventFormModal,
  loadCalendarFormModal,
  loadYearMonthPickerSheet,
  loadRecurrenceScopeSheet,
]
