'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSwipe } from '@/hooks/useSwipe'
import { CalendarX2, ChevronDown, ChevronLeft, ChevronRight, List, Plus } from 'lucide-react'
import { useHolidays } from '@/hooks/useHolidays'
import { useModalFocus } from '@/hooks/useModalFocus'
import type { UserPreferences } from '@/lib/preferences'
import { registerEventAlarmPush } from '@/lib/push'
import type { AuthState } from '@/types/tabs'
import {
  getEventsByRange,
  createCalendar,
  updateCalendar,
  deleteCalendar,
  getCalendarMembers,
  getFamilyMembers,
  getReminders,
  getFollowingRecurrence,
  moveEventToDate,
  type CalendarEvent,
  type FamilyMember,
} from '@/lib/calendar'
import { getCalendarGridRange } from '@/lib/calendar-grid'
import { CalendarFilter } from '@/components/calendar/CalendarFilter'
import { CalendarGrid } from '@/components/calendar/CalendarGrid'
import type { RecurrenceScope } from '@/types/recurrence'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import type { FollowingEditIntent, FollowingRuleSnapshot } from '@/lib/following-edit'
import { postJsonWithAuth, patchJsonWithAuth, deleteWithAuth } from '@/lib/api-client'
import type { Calendar } from '@/lib/calendar'
import { scheduleIdleWork } from '@/lib/idle-work'
import {
  getUserCalendarPreferences,
  upsertUserCalendarLabelColor,
} from '@/lib/calendar-label-preferences'
import { queueLabelPreferenceWrite } from '@/lib/label-preference-writes'

interface Props extends AuthState {
  preferences: UserPreferences | null
  updatePreferences: (updates: Partial<Omit<UserPreferences, 'user_id' | 'created_at' | 'updated_at'>>) => Promise<void>
  calendars: Calendar[]
  calendarsLoading: boolean
  calendarsError: unknown
  reloadCalendars: () => Promise<unknown>
}

const MAX_EVENT_RANGE_CACHE = 12

type FamilyMembersStatus = 'idle' | 'loading' | 'ready' | 'error'

interface FamilyMembersState {
  familyId: string | null
  members: FamilyMember[]
  status: FamilyMembersStatus
}

interface EventRangeRequest {
  promise: Promise<CalendarEvent[]>
  isCurrent: () => boolean
}

interface RecurringEventCreateResult {
  seriesId: string
  eventCount: number
}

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

function CalendarOverlayFallback() {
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

const CalendarListSheet = dynamic(loadCalendarListSheet, { loading: CalendarOverlayFallback })
const DayEventsSheet = dynamic(loadDayEventsSheet, { loading: CalendarOverlayFallback })
const EventDetailSheet = dynamic(loadEventDetailSheet, { loading: CalendarOverlayFallback })
const EventFormModal = dynamic(loadEventFormModal, { loading: CalendarOverlayFallback })
const CalendarFormModal = dynamic(loadCalendarFormModal, { loading: CalendarOverlayFallback })
const YearMonthPickerSheet = dynamic(loadYearMonthPickerSheet, { loading: CalendarOverlayFallback })
const RecurrenceScopeSheet = dynamic(loadRecurrenceScopeSheet, { loading: CalendarOverlayFallback })

const calendarOverlayLoaders = [
  loadCalendarListSheet,
  loadDayEventsSheet,
  loadEventDetailSheet,
  loadEventFormModal,
  loadCalendarFormModal,
  loadYearMonthPickerSheet,
  loadRecurrenceScopeSheet,
]

function getVisibleEventRange(familyId: string, year: number, month: number) {
  const { start, endExclusive } = getCalendarGridRange(year, month)
  return {
    key: `${familyId}:${start.toISOString()}:${endExclusive.toISOString()}`,
    start,
    endExclusive,
  }
}

function isEventInRange(event: CalendarEvent, start: Date, endExclusive: Date) {
  const eventStart = new Date(event.start_at)
  if (eventStart >= endExclusive) return false
  if (eventStart >= start) return true
  if (!event.is_all_day || !event.end_at) return false
  return new Date(event.end_at) >= start
}

function calendarFilterKey(familyId: string) {
  return `koko_calendar_filter_${familyId}`
}

function readStoredFilter(familyId: string): Set<string> | null {
  try {
    const raw = localStorage.getItem(calendarFilterKey(familyId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return new Set(parsed as string[])
  } catch {
    return null
  }
}

function saveStoredFilter(familyId: string, ids: Set<string>) {
  try {
    localStorage.setItem(calendarFilterKey(familyId), JSON.stringify([...ids]))
  } catch {}
}

function getUtcTimePart(isoString: string | null) {
  return isoString ? new Date(isoString).toISOString().slice(11, 19) : null
}

export function CalendarTab({
  preferences,
  updatePreferences,
  user,
  familyId,
  calendars,
  calendarsLoading,
  calendarsError,
  reloadCalendars,
}: Props) {
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())

  const holidays = useHolidays(year, month, preferences?.holiday_countries ?? [])
  const calendarContextReady = !calendarsLoading && !calendarsError
  const [activeIds, setActiveIds] = useState<Set<string>>(new Set())

  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null)
  const [editingEvent, setEditingEvent] = useState<{ event?: CalendarEvent; date?: Date } | null>(null)
  const [calendarForm, setCalendarForm] = useState<{ calendar?: Calendar } | null>(null)

  const [calendarMemberIds, setCalendarMemberIds] = useState<string[]>([])
  const [showCalendarList, setShowCalendarList] = useState(false)
  const [familyMembersRefreshUnavailable, setFamilyMembersRefreshUnavailable] = useState(false)
  const [showYearMonthPicker, setShowYearMonthPicker] = useState(false)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [eventSyncWarning, setEventSyncWarning] = useState<string | null>(null)
  const [movingEventId, setMovingEventId] = useState<string | null>(null)
  const [seriesScopeTarget, setSeriesScopeTarget] = useState<{ event: CalendarEvent; mode: 'edit' | 'delete' } | null>(null)
  const [savedLabelColor, setSavedLabelColor] = useState<string | null>()
  const [calendarLabelColors, setCalendarLabelColors] = useState<Record<string, string | null>>({})

  const containerRef = useRef<HTMLDivElement>(null)
  const yearMonthButtonRef = useRef<HTMLButtonElement>(null)
  const filterInitializedForRef = useRef<string | null>(null)

  const [slideKey, setSlideKey] = useState(0)
  const [slideDir, setSlideDir] = useState<'left' | 'right' | null>(null)
  const [preparingCalendarForm, setPreparingCalendarForm] = useState(false)

  const isModalOpen = selectedDate !== null ||
    selectedEvent !== null ||
    editingEvent !== null ||
    calendarForm !== null ||
    preparingCalendarForm ||
    showYearMonthPicker ||
    showCalendarList ||
    seriesScopeTarget !== null

  const familyMembersCacheRef = useRef(new Map<string, FamilyMember[]>())
  const familyMembersRequestsRef = useRef(new Map<string, Promise<FamilyMember[]>>())
  const familyMembersReadGenerationRef = useRef(0)
  const [familyMembersState, setFamilyMembersState] = useState<FamilyMembersState>(() => ({
    familyId: familyId ?? null,
    members: [],
    status: familyId ? 'idle' : 'ready',
  }))

  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(true)
  const [eventsError, setEventsError] = useState<unknown>(null)
  const eventRangeCacheRef = useRef(new Map<string, CalendarEvent[]>())
  const eventRangeRequestsRef = useRef(new Map<string, EventRangeRequest>())
  const eventRangeRequestSeqRef = useRef(new Map<string, number>())
  const familyEventGenerationRef = useRef(new Map<string, number>())
  const currentFamilyIdRef = useRef<string | null>(familyId ?? null)
  const currentUserIdRef = useRef<string | null>(user?.id ?? null)
  const eventAlarmScopeRef = useRef<{ userId: string; familyId: string; controller: AbortController } | null>(null)
  const calendarLabelPreferencesUserIdRef = useRef<string | null>(null)
  const calendarLabelPreferencesRequestRef = useRef<{
    userId: string
    promise: Promise<void>
  } | null>(null)
  const eventSaveRequestSeqRef = useRef(0)
  const eventMoveRequestSeqRef = useRef(0)
  const calendarOpenRequestSeqRef = useRef(0)
  const familyMemberVerificationSeqRef = useRef(0)
  const eventDragGestureRef = useRef(false)
  const eventDragResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previousFamilyIdRef = useRef<string | null>(familyId ?? null)
  const visibleEventRangeKeyRef = useRef<string | null>(
    familyId ? getVisibleEventRange(familyId, year, month).key : null
  )
  currentFamilyIdRef.current = familyId ?? null
  currentUserIdRef.current = user?.id ?? null

  const closeCalendarEditors = useCallback(() => {
    calendarOpenRequestSeqRef.current += 1
    setPreparingCalendarForm(false)
    setShowCalendarList(false)
    setCalendarForm(null)
  }, [])

  useLayoutEffect(() => {
    if (calendarsError) closeCalendarEditors()
  }, [calendarsError, closeCalendarEditors])

  // The calendar's scope outlives one edit form, but not an identity/family change.
  useLayoutEffect(() => {
    if (!user?.id || !familyId) return
    const controller = new AbortController()
    eventAlarmScopeRef.current = { userId: user.id, familyId, controller }
    return () => {
      controller.abort()
      eventAlarmScopeRef.current = null
    }
  }, [user?.id, familyId])

  const enableEventAlarmPush = async (expectedUserId: string, expectedFamilyId: string) => {
    const scope = eventAlarmScopeRef.current
    if (!scope || scope.userId !== expectedUserId || scope.familyId !== expectedFamilyId) return
    await registerEventAlarmPush(expectedUserId, scope.controller.signal)
  }

  useEffect(() => {
    calendarLabelPreferencesUserIdRef.current = null
    setCalendarLabelColors({})
    setSavedLabelColor(undefined)
    return () => {
      eventSaveRequestSeqRef.current += 1
      calendarLabelPreferencesRequestRef.current = null
    }
  }, [user?.id, familyId])

  useEffect(() => {
    const nextFamilyId = familyId ?? null
    currentFamilyIdRef.current = nextFamilyId
    eventSaveRequestSeqRef.current += 1
    eventMoveRequestSeqRef.current += 1
    calendarOpenRequestSeqRef.current += 1
    eventDragGestureRef.current = false
    setMovingEventId(null)
    setShowCalendarList(false)
    setCalendarForm(null)
    setFamilyMembersRefreshUnavailable(false)
    setCalendarMemberIds([])
    setPreparingCalendarForm(false)
    setEventSyncWarning(null)

    if (!nextFamilyId) {
      setFamilyMembersState({
        familyId: null,
        members: [],
        status: 'ready',
      })
      return
    }

    const cachedMembers = familyMembersCacheRef.current.get(nextFamilyId)
    setFamilyMembersState({
      familyId: nextFamilyId,
      members: cachedMembers ?? [],
      status: cachedMembers ? 'ready' : 'idle',
    })
  }, [familyId])

  useEffect(() => () => {
    if (eventDragResetTimerRef.current) clearTimeout(eventDragResetTimerRef.current)
  }, [])

  const isCurrentCalendarOpenRequest = useCallback((requestFamilyId: string, requestSeq: number) => (
    currentFamilyIdRef.current === requestFamilyId &&
    calendarOpenRequestSeqRef.current === requestSeq
  ), [])

  const loadCalendarLabelPreferences = useCallback(async () => {
    const targetUserId = user?.id
    if (!targetUserId) return
    if (calendarLabelPreferencesUserIdRef.current === targetUserId) return

    const inFlight = calendarLabelPreferencesRequestRef.current
    if (inFlight?.userId === targetUserId) return inFlight.promise

    const request = getUserCalendarPreferences(targetUserId)
      .then((preferences) => {
        if (calendarLabelPreferencesRequestRef.current?.promise !== request) return
        const loadedColors = Object.fromEntries(
          preferences.map((preference) => [
            preference.calendar_id,
            preference.last_label_color,
          ])
        )
        // A save may finish while this initial read is in flight.
        setCalendarLabelColors((current) => ({ ...loadedColors, ...current }))
        calendarLabelPreferencesUserIdRef.current = targetUserId
      })
      .finally(() => {
        if (calendarLabelPreferencesRequestRef.current?.promise === request) {
          calendarLabelPreferencesRequestRef.current = null
        }
      })

    calendarLabelPreferencesRequestRef.current = {
      userId: targetUserId,
      promise: request,
    }
    return request
  }, [user?.id])

  const rememberLabelColor = (calendarId: string | null, color: string | null) => {
    if (!user) return

    const ownerId = user.id
    const reportWriteFailure = (error: unknown) => {
      // Keep the last successfully saved event's color in this screen.
      console.error('[CalendarTab] save label preference failed:', error)
    }

    if (calendarId) {
      setCalendarLabelColors((current) => ({ ...current, [calendarId]: color }))
      void queueLabelPreferenceWrite(ownerId, calendarId, () =>
        upsertUserCalendarLabelColor(ownerId, calendarId, color)
      ).catch(reportWriteFailure)
    }
    // A calendar-specific "use calendar color" must not clear the account fallback.
    if (color !== null || !calendarId) {
      setSavedLabelColor(color)
      void updatePreferences({ last_label_color: color }).catch(reportWriteFailure)
    }
  }

  const loadFamilyMembers = useCallback(async ({
    force = false,
    silent = false,
    requireFresh = false,
  }: {
    force?: boolean
    // silent is only for background preload/refresh paths; user-initiated opens must surface failures.
    silent?: boolean
    requireFresh?: boolean
  } = {}) => {
    if (!familyId) return []

    const targetFamilyId = familyId
    // Access retries cannot reuse a read that started before access became uncertain.
    const generation = requireFresh ? ++familyMembersReadGenerationRef.current : familyMembersReadGenerationRef.current
    const isCurrent = () => generation === familyMembersReadGenerationRef.current
    const inFlight = requireFresh ? undefined : familyMembersRequestsRef.current.get(targetFamilyId)
    if (inFlight) {
      if (!silent) {
        setFamilyMembersState((prev) => (
          prev.familyId === targetFamilyId
            ? { ...prev, status: 'loading' }
            : prev
        ))
      }
      try {
        return await inFlight
      } catch (error) {
        if (!silent && isCurrent()) {
          setFamilyMembersState((prev) => (
            prev.familyId === targetFamilyId
              ? { ...prev, status: 'error' }
              : prev
          ))
        }
        throw error
      }
    }

    if (!force && !requireFresh) {
      const cachedMembers = familyMembersCacheRef.current.get(targetFamilyId)
      if (cachedMembers) {
        setFamilyMembersState({
          familyId: targetFamilyId,
          members: cachedMembers,
          status: 'ready',
        })
        return cachedMembers
      }
    }

    if (!silent) {
      setFamilyMembersState((prev) => (
        prev.familyId === targetFamilyId
          ? { ...prev, status: 'loading' }
          : { familyId: targetFamilyId, members: [], status: 'loading' }
      ))
    }

    const request = getFamilyMembers(targetFamilyId)
      .then((members) => {
        if (!isCurrent()) return members
        familyMembersRequestsRef.current.delete(targetFamilyId)
        familyMembersCacheRef.current.set(targetFamilyId, members)
        setFamilyMembersState((prev) => (
          prev.familyId === targetFamilyId
            ? { familyId: targetFamilyId, members, status: 'ready' }
            : prev
        ))
        return members
      })
      .catch((error) => {
        if (!isCurrent()) throw error
        familyMembersRequestsRef.current.delete(targetFamilyId)
        console.error('[CalendarTab] getFamilyMembers failed:', error)
        if (!silent) {
          setFamilyMembersState((prev) => (
            prev.familyId === targetFamilyId
              ? { ...prev, status: 'error' }
              : prev
          ))
        }
        throw error
      })

    familyMembersRequestsRef.current.set(targetFamilyId, request)
    return request
  }, [familyId])

  const familyMembers = familyMembersState.familyId === familyId
    ? familyMembersState.members
    : []
  const familyMembersReady = !familyId ||
    (familyMembersState.familyId === familyId && familyMembersState.status === 'ready')

  const storeEventRange = useCallback((key: string, nextEvents: CalendarEvent[]) => {
    const cache = eventRangeCacheRef.current
    if (cache.has(key)) cache.delete(key)
    cache.set(key, nextEvents)

    while (cache.size > MAX_EVENT_RANGE_CACHE) {
      const oldestKey = cache.keys().next().value
      if (!oldestKey) break
      cache.delete(oldestKey)
    }
  }, [])

  const clearFamilyEventRangeCache = useCallback((targetFamilyId: string) => {
    const prefix = `${targetFamilyId}:`
    familyEventGenerationRef.current.set(
      targetFamilyId,
      (familyEventGenerationRef.current.get(targetFamilyId) ?? 0) + 1
    )

    for (const key of eventRangeCacheRef.current.keys()) {
      if (key.startsWith(prefix)) eventRangeCacheRef.current.delete(key)
    }

    for (const key of eventRangeRequestsRef.current.keys()) {
      if (key.startsWith(prefix)) eventRangeRequestsRef.current.delete(key)
    }
  }, [])

  const getEventRangeRequest = useCallback((
    targetFamilyId: string,
    targetYear: number,
    targetMonth: number,
    options: { force?: boolean } = {}
  ): EventRangeRequest => {
    const { key, start, endExclusive } = getVisibleEventRange(
      targetFamilyId,
      targetYear,
      targetMonth
    )

    if (!options.force) {
      const inFlight = eventRangeRequestsRef.current.get(key)
      if (inFlight) return inFlight
    }

    const familyGeneration = familyEventGenerationRef.current.get(targetFamilyId) ?? 0
    const requestSeq = (eventRangeRequestSeqRef.current.get(key) ?? 0) + 1
    eventRangeRequestSeqRef.current.set(key, requestSeq)

    const request: EventRangeRequest = {
      promise: Promise.resolve([]),
      isCurrent: () => (
        (familyEventGenerationRef.current.get(targetFamilyId) ?? 0) === familyGeneration &&
        eventRangeRequestSeqRef.current.get(key) === requestSeq
      ),
    }

    request.promise = getEventsByRange(targetFamilyId, start, endExclusive)
      .then((nextEvents) => {
        if (request.isCurrent()) storeEventRange(key, nextEvents)
        return nextEvents
      })
      .finally(() => {
        if (eventRangeRequestsRef.current.get(key) === request) {
          eventRangeRequestsRef.current.delete(key)
        }
      })

    eventRangeRequestsRef.current.set(key, request)
    return request
  }, [storeEventRange])

  const loadVisibleEvents = useCallback(async ({
    targetFamilyId,
    targetYear,
    targetMonth,
    force = false,
    silent = false,
    throwOnError = false,
    preserveEventsOnError = false,
    reportError = true,
  }: {
    targetFamilyId: string
    targetYear: number
    targetMonth: number
    force?: boolean
    silent?: boolean
    throwOnError?: boolean
    preserveEventsOnError?: boolean
    reportError?: boolean
  }) => {
    const { key } = getVisibleEventRange(targetFamilyId, targetYear, targetMonth)
    const cached = !force ? eventRangeCacheRef.current.get(key) : undefined
    const isVisibleRange = () => visibleEventRangeKeyRef.current === key
    const applyRangeState = (nextEvents: CalendarEvent[], nextError: unknown = null) => {
      if (!isVisibleRange()) return
      setEvents(nextEvents)
      setEventsError(nextError)
      setEventsLoading(false)
    }

    if (cached) {
      applyRangeState(cached)
      return cached
    }

    if (!silent && isVisibleRange()) {
      setEvents([])
      setEventsLoading(true)
    }
    if (reportError && isVisibleRange()) setEventsError(null)

    const request = getEventRangeRequest(targetFamilyId, targetYear, targetMonth, { force })

    try {
      const nextEvents = await request.promise
      if (request.isCurrent()) applyRangeState(nextEvents)
      return nextEvents
    } catch (error) {
      console.error('[CalendarTab] loadEvents failed:', error)
      if (request.isCurrent() && isVisibleRange()) {
        if (!preserveEventsOnError) setEvents([])
        if (reportError) setEventsError(error)
        setEventsLoading(false)
      }
      if (throwOnError) throw error
      return []
    }
  }, [getEventRangeRequest])

  useEffect(() => {
    if (!familyId || calendars.length === 0) return
    if (filterInitializedForRef.current === familyId) return

    const stored = readStoredFilter(familyId)
    const calendarIdSet = new Set(calendars.map((c) => c.id))
    const validIds = stored
      ? new Set([...stored].filter((id) => calendarIdSet.has(id)))
      : new Set<string>()
    const targetFamilyId = familyId

    queueMicrotask(() => {
      filterInitializedForRef.current = targetFamilyId
      setActiveIds(validIds)
    })
  }, [familyId, calendars])

  useEffect(() => {
    if (!familyId || filterInitializedForRef.current !== familyId) return
    saveStoredFilter(familyId, activeIds)
  }, [familyId, activeIds])

  useEffect(() => {
    visibleEventRangeKeyRef.current = familyId
      ? getVisibleEventRange(familyId, year, month).key
      : null

    if (!familyId) {
      queueMicrotask(() => {
        setEvents([])
        setEventsError(null)
        setEventsLoading(false)
      })
      previousFamilyIdRef.current = null
      return
    }

    const familyChanged = previousFamilyIdRef.current !== familyId
    previousFamilyIdRef.current = familyId

    if (familyChanged) {
      queueMicrotask(() => {
        setEvents([])
        setEventsError(null)
        setEventsLoading(true)
      })
    }

    queueMicrotask(() => {
      void loadVisibleEvents({
        targetFamilyId: familyId,
        targetYear: year,
        targetMonth: month,
      })
    })
  }, [familyId, year, month, loadVisibleEvents])

  useEffect(() => {
    if (!familyId) return

    const cancelOverlayPreload = scheduleIdleWork(() => {
      void Promise.allSettled(calendarOverlayLoaders.map((loadOverlay) => loadOverlay()))
    }, 'high')
    const cancelMemberPreload = scheduleIdleWork(() => {
      void loadFamilyMembers({ silent: true }).catch(() => {})
    })
    const cancelLabelPreferencePreload = scheduleIdleWork(() => {
      void loadCalendarLabelPreferences().catch((error) => {
        console.error('[CalendarTab] preload calendar label preferences failed:', error)
      })
    })

    return () => {
      cancelOverlayPreload()
      cancelMemberPreload()
      cancelLabelPreferencePreload()
    }
  }, [familyId, loadCalendarLabelPreferences, loadFamilyMembers])

  const filteredEvents = useMemo(
    () => events.filter((e) => activeIds.size === 0 || !e.calendar_id || activeIds.has(e.calendar_id)),
    [events, activeIds]
  )

  const reloadEvents = useCallback(async () => {
    if (!familyId) return
    await loadVisibleEvents({
      targetFamilyId: familyId,
      targetYear: year,
      targetMonth: month,
      force: true,
      throwOnError: true,
    })
  }, [familyId, year, month, loadVisibleEvents])

  const refreshEvents = useCallback(async () => {
    if (!familyId) return
    clearFamilyEventRangeCache(familyId)
    await loadVisibleEvents({
      targetFamilyId: familyId,
      targetYear: year,
      targetMonth: month,
      force: true,
      silent: true,
    })
  }, [clearFamilyEventRangeCache, familyId, year, month, loadVisibleEvents])

  const reconcileEventsAfterSave = useCallback(async ({
    targetFamilyId,
    targetYear,
    targetMonth,
  }: {
    targetFamilyId: string
    targetYear: number
    targetMonth: number
  }) => {
    clearFamilyEventRangeCache(targetFamilyId)
    await loadVisibleEvents({
      targetFamilyId,
      targetYear,
      targetMonth,
      force: true,
      silent: true,
      throwOnError: true,
      preserveEventsOnError: true,
      reportError: false,
    })
  }, [clearFamilyEventRangeCache, loadVisibleEvents])

  const validateFamilyMembersRefresh = useCallback((
    result: PromiseSettledResult<FamilyMember[]>,
    verification: number,
    recovering = false,
  ) => {
    const actorId = user?.id
    if (verification !== familyMemberVerificationSeqRef.current || !actorId || !familyId
      || currentFamilyIdRef.current !== familyId || currentUserIdRef.current !== actorId) return
    if (result.status === 'fulfilled' && result.value.some((member) => member.user_id === actorId)) {
      // Only an explicit retry of both reads can clear a prior access doubt.
      if (recovering) setFamilyMembersRefreshUnavailable(false)
      return
    }
    familyMembersCacheRef.current.delete(familyId)
    setFamilyMembersState({ familyId, members: [], status: 'error' })
    closeCalendarEditors()
    setFamilyMembersRefreshUnavailable(true)
  }, [closeCalendarEditors, familyId, user?.id])

  const reloadCalendarContext = useCallback(async (verifyMembership = false) => {
    const verification = verifyMembership ? ++familyMemberVerificationSeqRef.current : null
    const calendarsRead = reloadCalendars()
    const membersRead = loadFamilyMembers({ force: true, silent: true })
    const checkedMembersRead = verification === null ? membersRead : membersRead.then(
      (value) => validateFamilyMembersRefresh({ status: 'fulfilled', value }, verification),
      (reason: unknown) => validateFamilyMembersRefresh({ status: 'rejected', reason }, verification),
    )
    await Promise.allSettled([calendarsRead, checkedMembersRead])
  }, [reloadCalendars, loadFamilyMembers, validateFamilyMembersRefresh])

  const channelName = familyId ? `family_events_${familyId}` : null
  const broadcast = useRealtimeSync(channelName, refreshEvents)

  const prevMonth = () => {
    setSlideDir('right')
    setSlideKey((k) => k + 1)
    if (month === 0) { setYear((y) => y - 1); setMonth(11) }
    else setMonth((m) => m - 1)
    setSelectedDate(null)
  }

  const nextMonth = () => {
    setSlideDir('left')
    setSlideKey((k) => k + 1)
    if (month === 11) { setYear((y) => y + 1); setMonth(0) }
    else setMonth((m) => m + 1)
    setSelectedDate(null)
  }

  const closeYearMonthPicker = () => setShowYearMonthPicker(false)

  const handleYearMonthConfirm = (nextYear: number, nextMonth: number) => {
    setShowYearMonthPicker(false)
    if (nextYear === year && nextMonth === month) return
    setSlideKey((k) => k + 1)
    setSlideDir(null)
    setYear(nextYear)
    setMonth(nextMonth)
    setSelectedDate(null)
  }

  const { onTouchStart, onTouchEnd, onTouchCancel } = useSwipe({
    onSwipeLeft: nextMonth,
    onSwipeRight: prevMonth,
    requireSingleTouch: () => document.documentElement.hasAttribute('data-home-screen-touch'),
  })

  const toggleCalendar = (id: string) => {
    setActiveIds((prev) => {
      if (prev.size === 0) {
        return new Set(calendars.map((c) => c.id).filter((cid) => cid !== id))
      }
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
        if (next.size === calendars.length) return new Set()
      } else {
        next.add(id)
        if (next.size === calendars.length) return new Set()
      }
      return next
    })
  }

  const openCalendarList = async () => {
    if (!familyId) return
    const requestFamilyId = familyId
    const requestSeq = ++calendarOpenRequestSeqRef.current
    setMutationError(null)
    setShowCalendarList(true)

    try {
      await loadFamilyMembers()
    } catch {
      if (!isCurrentCalendarOpenRequest(requestFamilyId, requestSeq)) return
      setShowCalendarList(false)
      setMutationError('가족 멤버를 불러오지 못했어요')
    }
  }

  const openCalendarForm = async (calendar?: Calendar) => {
    if (!familyId) return
    const requestFamilyId = familyId
    const requestSeq = ++calendarOpenRequestSeqRef.current
    setMutationError(null)
    setPreparingCalendarForm(true)

    try {
      const [familyMembersResult, calendarMembersResult] = await Promise.allSettled([
        loadFamilyMembers(),
        calendar ? getCalendarMembers(calendar.id) : Promise.resolve([]),
      ])

      if (!isCurrentCalendarOpenRequest(requestFamilyId, requestSeq)) return

      if (familyMembersResult.status === 'rejected') {
        setMutationError('가족 멤버를 불러오지 못했어요')
        return
      }

      if (calendarMembersResult.status === 'rejected') {
        console.error('[CalendarTab] getCalendarMembers failed:', calendarMembersResult.reason)
        setMutationError('캘린더 멤버를 불러오지 못했어요')
        return
      }

      setCalendarMemberIds(calendarMembersResult.value.map((m) => m.user_id))
      setCalendarForm(calendar ? { calendar } : {})
    } finally {
      if (isCurrentCalendarOpenRequest(requestFamilyId, requestSeq)) {
        setPreparingCalendarForm(false)
      }
    }
  }

  const handleCalendarSave = async (name: string, color: string, memberUserIds: string[]) => {
    if (!familyId || !user) return
    setMutationError(null)

    try {
      if (calendarForm?.calendar) {
        await updateCalendar(calendarForm.calendar.id, user.id, { name, color }, memberUserIds)
      } else {
        await createCalendar(familyId, user.id, name, color, memberUserIds)
      }

      await reloadCalendarContext()
    } catch (e) {
      console.error('[CalendarTab] handleCalendarSave failed:', e)
      setMutationError('캘린더를 저장하지 못했어요')
      await reloadCalendarContext()
      throw e
    }
  }

  const handleCalendarDelete = async () => {
    if (!calendarForm?.calendar) return
    if (!familyId) return
    setMutationError(null)

    try {
      clearFamilyEventRangeCache(familyId)
      await deleteCalendar(calendarForm.calendar.id)
      setActiveIds((prev) => {
        const next = new Set(prev)
        next.delete(calendarForm.calendar!.id)
        return next
      })
      await Promise.allSettled([reloadCalendarContext(true), refreshEvents()])
    } catch (e) {
      console.error('[CalendarTab] handleCalendarDelete failed:', e)
      setMutationError('캘린더를 삭제하지 못했어요')
      await Promise.allSettled([reloadCalendarContext(true), refreshEvents()])
      throw e
    }
  }

  /** CalendarDetailScreen 에서 기존 캘린더 수정 시 사용 */
  const handleCalendarUpdate = async (
    calendarId: string,
    name: string,
    color: string,
    memberUserIds: string[] | null,
  ): Promise<void> => {
    if (!user) return
    setMutationError(null)

    try {
      await updateCalendar(calendarId, user.id, { name, color }, memberUserIds)
      await reloadCalendarContext()
    } catch (e) {
      console.error('[CalendarTab] handleCalendarUpdate failed:', e)
      setMutationError('캘린더를 저장하지 못했어요')
      await reloadCalendarContext()
      throw e
    }
  }

  /** CalendarDetailScreen 에서 캘린더 삭제 시 사용 */
  const handleCalendarDeleteById = async (calendarId: string) => {
    if (!familyId) return
    setMutationError(null)

    try {
      clearFamilyEventRangeCache(familyId)
      await deleteCalendar(calendarId)
      setActiveIds((prev) => {
        const next = new Set(prev)
        next.delete(calendarId)
        return next
      })
      await Promise.allSettled([reloadCalendarContext(true), refreshEvents()])
    } catch (e) {
      console.error('[CalendarTab] handleCalendarDeleteById failed:', e)
      setMutationError('캘린더를 삭제하지 못했어요')
      await Promise.allSettled([reloadCalendarContext(true), refreshEvents()])
      throw e
    }
  }

  const handleEventSave = async (params: {
    calendarId: string | null
    title: string
    description: string | null
    startAt: string
    endAt: string | null
    localStartDate: string
    localEndDate: string
    isAllDay: boolean
    reminderMinutes: number[]
    followingIntent?: FollowingEditIntent
    expectedRule?: FollowingRuleSnapshot
    remindersChanged?: boolean
    recurrence: import('@/types/recurrence').RecurrenceRule | null
    labelColor: string | null
    scope?: RecurrenceScope
  }) => {
    if (!familyId) return
    const requestFamilyId = familyId
    const requestYear = year
    const requestMonth = month
    const requestRange = getVisibleEventRange(requestFamilyId, requestYear, requestMonth)
    const requestSeq = ++eventSaveRequestSeqRef.current
    const isCurrentSaveRequest = () => (
      currentUserIdRef.current === (user?.id ?? null) &&
      currentFamilyIdRef.current === requestFamilyId &&
      eventSaveRequestSeqRef.current === requestSeq
    )
    setMutationError(null)
    setEventSyncWarning(null)

    try {
      let createdEvent: CalendarEvent | null = null

      if (editingEvent?.event) {
        const scope = (editingEvent.event as CalendarEvent & { _seriesScope?: RecurrenceScope })._seriesScope ?? params.scope ?? 'single'
        const isScopedSeriesEdit = Boolean(editingEvent.event.series_id && scope !== 'single')
        const isFollowingRecurrenceChange = Boolean(
          isScopedSeriesEdit &&
          scope === 'following' &&
          params.recurrence
        )
        const isRegularRecurrenceConversion = Boolean(
          !editingEvent.event.series_id && params.recurrence
        )
        const shouldSplitFollowingSeries = Boolean(isScopedSeriesEdit && scope === 'following')
        await patchJsonWithAuth(`/api/events/${editingEvent.event.id}`, {
          calendarId: params.calendarId,
          title: params.title,
          description: params.description,
          startAt: isScopedSeriesEdit && !shouldSplitFollowingSeries ? undefined : params.startAt,
          endAt: isScopedSeriesEdit && !shouldSplitFollowingSeries ? undefined : params.endAt,
          localStartDate: isScopedSeriesEdit && !shouldSplitFollowingSeries ? undefined : params.localStartDate,
          localEndDate: params.localEndDate,
          isAllDay: params.isAllDay,
          reminderOffsets: params.remindersChanged === false ? undefined : params.reminderMinutes,
          labelColor: params.labelColor,
          ...(isFollowingRecurrenceChange || isRegularRecurrenceConversion
            ? { recurrence: params.recurrence }
            : {}),
          ...(isScopedSeriesEdit && !params.isAllDay ? {
            startTime: editingEvent.event.is_all_day || getUtcTimePart(params.startAt) !== getUtcTimePart(editingEvent.event.start_at)
              ? getUtcTimePart(params.startAt) : undefined,
            endTime: editingEvent.event.is_all_day || getUtcTimePart(params.endAt) !== getUtcTimePart(editingEvent.event.end_at)
              ? getUtcTimePart(params.endAt) : undefined,
          } : {}),
          ...(scope === 'following' && editingEvent.event.series_id ? {
            expectedSeriesId: editingEvent.event.series_id,
            expectedRevision: editingEvent.event.updated_at,
            followingIntent: params.followingIntent,
            expectedRule: params.expectedRule,
          } : {}),
          ...(editingEvent.event.series_id ? {
            scope,
            anchorOccurrenceDate: editingEvent.event.series_occurrence_date,
          } : {}),
        })
      } else {
        const createResult = await postJsonWithAuth<CalendarEvent | RecurringEventCreateResult>('/api/events', {
          calendarId: params.calendarId,
          title: params.title,
          description: params.description,
          startAt: params.startAt,
          endAt: params.endAt,
          isAllDay: params.isAllDay,
          reminderOffsets: params.reminderMinutes,
          labelColor: params.labelColor,
          ...(params.recurrence ? { recurrence: params.recurrence } : {}),
        })
        if (!params.recurrence && 'id' in createResult) {
          createdEvent = createResult
        }
      }

      if (!isCurrentSaveRequest()) return

      if (!editingEvent?.event || params.labelColor !== editingEvent.event.label_color) {
        rememberLabelColor(params.calendarId, params.labelColor)
      }

      if (
        createdEvent &&
        visibleEventRangeKeyRef.current === requestRange.key &&
        isEventInRange(createdEvent, requestRange.start, requestRange.endExclusive)
      ) {
        setEvents((currentEvents) => (
          [...currentEvents.filter((event) => event.id !== createdEvent.id), createdEvent]
            .sort((a, b) => a.start_at.localeCompare(b.start_at))
        ))
      }

      broadcast()
      if (editingEvent?.event) setSelectedEvent(null)
      void reconcileEventsAfterSave({
        targetFamilyId: requestFamilyId,
        targetYear: requestYear,
        targetMonth: requestMonth,
      }).then(() => {
        if (isCurrentSaveRequest()) setEventSyncWarning(null)
      }).catch((error) => {
        console.error('[CalendarTab] reconcile after event save failed:', error)
        if (isCurrentSaveRequest()) {
          setEventSyncWarning('일정은 저장됐지만 최신 목록을 확인하지 못했어요')
        }
      })
    } catch (e) {
      console.error('[CalendarTab] handleEventSave failed:', e)
      if (isCurrentSaveRequest()) setMutationError('일정을 저장하지 못했어요')
      throw e
    }
  }

  const handleEventMove = useCallback(async (event: CalendarEvent, targetDate: Date) => {
    if (!familyId || event.series_id || movingEventId) return

    const movedEvent = moveEventToDate(event, targetDate)
    if (movedEvent.start_at === event.start_at) return

    const requestFamilyId = familyId
    const requestYear = year
    const requestMonth = month
    const requestRange = getVisibleEventRange(requestFamilyId, requestYear, requestMonth)
    const requestSeq = ++eventMoveRequestSeqRef.current
    const isCurrentMoveRequest = () => (
      currentFamilyIdRef.current === requestFamilyId &&
      eventMoveRequestSeqRef.current === requestSeq
    )

    setMutationError(null)
    setEventSyncWarning(null)
    setMovingEventId(event.id)
    clearFamilyEventRangeCache(requestFamilyId)
    setEvents((currentEvents) => (
      currentEvents
        .map((currentEvent) => currentEvent.id === event.id ? movedEvent : currentEvent)
        .sort((a, b) => a.start_at.localeCompare(b.start_at))
    ))

    try {
      await patchJsonWithAuth(`/api/events/${event.id}`, {
        startAt: movedEvent.start_at,
        endAt: movedEvent.end_at,
      })
      if (!isCurrentMoveRequest()) return

      setMovingEventId(null)
      broadcast()
      void reconcileEventsAfterSave({
        targetFamilyId: requestFamilyId,
        targetYear: requestYear,
        targetMonth: requestMonth,
      }).then(() => {
        if (isCurrentMoveRequest()) setEventSyncWarning(null)
      }).catch((error) => {
        console.error('[CalendarTab] reconcile after event move failed:', error)
        if (isCurrentMoveRequest()) {
          setEventSyncWarning('일정은 이동됐지만 최신 목록을 확인하지 못했어요')
        }
      })
    } catch (error) {
      console.error('[CalendarTab] handleEventMove failed:', error)
      if (!isCurrentMoveRequest()) return

      setMovingEventId(null)
      if (visibleEventRangeKeyRef.current === requestRange.key) {
        setEvents((currentEvents) => (
          currentEvents
            .map((currentEvent) => currentEvent.id === event.id ? event : currentEvent)
            .sort((a, b) => a.start_at.localeCompare(b.start_at))
        ))
      }
      setMutationError('일정을 옮기지 못했어요')
      void reconcileEventsAfterSave({
        targetFamilyId: requestFamilyId,
        targetYear: requestYear,
        targetMonth: requestMonth,
      }).catch((reconcileError) => {
        console.error('[CalendarTab] reconcile after event move failure failed:', reconcileError)
      })
    }
  }, [broadcast, clearFamilyEventRangeCache, familyId, month, movingEventId, reconcileEventsAfterSave, year])

  const handleEventDragStateChange = useCallback((dragging: boolean) => {
    if (eventDragResetTimerRef.current) clearTimeout(eventDragResetTimerRef.current)
    if (dragging) {
      eventDragGestureRef.current = true
      return
    }
    eventDragResetTimerRef.current = setTimeout(() => {
      eventDragGestureRef.current = false
    }, 0)
  }, [])

  const handleEventDelete = async (scope?: RecurrenceScope, eventOverride?: CalendarEvent) => {
    const targetEvent = eventOverride ?? selectedEvent
    if (!targetEvent || !familyId) return
    setMutationError(null)

    // Series event: show scope picker if no scope provided
    if (targetEvent.series_id && !scope) {
      setSeriesScopeTarget({ event: targetEvent, mode: 'delete' })
      return false as const
    }

    try {
      clearFamilyEventRangeCache(familyId)

      const url = targetEvent.series_id && scope
        ? `/api/events/${targetEvent.id}?scope=${scope}&anchorOccurrenceDate=${targetEvent.series_occurrence_date ?? ''}`
        : `/api/events/${targetEvent.id}`

      await deleteWithAuth(url)
      setSelectedEvent(null)
      broadcast()
    } catch (e) {
      console.error('[CalendarTab] handleEventDelete failed:', e)
      throw e
    }
    void refreshEvents().catch((error) => {
      console.error('[CalendarTab] refresh after delete failed:', error)
      setEventSyncWarning('일정은 삭제됐지만 최신 목록을 확인하지 못했어요')
    })
  }

  const handleSeriesScopeSelect = async (scope: RecurrenceScope) => {
    const target = seriesScopeTarget
    if (!target) return

    if (target.mode === 'delete') {
      await handleEventDelete(scope, target.event)
    } else {
      // mode === 'edit': open edit form with scope context
      setEditingEvent({ event: { ...target.event, _seriesScope: scope } as CalendarEvent & { _seriesScope: RecurrenceScope } })
    }
    setSeriesScopeTarget(null)
  }

  const openEditEvent = async () => {
    if (!selectedEvent) return

    // Series event: show scope picker first
    if (selectedEvent.series_id) {
      setSeriesScopeTarget({ event: selectedEvent, mode: 'edit' })
      return
    }

    setEditingEvent({ event: selectedEvent })
  }

  const openNewEvent = (date: Date) => {
    void loadCalendarLabelPreferences().catch((error) => {
      console.error('[CalendarTab] load calendar label preferences failed:', error)
    })
    setEditingEvent({ date })
  }

  const fetchError = calendarsError || familyMembersRefreshUnavailable

  const handleRetry = async () => {
    const verification = familyMembersRefreshUnavailable || calendarsError
      ? ++familyMemberVerificationSeqRef.current
      : null
    if (verification !== null) setFamilyMembersRefreshUnavailable(true)
    const [, membersResult, eventResult] = await Promise.allSettled([
      reloadCalendars(),
      loadFamilyMembers({ force: true, silent: true, requireFresh: verification !== null }),
      reloadEvents(),
    ])
    if (verification !== null) validateFamilyMembersRefresh(membersResult, verification, true)
    if (eventResult.status === 'fulfilled') setEventSyncWarning(null)
  }

  if (fetchError) {
    return (
      <div data-testid="calendar-tab-error" className="flex h-full min-h-0 w-full flex-col bg-white dark:bg-stone-950">
        <div className="px-4 pt-1.5 pb-1.5 shrink-0" style={{ marginTop: 'var(--ios-header-gap)' }}>
          <div className="flex items-center justify-between mb-2">
            <button onClick={prevMonth} className="p-2 text-stone-400 hover:text-stone-600">
              <span className="sr-only">이전 달</span>
              <ChevronLeft size={20} />
            </button>
            <span className="text-lg font-bold text-stone-800 dark:text-stone-100">
              {year}년 {month + 1}월
            </span>
            <button onClick={nextMonth} className="p-2 text-stone-400 hover:text-stone-600">
              <span className="sr-only">다음 달</span>
              <ChevronRight size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <CalendarX2 size={24} aria-hidden="true" className="mb-3 text-stone-600 dark:text-stone-400" />
          <p role="alert" className="text-stone-800 dark:text-stone-200 font-semibold">
            {calendarsError ? '캘린더를 불러오지 못했어요.' : '가족 멤버를 불러오지 못했어요.'}
          </p>
          <button
            onClick={handleRetry}
            className="mt-4 min-h-11 px-4 rounded-xl bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950 font-semibold text-sm"
          >
            다시 시도
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className={`relative w-full flex-1 min-h-0 flex flex-col bg-white dark:bg-stone-950 overflow-hidden${isModalOpen ? '' : ' calendar-touch-navigation'}`}
      onTouchStart={(event) => { if (!isModalOpen) onTouchStart(event) }}
      onTouchEnd={(event) => {
        if (!isModalOpen && !eventDragGestureRef.current) onTouchEnd(event)
      }}
      onTouchCancel={onTouchCancel}
    >
      {/* 헤더 */}
      <div
        data-testid="calendar-tab-header"
        className="px-3 pt-1.5 pb-1 shrink-0"
        style={{ marginTop: 'var(--ios-header-gap)' }}
      >
        <div className="mb-1 flex items-center justify-between gap-1">
          <div className="flex min-w-0 items-center">
            <button type="button" onClick={prevMonth} aria-label="이전 달" className="grid size-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800">
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              ref={yearMonthButtonRef}
              onClick={() => setShowYearMonthPicker((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={showYearMonthPicker}
              className="flex min-h-11 items-center gap-0.5 whitespace-nowrap rounded-xl text-lg font-bold text-stone-800 dark:text-stone-100"
            >
              {year}년 {month + 1}월
              <ChevronDown
                size={15}
                className={`motion-safe:transition-transform ${showYearMonthPicker ? 'rotate-180' : ''}`}
              />
            </button>
            <button type="button" onClick={nextMonth} aria-label="다음 달" className="grid size-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800">
              <ChevronRight size={20} />
            </button>
          </div>
          <button
            type="button"
            aria-label="일정 추가"
            onClick={() => openNewEvent(selectedDate ?? today)}
            disabled={!calendarContextReady}
            className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-full bg-accent-700 px-3 text-xs font-semibold text-white hover:brightness-90 disabled:opacity-50 dark:bg-accent-300 dark:text-stone-950 dark:hover:brightness-110"
          >
            <Plus size={16} />
            일정
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <CalendarFilter
              calendars={calendars}
              loading={calendarsLoading}
              activeIds={activeIds}
              onToggle={toggleCalendar}
              onAdd={() => openCalendarForm()}
              onEdit={(cal) => openCalendarForm(cal)}
            />
          </div>
          <button
            onClick={() => void openCalendarList()}
            disabled={!calendarContextReady}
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
            <button onClick={() => void handleRetry()} className="ml-2 font-semibold underline underline-offset-2">
              목록 새로고침
            </button>
          </div>
        )}

        {!eventsLoading && Boolean(eventsError) && (
          <div role="alert" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
            이번 달 일정을 불러오지 못했어요.
            <button onClick={() => void handleRetry()} className="ml-2 font-semibold underline underline-offset-2">
              다시 시도
            </button>
          </div>
        )}
      </div>

      <div
        key={slideKey}
        className={`flex-1 min-h-0 flex flex-col overflow-hidden${slideDir === 'left' ? ' calendar-slide-from-right' : slideDir === 'right' ? ' calendar-slide-from-left' : ''}`}
      >
        <CalendarGrid
          year={year}
          month={month}
          events={events}
          calendars={calendars}
          activeIds={activeIds}
          holidays={holidays}
          selectedDate={selectedDate}
          onSelectDate={(date) => {
            if (!calendarContextReady || eventDragGestureRef.current) return
            setSelectedDate((prev) =>
              prev?.toDateString() === date.toDateString() ? null : date
            )
          }}
          onSelectEvent={(event) => {
            if (calendarContextReady && !eventDragGestureRef.current) setSelectedEvent(event)
          }}
          onMoveEvent={handleEventMove}
          movingEventId={movingEventId}
          onEventDragStateChange={handleEventDragStateChange}
          showLunar={preferences?.show_lunar ?? false}
          className="flex-1 min-h-0"
        />
      </div>

      {selectedDate && !calendarForm && (
        <DayEventsSheet
          date={selectedDate}
          events={filteredEvents}
          holidays={holidays}
          calendars={calendars}
          onClose={() => setSelectedDate(null)}
          onSelectEvent={setSelectedEvent}
          onAddEvent={() => openNewEvent(selectedDate)}
        />
      )}

      {selectedEvent && (
        <EventDetailSheet
          event={selectedEvent}
          calendars={calendars}
          onClose={() => setSelectedEvent(null)}
          onEdit={openEditEvent}
          onDelete={handleEventDelete}
        />
      )}

      {editingEvent && (
        <EventFormModalWithReminders
          key={editingEvent.event
            ? `${editingEvent.event.id}:${(editingEvent.event as CalendarEvent & { _seriesScope?: RecurrenceScope })._seriesScope ?? 'single'}`
            : 'new'}
          event={editingEvent.event}
          date={editingEvent.date}
          defaultLabelColor={savedLabelColor !== undefined
            ? savedLabelColor
            : preferences?.user_id === user?.id ? preferences?.last_label_color : null}
          defaultLabelColorsByCalendar={calendarLabelColors}
          familyId={familyId}
          userId={user?.id}
          onEnableEventAlarmPush={enableEventAlarmPush}
          calendars={calendars}
          onClose={() => setEditingEvent(null)}
          onSave={handleEventSave}
        />
      )}

      {seriesScopeTarget && (
        <RecurrenceScopeSheet
          mode={seriesScopeTarget.mode}
          anchorOccurrenceDate={seriesScopeTarget.event.series_occurrence_date}
          onSelect={handleSeriesScopeSelect}
          onClose={() => setSeriesScopeTarget(null)}
        />
      )}

      {showYearMonthPicker && (
        <YearMonthPickerSheet
          year={year}
          month={month}
          anchorRef={yearMonthButtonRef}
          onConfirm={handleYearMonthConfirm}
          onClose={closeYearMonthPicker}
        />
      )}

      {(showCalendarList && user && !familyMembersReady) || preparingCalendarForm ? (
        <CalendarOverlayFallback />
      ) : null}

      {showCalendarList && user && familyMembersReady && (
        <CalendarListSheet
          calendars={calendars}
          familyMembers={familyMembers}
          currentUserId={user.id}
          onClose={() => setShowCalendarList(false)}
          onAdd={() => { setShowCalendarList(false); openCalendarForm() }}
          onSave={handleCalendarUpdate}
          onDelete={handleCalendarDeleteById}
        />
      )}

      {calendarForm !== null && user && familyMembersReady && (
        <CalendarFormModal
          initial={calendarForm.calendar}
          initialMemberIds={calendarForm.calendar ? calendarMemberIds : undefined}
          familyMembers={familyMembers}
          currentUserId={user.id}
          onClose={() => setCalendarForm(null)}
          onSave={handleCalendarSave}
          onDelete={calendarForm.calendar ? handleCalendarDelete : undefined}
        />
      )}
    </div>
  )
}

function EventFormModalWithReminders({
  event,
  date,
  defaultLabelColor,
  defaultLabelColorsByCalendar,
  familyId,
  userId,
  onEnableEventAlarmPush,
  calendars,
  onClose,
  onSave,
}: {
  event?: CalendarEvent
  date?: Date
  defaultLabelColor?: string | null
  defaultLabelColorsByCalendar?: Record<string, string | null>
  familyId?: string | null
  userId?: string | null
  onEnableEventAlarmPush: (expectedUserId: string, expectedFamilyId: string) => Promise<void>
  calendars: Calendar[]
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
    followingIntent?: FollowingEditIntent
    expectedRule?: FollowingRuleSnapshot
    remindersChanged?: boolean
    recurrence: import('@/types/recurrence').RecurrenceRule | null
    labelColor: string | null
    scope?: RecurrenceScope
  }) => Promise<void>
}) {
  const [reminderMinutes, setReminderMinutes] = useState<number[] | null>(event ? null : [])
  const [reminderLoadFailed, setReminderLoadFailed] = useState(false)
  const [reminderLoadAttempt, setReminderLoadAttempt] = useState(0)
  const reminderErrorDialogRef = useModalFocus(onClose, reminderLoadFailed)
  const recurrenceScope = (event as (CalendarEvent & { _seriesScope?: RecurrenceScope }) | undefined)?._seriesScope
  const shouldLoadRecurrence = Boolean(event?.series_id && recurrenceScope === 'following')
  const [recurrenceSource, setRecurrenceSource] = useState<Awaited<ReturnType<typeof getFollowingRecurrence>> | undefined>(
    shouldLoadRecurrence ? undefined : null
  )

  useEffect(() => {
    if (!event) return
    let active = true
    getReminders(event.id)
      .then((r) => { if (active) setReminderMinutes(r.map((x) => x.remind_minutes_before)) })
      .catch(() => { if (active) setReminderLoadFailed(true) })
    return () => { active = false }
  }, [event, reminderLoadAttempt])

  useEffect(() => {
    if (!event?.series_id || recurrenceScope !== 'following') return

    let active = true
    getFollowingRecurrence(event.series_id)
      .then((loaded) => { if (active) { if (loaded) setRecurrenceSource(loaded); else setReminderLoadFailed(true) } })
      .catch(() => { if (active) setReminderLoadFailed(true) })
    return () => { active = false }
  }, [event?.series_id, recurrenceScope, reminderLoadAttempt])

  if (reminderLoadFailed) {
    return (
      <div className="fixed inset-0 z-[70] grid place-items-center bg-stone-950/50 p-4">
        <div ref={reminderErrorDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="알람을 불러오지 못했어요" className="rounded-2xl bg-stone-50 p-5 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
          <p role="alert">기존 알람을 불러오지 못했어요.</p>
          <div className="mt-3 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="min-h-11 px-3">닫기</button>
            <button type="button" className="min-h-11 rounded-xl bg-accent-700 px-3 text-white dark:bg-accent-300 dark:text-stone-950" onClick={() => {
              setReminderLoadFailed(false)
              setReminderLoadAttempt((attempt) => attempt + 1)
            }}>다시 시도</button>
          </div>
        </div>
      </div>
    )
  }
  if (reminderMinutes === null || recurrenceSource === undefined) return null

  return (
    <EventFormModal
      initial={event}
      initialDate={date}
      initialReminderMinutes={reminderMinutes}
      initialRecurrence={recurrenceSource?.rule ?? null}
      recurrenceScope={recurrenceScope}
      defaultLabelColor={defaultLabelColor}
      defaultLabelColorsByCalendar={defaultLabelColorsByCalendar}
      familyId={familyId}
      userId={userId}
      onEnableEventAlarmPush={onEnableEventAlarmPush}
      calendars={calendars}
      onClose={onClose}
      onSave={(params) => onSave({ ...params, expectedRule: recurrenceSource?.snapshot })}
    />
  )
}
