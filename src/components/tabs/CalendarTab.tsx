'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSwipe } from '@/hooks/useSwipe'
import { CalendarX2, ChevronLeft, ChevronRight } from 'lucide-react'
import { useHolidays } from '@/hooks/useHolidays'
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
  moveEventToDate,
  type Calendar,
  type CalendarEvent,
  type FamilyMember,
} from '@/lib/calendar'
import { CalendarGrid } from '@/components/calendar/CalendarGrid'
import { CalendarTabHeader } from '@/components/calendar/CalendarTabHeader'
import { EventFormModalWithReminders } from '@/components/calendar/EventFormModalWithReminders'
import {
  CalendarFormModal,
  CalendarListSheet,
  CalendarOverlayFallback,
  DayEventsSheet,
  EventDetailSheet,
  RecurrenceScopeSheet,
  YearMonthPickerSheet,
  calendarOverlayLoaders,
} from '@/components/calendar/calendar-overlay-loaders'
import {
  MAX_EVENT_RANGE_CACHE,
  getUtcTimePart,
  getVisibleEventRange,
  isEventInRange,
  readStoredFilter,
  saveStoredFilter,
  type CalendarEventSaveParams,
  type EventRangeRequest,
  type RecurringEventCreateResult,
} from '@/components/calendar/calendar-tab-utils'
import type { RecurrenceScope } from '@/types/recurrence'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import { useFamilyMembers } from '@/hooks/useFamilyMembers'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import {
  clearOfflineCache,
  isAccessRevokedError,
  readOfflineEventsRange,
  writeOfflineEventsRange,
} from '@/lib/offline-cache'
import { postJsonWithAuth, patchJsonWithAuth, deleteWithAuth } from '@/lib/api-client'
import { scheduleIdleWork } from '@/lib/idle-work'
import {
  getUserCalendarPreferences,
  upsertUserCalendarLabelColor,
} from '@/lib/calendar-label-preferences'
import { queueLabelPreferenceWrite } from '@/lib/label-preference-writes'

function parseDeepLinkDate(raw: string | null): { year: number; month: number } | null {
  if (!raw) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const candidate = new Date(y, m - 1, d)
  if (candidate.getFullYear() !== y || candidate.getMonth() !== m - 1 || candidate.getDate() !== d) {
    return null
  }
  return { year: y, month: m - 1 }
}

export interface CalendarSearchJumpRequest {
  key: number
  familyId: string
  year: number
  month: number
  eventId: string
}

interface Props extends AuthState {
  preferences: UserPreferences | null
  updatePreferences: (updates: Partial<Omit<UserPreferences, 'user_id' | 'created_at' | 'updated_at'>>) => Promise<void>
  calendars: Calendar[]
  calendarsLoading: boolean
  calendarsError: unknown
  reloadCalendars: () => Promise<unknown>
  onOpenSearch?: () => void
  searchJumpRequest?: CalendarSearchJumpRequest | null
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
  onOpenSearch,
  searchJumpRequest = null,
}: Props) {
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())
  const isCurrentMonth = year === today.getFullYear() && month === today.getMonth()
  const [pendingDeepLinkEventId, setPendingDeepLinkEventId] = useState<string | null>(null)

  const holidays = useHolidays(year, month, preferences?.holiday_countries ?? [])
  const calendarContextReady = !calendarsLoading && !calendarsError
  const [activeIds, setActiveIds] = useState<Set<string>>(new Set())

  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null)
  const [editingEvent, setEditingEvent] = useState<{ event?: CalendarEvent; duplicateSource?: CalendarEvent; date?: Date; scope?: RecurrenceScope } | null>(null)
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

  const logFamilyMembersError = useCallback((error: unknown) => {
    console.error('[CalendarTab] getFamilyMembers failed:', error)
  }, [])
  const {
    members: familyMembers,
    ready: familyMembersReady,
    loadFamilyMembers,
    invalidateFamilyMembers,
  } = useFamilyMembers(familyId, {
    fetcher: getFamilyMembers,
    onError: logFamilyMembersError,
  })

  const { isOffline, markSynced, enterOfflineFallback } = useOfflineMode()
  const wasOfflineRef = useRef(isOffline)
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
    if (previousFamilyIdRef.current && previousFamilyIdRef.current !== nextFamilyId) {
      setPendingDeepLinkEventId(null)
    }
  }, [familyId])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const rawDate = params.get('date')
    const rawEventId = params.get('event')?.trim() || null
    if (!rawDate && !rawEventId) return

    const parsedDate = parseDeepLinkDate(rawDate)
    if (parsedDate) {
      setYear(parsedDate.year)
      setMonth(parsedDate.month)
      setSelectedDate(null)
    }
    if (rawEventId) {
      setPendingDeepLinkEventId(rawEventId)
    }

    if (parsedDate || rawEventId) {
      params.delete('date')
      params.delete('event')
      const nextSearch = params.toString()
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      window.history.replaceState(window.history.state, '', nextUrl)
    }
  }, [])

  const handledSearchJumpKeyRef = useRef(0)

  useEffect(() => {
    if (
      !searchJumpRequest ||
      searchJumpRequest.familyId !== familyId ||
      searchJumpRequest.key <= handledSearchJumpKeyRef.current
    ) return
    handledSearchJumpKeyRef.current = searchJumpRequest.key
    setYear(searchJumpRequest.year)
    setMonth(searchJumpRequest.month)
    setSelectedDate(null)
    setPendingDeepLinkEventId(searchJumpRequest.eventId)
  }, [familyId, searchJumpRequest])

  useEffect(() => {
    if (!pendingDeepLinkEventId || eventsLoading) return
    const matchedEvent = events.find((e) => e.id === pendingDeepLinkEventId)
    if (matchedEvent) {
      setSelectedEvent(matchedEvent)
      setPendingDeepLinkEventId(null)
    }
  }, [events, eventsLoading, pendingDeepLinkEventId])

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
        if (request.isCurrent()) {
          storeEventRange(key, nextEvents)
          if (user?.id) {
            const now = Date.now()
            markSynced(now)
            void writeOfflineEventsRange(user.id, targetFamilyId, key, nextEvents, now)
          }
        }
        return nextEvents
      })
      .finally(() => {
        if (eventRangeRequestsRef.current.get(key) === request) {
          eventRangeRequestsRef.current.delete(key)
        }
      })

    eventRangeRequestsRef.current.set(key, request)
    return request
  }, [markSynced, storeEventRange, user?.id])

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
      if (isAccessRevokedError(error)) {
        void clearOfflineCache().catch(() => {})
      } else if (!throwOnError && user?.id) {
        const offlineSnapshot = await readOfflineEventsRange(user.id, targetFamilyId, key)
        if (offlineSnapshot && request.isCurrent()) {
          storeEventRange(key, offlineSnapshot.events)
          applyRangeState(offlineSnapshot.events, null)
          enterOfflineFallback(offlineSnapshot.savedAt)
          return offlineSnapshot.events
        }
      }
      console.error('[CalendarTab] loadEvents failed:', error)
      if (request.isCurrent() && isVisibleRange()) {
        if (!preserveEventsOnError) setEvents([])
        if (reportError) setEventsError(error)
        setEventsLoading(false)
      }
      if (throwOnError) throw error
      return []
    }
  }, [enterOfflineFallback, getEventRangeRequest, storeEventRange, user?.id])

  useEffect(() => {
    const wasOffline = wasOfflineRef.current
    wasOfflineRef.current = isOffline
    if (!wasOffline || isOffline || !familyId) return
    void loadVisibleEvents({
      targetFamilyId: familyId,
      targetYear: year,
      targetMonth: month,
      force: true,
      silent: true,
      preserveEventsOnError: true,
      reportError: false,
    })
  }, [familyId, isOffline, loadVisibleEvents, month, year])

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
    invalidateFamilyMembers('error')
    closeCalendarEditors()
    setFamilyMembersRefreshUnavailable(true)
  }, [closeCalendarEditors, familyId, invalidateFamilyMembers, user?.id])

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

  const goToToday = () => {
    const now = new Date()
    const targetYear = now.getFullYear()
    const targetMonth = now.getMonth()
    if (year === targetYear && month === targetMonth) {
      setSelectedDate(null)
      return
    }
    setSlideKey((k) => k + 1)
    setSlideDir(null)
    setYear(targetYear)
    setMonth(targetMonth)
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
    if (!familyId || isOffline) return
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
    if (!familyId || isOffline) return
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

  /** CalendarDetailScreen / CalendarFormModal 에서 기존 캘린더 수정 시 사용 */
  const handleCalendarUpdate = async (
    calendarId: string,
    name: string,
    color: string,
    memberUserIds: string[] | null,
  ): Promise<void> => {
    if (!user || isOffline) return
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

  const handleCalendarSave = async (name: string, color: string, memberUserIds: string[]) => {
    if (!familyId || !user || isOffline) return
    if (calendarForm?.calendar) {
      await handleCalendarUpdate(calendarForm.calendar.id, name, color, memberUserIds)
      return
    }
    setMutationError(null)

    try {
      await createCalendar(familyId, user.id, name, color, memberUserIds)
      await reloadCalendarContext()
    } catch (e) {
      console.error('[CalendarTab] handleCalendarSave failed:', e)
      setMutationError('캘린더를 저장하지 못했어요')
      await reloadCalendarContext()
      throw e
    }
  }

  /** CalendarDetailScreen / CalendarFormModal 에서 캘린더 삭제 시 사용 */
  const handleCalendarDeleteById = async (calendarId: string) => {
    if (isOffline) return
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

  const handleCalendarDelete = async () => {
    if (!calendarForm?.calendar) return
    await handleCalendarDeleteById(calendarForm.calendar.id)
  }

  const handleEventSave = async (params: CalendarEventSaveParams) => {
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
        const scope = editingEvent.scope ?? params.scope ?? 'single'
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
    if (!familyId || isOffline || event.series_id || movingEventId) return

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
  }, [broadcast, clearFamilyEventRangeCache, familyId, isOffline, month, movingEventId, reconcileEventsAfterSave, year])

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
      setEditingEvent({ event: target.event, scope })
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

  const openDuplicateEvent = () => {
    if (!selectedEvent) return
    const source = selectedEvent
    setSelectedEvent(null)
    setEditingEvent({ duplicateSource: source })
  }

  const selectedEventCreatorName = selectedEvent
    ? familyMembers.find((m) => m.user_id === selectedEvent.created_by)?.display_name?.trim() || null
    : null

  const openNewEvent = (date: Date) => {
    if (isOffline) return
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
      <CalendarTabHeader
        year={year}
        month={month}
        showYearMonthPicker={showYearMonthPicker}
        yearMonthButtonRef={yearMonthButtonRef}
        calendarContextReady={calendarContextReady}
        calendars={calendars}
        calendarsLoading={calendarsLoading}
        activeIds={activeIds}
        mutationError={mutationError}
        eventSyncWarning={eventSyncWarning}
        eventsLoading={eventsLoading}
        eventsError={eventsError}
        isOffline={isOffline}
        onPrevMonth={prevMonth}
        onNextMonth={nextMonth}
        showTodayButton={!isCurrentMonth}
        onGoToToday={goToToday}
        onOpenSearch={onOpenSearch}
        onToggleYearMonthPicker={() => setShowYearMonthPicker((v) => !v)}
        onAddEvent={() => openNewEvent(selectedDate ?? today)}
        onToggleCalendar={toggleCalendar}
        onAddCalendar={() => openCalendarForm()}
        onEditCalendar={(cal) => openCalendarForm(cal)}
        onOpenCalendarList={() => void openCalendarList()}
        onRetry={() => void handleRetry()}
      />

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
          onMoveEvent={isOffline ? undefined : handleEventMove}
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
          creatorName={selectedEventCreatorName}
          onClose={() => setSelectedEvent(null)}
          onEdit={openEditEvent}
          onDuplicate={openDuplicateEvent}
          onDelete={handleEventDelete}
        />
      )}

      {editingEvent && (
        <EventFormModalWithReminders
          key={editingEvent.event
            ? `${editingEvent.event.id}:${editingEvent.scope ?? 'single'}`
            : editingEvent.duplicateSource
              ? `dup:${editingEvent.duplicateSource.id}`
              : 'new'}
          event={editingEvent.event}
          duplicateSource={editingEvent.duplicateSource}
          date={editingEvent.date}
          recurrenceScope={editingEvent.scope}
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
          familyId={familyId}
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
