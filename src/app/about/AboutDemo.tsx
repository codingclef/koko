'use client'

import { useRef, useState, type KeyboardEvent } from 'react'
import { CalendarDays, Check, ListChecks, RotateCcw } from 'lucide-react'
import { aboutCopy, type AboutLocale } from './about-copy'
import {
  DEFAULT_SELECTED_DAY,
  INITIAL_CALENDAR_EVENTS,
  INITIAL_REMINDER_LISTS,
  QUICK_ADD_DINNER_EVENT,
  QUICK_ADD_RECYCLE_EVENT,
  SAMPLE_DAYS,
  type SampleCalendarEvent,
  type SampleCalendarFilter,
  type SampleEventTone,
  type SampleReminderGroup,
  type SampleReminderItem,
} from './about-sample-data'

export type AboutDemoView = 'calendar' | 'reminders'

const VIEWS: readonly AboutDemoView[] = ['calendar', 'reminders']
const CALENDAR_FILTERS: readonly SampleCalendarFilter[] = ['all', 'family', 'personal']
const REMINDER_GROUPS: readonly SampleReminderGroup[] = ['all', 'life', 'grocery']

const TONE_CHIP_CLASS: Record<SampleEventTone, string> = {
  orange: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-200',
  teal: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-200',
  sky: 'bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200',
  rose: 'bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-200',
}

const TONE_DOT_CLASS: Record<SampleEventTone, string> = {
  orange: 'bg-orange-500',
  teal: 'bg-teal-500',
  sky: 'bg-sky-500',
  rose: 'bg-rose-500',
}

function buildInitialReminderState(): Record<'grocery' | 'travel', SampleReminderItem[]> {
  return {
    grocery: INITIAL_REMINDER_LISTS[0].items.map((item) => ({ ...item })),
    travel: INITIAL_REMINDER_LISTS[1].items.map((item) => ({ ...item })),
  }
}

export function AboutDemo({
  locale,
  view,
  setView,
}: {
  locale: AboutLocale
  view: AboutDemoView
  setView: (next: AboutDemoView) => void
}) {
  const copy = aboutCopy[locale]
  const tabListRef = useRef<HTMLDivElement>(null)

  // Calendar demo state (in-memory only)
  const [calendarFilter, setCalendarFilter] = useState<SampleCalendarFilter>('all')
  const [selectedDay, setSelectedDay] = useState<number>(DEFAULT_SELECTED_DAY)
  const [addedDinner, setAddedDinner] = useState(false)
  const [addedRecycle, setAddedRecycle] = useState(false)

  // Reminder demo state (in-memory only)
  const [reminderGroup, setReminderGroup] = useState<SampleReminderGroup>('all')
  const [reminderItems, setReminderItems] = useState<Record<'grocery' | 'travel', SampleReminderItem[]>>(
    buildInitialReminderState,
  )
  const [addedExtra, setAddedExtra] = useState<Record<'grocery' | 'travel', boolean>>({
    grocery: false,
    travel: false,
  })

  const allEvents: SampleCalendarEvent[] = [
    ...INITIAL_CALENDAR_EVENTS,
    ...(addedDinner ? [QUICK_ADD_DINNER_EVENT] : []),
    ...(addedRecycle ? [QUICK_ADD_RECYCLE_EVENT] : []),
  ]

  const visibleEvents = allEvents.filter(
    (event) => calendarFilter === 'all' || event.scope === calendarFilter,
  )

  const selectedDayInfo = SAMPLE_DAYS.find((d) => d.day === selectedDay) ?? SAMPLE_DAYS[6]
  const selectedDayEvents = visibleEvents
    .filter((event) => event.day === selectedDay)
    .sort((a, b) => a.time.localeCompare(b.time))

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = VIEWS.indexOf(view)
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % VIEWS.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + VIEWS.length) % VIEWS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = VIEWS.length - 1
    if (nextIndex === null) return

    event.preventDefault()
    const nextView = VIEWS[nextIndex]
    setView(nextView)
    tabListRef.current?.querySelector<HTMLButtonElement>(`#about-${nextView}-tab`)?.focus()
  }

  const handleAddDinner = () => {
    if (addedDinner) return
    setAddedDinner(true)
    setCalendarFilter('all')
    setSelectedDay(QUICK_ADD_DINNER_EVENT.day)
  }

  const handleAddRecycle = () => {
    if (addedRecycle) return
    setAddedRecycle(true)
    setCalendarFilter('all')
    setSelectedDay(QUICK_ADD_RECYCLE_EVENT.day)
  }

  const handleResetCalendar = () => {
    setAddedDinner(false)
    setAddedRecycle(false)
    setCalendarFilter('all')
    setSelectedDay(DEFAULT_SELECTED_DAY)
  }

  const handleToggleReminderItem = (listId: 'grocery' | 'travel', itemId: string, mode: 'delete' | 'strikethrough') => {
    setReminderItems((prev) => {
      const current = prev[listId]
      const updated =
        mode === 'delete'
          ? current.filter((item) => item.id !== itemId)
          : current.map((item) => (item.id === itemId ? { ...item, checked: !item.checked } : item))
      return { ...prev, [listId]: updated }
    })
  }

  const handleAddReminderExtra = (listId: 'grocery' | 'travel') => {
    if (addedExtra[listId]) return
    const listDef = INITIAL_REMINDER_LISTS.find((l) => l.id === listId)
    if (!listDef) return
    setAddedExtra((prev) => ({ ...prev, [listId]: true }))
    setReminderItems((prev) => ({
      ...prev,
      [listId]: [...prev[listId], { ...listDef.extraItem }],
    }))
  }

  const handleResetReminders = () => {
    setReminderGroup('all')
    setReminderItems(buildInitialReminderState())
    setAddedExtra({ grocery: false, travel: false })
  }

  const visibleReminderLists = INITIAL_REMINDER_LISTS.filter(
    (list) => reminderGroup === 'all' || list.group === reminderGroup,
  )

  return (
    <section
      id="preview"
      aria-labelledby="about-demo-title"
      tabIndex={-1}
      className="relative rounded-2xl border border-stone-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-stone-900 sm:p-5"
    >
      <span id="reminders" className="sr-only" aria-hidden="true" />
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 id="about-demo-title" className="text-base font-bold text-stone-900 dark:text-stone-100">
          {copy.demoTitle}
        </h2>
        <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
          {copy.demoSampleNote}
        </span>
      </header>

      <div
        ref={tabListRef}
        role="tablist"
        aria-labelledby="about-demo-title"
        className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl bg-stone-100 p-1 dark:bg-stone-800/80"
      >
        {VIEWS.map((tab) => {
          const active = view === tab
          const Icon = tab === 'calendar' ? CalendarDays : ListChecks
          return (
            <button
              key={tab}
              id={`about-${tab}-tab`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`about-${tab}-panel`}
              tabIndex={active ? 0 : -1}
              onClick={() => setView(tab)}
              onKeyDown={handleTabKeyDown}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-bold transition-colors ${
                active
                  ? 'bg-white text-orange-600 shadow-xs dark:bg-stone-900 dark:text-orange-400'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{copy.tabs[tab]}</span>
            </button>
          )
        })}
      </div>

      {/* Calendar Panel */}
      <div
        id="about-calendar-panel"
        role="tabpanel"
        aria-labelledby="about-calendar-tab"
        hidden={view !== 'calendar'}
        tabIndex={0}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={copy.tabs.calendar}>
            {CALENDAR_FILTERS.map((filter) => {
              const active = calendarFilter === filter
              return (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCalendarFilter(filter)}
                  className={`min-h-9 rounded-full border px-3 text-xs font-bold transition-colors ${
                    active
                      ? 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300'
                      : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800/60 dark:text-stone-300'
                  }`}
                >
                  {copy.calendarFilters[filter]}
                </button>
              )
            })}
          </div>
          <span className="text-xs font-bold text-stone-800 tabular-nums dark:text-stone-200">
            {copy.calendarMonthLabel}
          </span>
        </div>

        <div className="mb-3 overflow-hidden rounded-xl border border-stone-200 dark:border-stone-800">
          <div className="grid grid-cols-7 border-b border-stone-200 bg-stone-50 dark:border-stone-800 dark:bg-stone-800/50">
            {copy.weekdays.map((dow, index) => (
              <div
                key={dow}
                className={`py-1.5 text-center text-[11px] font-bold ${
                  index === 0
                    ? 'text-red-600 dark:text-red-400'
                    : index === 6
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-stone-500 dark:text-stone-400'
                }`}
              >
                {dow}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {SAMPLE_DAYS.map((cell) => {
              const dayEvents = visibleEvents.filter((event) => event.day === cell.day)
              const selected = selectedDay === cell.day
              return (
                <button
                  key={cell.day}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${copy.calendarMonthLabel} ${cell.day}`}
                  onClick={() => setSelectedDay(cell.day)}
                  className={`flex min-h-[68px] flex-col items-stretch border-r border-stone-100 p-1 text-left transition-colors last:border-r-0 dark:border-stone-800/80 ${
                    selected
                      ? 'bg-orange-50/90 ring-2 ring-inset ring-orange-500 dark:bg-orange-500/10 dark:ring-orange-400'
                      : 'bg-white hover:bg-stone-50 dark:bg-stone-900 dark:hover:bg-stone-800/50'
                  }`}
                >
                  <div className="mb-1 flex items-baseline justify-between gap-0.5">
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        cell.isSunday
                          ? 'text-red-600 dark:text-red-400'
                          : cell.isSaturday
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-stone-800 dark:text-stone-200'
                      }`}
                    >
                      {cell.day}
                    </span>
                    {cell.holiday ? (
                      <span className="truncate text-[9px] font-semibold text-red-500 dark:text-red-400">
                        {cell.holiday[locale]}
                      </span>
                    ) : cell.lunar ? (
                      <span className="truncate text-[9px] text-stone-400 tabular-nums dark:text-stone-500">
                        {cell.lunar}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {dayEvents.slice(0, 3).map((event) => (
                      <span
                        key={event.id}
                        className={`truncate rounded px-1 py-0.5 text-[10px] font-bold leading-tight ${TONE_CHIP_CLASS[event.tone]}`}
                      >
                        {event.title[locale]}
                      </span>
                    ))}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-800 dark:bg-stone-950/60">
          <div className="mb-2 flex items-center justify-between gap-2">
            <strong className="text-xs font-bold text-stone-900 tabular-nums dark:text-stone-100">
              {copy.dayEventsHeading(
                selectedDayInfo.day,
                copy.weekdays[selectedDayInfo.dowIndex],
                selectedDayEvents.length,
              )}
            </strong>
            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
              {copy.dayHint}
            </span>
          </div>

          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={addedDinner}
              onClick={handleAddDinner}
              className="min-h-9 rounded-lg border border-orange-300 bg-orange-50 px-2.5 text-xs font-bold text-orange-700 transition-colors hover:bg-orange-100 disabled:cursor-default disabled:opacity-55 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"
            >
              {addedDinner ? copy.quickAddDinnerDone : copy.quickAddDinner}
            </button>
            <button
              type="button"
              disabled={addedRecycle}
              onClick={handleAddRecycle}
              className="min-h-9 rounded-lg border border-orange-300 bg-orange-50 px-2.5 text-xs font-bold text-orange-700 transition-colors hover:bg-orange-100 disabled:cursor-default disabled:opacity-55 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"
            >
              {addedRecycle ? copy.quickAddRecycleDone : copy.quickAddRecycle}
            </button>
            {(addedDinner || addedRecycle || calendarFilter !== 'all' || selectedDay !== DEFAULT_SELECTED_DAY) && (
              <button
                type="button"
                onClick={handleResetCalendar}
                className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.resetDemo}</span>
              </button>
            )}
          </div>

          {selectedDayEvents.length === 0 ? (
            <p className="border-t border-stone-200 pt-2.5 text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
              {copy.noDayEvents}
            </p>
          ) : (
            <ul className="divide-y divide-stone-200 border-t border-stone-200 dark:divide-stone-800 dark:border-stone-800">
              {selectedDayEvents.map((event) => (
                <li key={event.id} className="flex items-center gap-2 py-2 text-xs">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${TONE_DOT_CLASS[event.tone]}`}
                    aria-hidden="true"
                  />
                  <span className="font-bold text-stone-900 dark:text-stone-100">
                    {event.title[locale]}
                  </span>
                  <span className="text-stone-500 tabular-nums dark:text-stone-400">
                    {event.time}
                  </span>
                  <span className="ml-auto rounded-full bg-stone-200/70 px-2 py-0.5 text-[10px] font-bold text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    {event.recurring ? copy.recurringBadge[event.recurring] : copy.scopeLabels[event.scope]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Reminders Panel */}
      <div
        id="about-reminders-panel"
        role="tabpanel"
        aria-labelledby="about-reminders-tab"
        hidden={view !== 'reminders'}
        tabIndex={0}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={copy.tabs.reminders}>
            {REMINDER_GROUPS.map((group) => {
              const active = reminderGroup === group
              return (
                <button
                  key={group}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setReminderGroup(group)}
                  className={`min-h-9 rounded-full border px-3 text-xs font-bold transition-colors ${
                    active
                      ? 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300'
                      : 'border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800/60 dark:text-stone-300'
                  }`}
                >
                  {copy.reminderGroups[group]}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            onClick={handleResetReminders}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.resetDemo}</span>
          </button>
        </div>

        <p className="mb-3 text-xs text-stone-500 dark:text-stone-400">{copy.reminderHint}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          {visibleReminderLists.map((list) => {
            const items = reminderItems[list.id]
            return (
              <div
                key={list.id}
                className="flex flex-col rounded-xl border border-stone-200 bg-stone-50 p-3 dark:border-stone-800 dark:bg-stone-950/60"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <strong className="text-sm font-bold text-stone-900 dark:text-stone-100">
                    {list.title[locale]}
                  </strong>
                  <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                    {copy.reminderModes[list.mode]}
                  </span>
                </div>

                {items.length === 0 ? (
                  <p className="py-3 text-xs font-medium text-stone-500 dark:text-stone-400">
                    {copy.reminderEmpty}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleToggleReminderItem(list.id, item.id, list.mode)}
                          className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-white dark:hover:bg-stone-900"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              item.checked
                                ? 'border-orange-500 bg-orange-500 text-white'
                                : 'border-stone-300 bg-white dark:border-stone-600 dark:bg-stone-900'
                            }`}
                            aria-hidden="true"
                          >
                            {item.checked && <Check className="h-3 w-3" strokeWidth={3} />}
                          </span>
                          <span
                            className={
                              item.checked
                                ? 'text-stone-400 line-through dark:text-stone-500'
                                : 'font-medium text-stone-800 dark:text-stone-200'
                            }
                          >
                            {item.label[locale]}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  disabled={addedExtra[list.id]}
                  onClick={() => handleAddReminderExtra(list.id)}
                  className="mt-3 min-h-9 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-bold text-stone-700 transition-colors hover:bg-stone-100 disabled:cursor-default disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                >
                  {copy.reminderQuickAdd[list.id]}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
