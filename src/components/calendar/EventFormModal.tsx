'use client'

import { useState, useId, useRef, useEffect, useLayoutEffect } from 'react'
import { ApiClientError } from '@/lib/api-client'
import { FOLLOWING_CONFLICT_MESSAGE, followingCalendarPart, followingInstant, type FollowingEditIntent } from '@/lib/following-edit'
import { useModalFocus } from '@/hooks/useModalFocus'
import { X, Bell, RefreshCw, Check, Tag, CalendarDays, Clock3, ChevronRight, AlignLeft, Trash2, TriangleAlert, CalendarRange } from 'lucide-react'
import {
  getEventSuggestions,
  type Calendar,
  type CalendarEvent,
  type EventSuggestion,
} from '@/lib/calendar'
import { getEventLabelStyle, LABEL_COLORS, LABEL_COLOR_NAMES, toDisplayColor, toEventLabelDisplayColor, VIVID_LABEL_COLORS } from '@/lib/label-colors'
import { EventDatePicker } from './EventDatePicker'
import { TimeWheelPicker } from './TimeWheelPicker'
import { EventReminderPicker } from './EventReminderPicker'
import { RecurrencePickerSheet } from './RecurrencePickerSheet'
import { RecurrenceCustomModal } from './RecurrenceCustomModal'
import { buildRecurrenceLabel, formatRecurrenceCutoffDate, type RecurrenceRule, type RecurrenceScope } from '@/types/recurrence'
import { getReminderTriggerAt, getTodayInReminderTimeZone, REMINDER_DATE_FORMAT, usesFixedMorningAllDayReminder } from '@/lib/reminders'
import { formatReminderOffset, isAllowedReminderOffset } from '@/lib/event-reminder-options'
import { canOfferEventAlarmPush, dismissEventAlarmPushOffer } from '@/lib/push'

// Date-only ISO strings use UTC, so a daylight-saving change cannot shift the day.
function shiftDate(date: string, from: string, to: string): string {
  return new Date(Date.parse(date) + (Date.parse(to) - Date.parse(from))).toISOString().slice(0, 10)
}

function buildTime(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function formatLocalDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatLocalTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function buildLocalDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time}`)
}

function parseDate(isoString: string): string {
  const d = new Date(isoString)
  return formatLocalDate(d)
}

function parseTime(isoString: string): string {
  const d = new Date(isoString)
  return formatLocalTime(d)
}

function buildISO(date: string, time: string): string {
  return new Date(`${date}T${time}`).toISOString()
}

function buildAllDayISO(date: string): string {
  return new Date(date + 'T00:00:00').toISOString()
}

function isSameRecurrenceRule(a: RecurrenceRule | null, b: RecurrenceRule | null): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  const daysA = [...(a.daysOfWeek ?? [])].sort().join(',')
  const daysB = [...(b.daysOfWeek ?? [])].sort().join(',')
  return (
    a.freq === b.freq &&
    a.interval === b.interval &&
    daysA === daysB &&
    (a.dayOfMonth ?? null) === (b.dayOfMonth ?? null) &&
    (a.lunarMonth ?? null) === (b.lunarMonth ?? null) &&
    (a.lunarDay ?? null) === (b.lunarDay ?? null) &&
    (a.lunarLeap ?? null) === (b.lunarLeap ?? null) &&
    (a.endDate ?? null) === (b.endDate ?? null)
  )
}

interface Props {
  initial?: CalendarEvent
  initialDate?: Date
  initialReminderMinutes?: number[]
  initialRecurrence?: RecurrenceRule | null
  recurrenceScope?: RecurrenceScope
  defaultLabelColor?: string | null
  defaultLabelColorsByCalendar?: Record<string, string | null>
  familyId?: string | null
  userId?: string | null
  onEnableEventAlarmPush?: (expectedUserId: string, expectedFamilyId: string) => Promise<void>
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
    remindersChanged?: boolean
    recurrence: RecurrenceRule | null
    labelColor: string | null
  }) => Promise<void>
}

function resolveDefaultLabelColor(
  calendarId: string | null,
  colorsByCalendar: Record<string, string | null> | undefined,
  fallbackColor: string | null | undefined
): string | null {
  if (
    calendarId &&
    colorsByCalendar &&
    Object.prototype.hasOwnProperty.call(colorsByCalendar, calendarId)
  ) {
    return colorsByCalendar[calendarId]
  }
  return fallbackColor ?? null
}

export function EventFormModal({
  initial,
  initialDate,
  initialReminderMinutes = [],
  initialRecurrence = null,
  recurrenceScope,
  defaultLabelColor,
  defaultLabelColorsByCalendar,
  familyId,
  userId,
  onEnableEventAlarmPush,
  calendars,
  onClose,
  onSave,
}: Props) {
  const following = Boolean(initial?.series_id && recurrenceScope === 'following')
  const defaultDate = initialDate ?? new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const defaultDateStr = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}`
  const initialCalendarId = following ? initial?.calendar_id ?? null : initial?.calendar_id ?? (calendars[0]?.id ?? null)

  const [calendarId, setCalendarId] = useState<string | null>(initialCalendarId)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [isAllDay, setIsAllDay] = useState(initial?.is_all_day ?? true)
  const labelKind = isAllDay ? 'solid' : 'timed'

  const [startDate, setStartDate] = useState<string>(() => {
    if (initial) return following ? followingCalendarPart(initial.start_at, 'date') : parseDate(initial.start_at)
    return defaultDateStr
  })
  const [startTime, setStartTime] = useState<string>(() => {
    if (initial && !initial.is_all_day) return following ? followingCalendarPart(initial.start_at, 'time') : parseTime(initial.start_at)
    return '09:00'
  })
  const [endDate, setEndDate] = useState<string>(() => {
    if (initial?.end_at) return following ? followingCalendarPart(initial.end_at, 'date') : parseDate(initial.end_at)
    if (initial && !initial.is_all_day) {
      const fallback = new Date(new Date(initial.start_at).getTime() + 60 * 60 * 1000)
      return following ? followingCalendarPart(fallback.toISOString(), 'date') : formatLocalDate(fallback)
    }
    return defaultDateStr
  })
  const [endTime, setEndTime] = useState<string>(() => {
    if (initial?.end_at && !initial.is_all_day) return following ? followingCalendarPart(initial.end_at, 'time') : parseTime(initial.end_at)
    if (initial && !initial.is_all_day) {
      const fallback = new Date(new Date(initial.start_at).getTime() + 60 * 60 * 1000)
      return following ? followingCalendarPart(fallback.toISOString(), 'time') : formatLocalTime(fallback)
    }
    return '10:00'
  })

  const [endShake, setEndShake] = useState(false)
  const [activeTimePicker, setActiveTimePicker] = useState<'start' | 'end' | null>(null)
  const [isClosing, setIsClosing] = useState(false)
  const [reminderMinutes, setReminderMinutes] = useState<Set<number>>(
    new Set(initialReminderMinutes)
  )
  const [editingReminder, setEditingReminder] = useState<number | null>()
  const [reminderError, setReminderError] = useState<string | null>(null)
  const [openedAt] = useState(Date.now)
  const [alarmOfferOffsets, setAlarmOfferOffsets] = useState<number[]>([])
  const [alarmOfferNow, setAlarmOfferNow] = useState(openedAt)
  const [alarmOfferHidden, setAlarmOfferHidden] = useState(false)
  const alarmOfferTitleId = useId()
  const reminderSectionRef = useRef<HTMLDivElement>(null)
  const [labelColor, setLabelColor] = useState<string | null>(
    initial
      ? initial.label_color
      : resolveDefaultLabelColor(
          initialCalendarId,
          defaultLabelColorsByCalendar,
          defaultLabelColor
        )
  )
  const [labelPickerOpen, setLabelPickerOpen] = useState(false)
  const labelPickerId = useId()
  const labelPickerTrigger = useRef<HTMLButtonElement>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [dateError, setDateError] = useState<string | null>(null)
  const [showConversionConfirm, setShowConversionConfirm] = useState(false)
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)
  const [suggestions, setSuggestions] = useState<EventSuggestion[]>([])
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [isComposingTitle, setIsComposingTitle] = useState(false)

  const isNewEvent = !initial
  const isRegularEventEdit = Boolean(initial && !initial.series_id)
  const followingAnchorDate = initial?.series_id && recurrenceScope === 'following'
    ? initial.series_occurrence_date
    : null
  const isFollowingSeriesEdit = Boolean(followingAnchorDate)
  const cutoffNoticeId = useId()
  const isPastCutoff = Boolean(followingAnchorDate && followingAnchorDate < getTodayInReminderTimeZone())
  const [recurrence, setRecurrence] = useState<RecurrenceRule | null>(
    isFollowingSeriesEdit ? initialRecurrence : null
  )
  const [customRule, setCustomRule] = useState<RecurrenceRule | null>(
    isFollowingSeriesEdit ? initialRecurrence : null
  )
  const [recurrenceModal, setRecurrenceModal] = useState<'picker' | 'custom' | null>(null)
  // Compare the editable values, not the raw event (which can omit an end time).
  const [original] = useState(() => ({
    title, description, calendarId, startDate, endDate, startTime, endTime,
    isAllDay, recurrence, reminderMinutes,
  }))
  const isAllSeriesEdit = Boolean(initial?.series_id && recurrenceScope === 'all')
  const isLunarFollowingEdit = isFollowingSeriesEdit
    && initialRecurrence?.freq === 'lunar_yearly'
    && recurrence?.freq === 'lunar_yearly'
  const canEditStartDate = !isAllSeriesEdit && !isLunarFollowingEdit
  const canEditEndDate = !isAllSeriesEdit && !isFollowingSeriesEdit
  const regularConversionError = isRegularEventEdit && recurrence
    ? startDate < getTodayInReminderTimeZone()
      ? '과거 일정은 반복 일정으로 전환할 수 없어요.'
      : startDate !== endDate
        ? '여러 날에 걸친 일정은 아직 반복 일정으로 전환할 수 없어요.'
        : recurrence.freq === 'weekly'
          && recurrence.daysOfWeek?.length
          && !recurrence.daysOfWeek.includes(new Date(`${startDate}T00:00:00Z`).getUTCDay())
          ? '반복 요일에 일정 시작 요일을 포함해주세요.'
          : null
    : null

  const titleInputRef = useRef<HTMLInputElement>(null)
  const descriptionTextareaRef = useRef<HTMLTextAreaElement>(null)
  const labelColorTouchedRef = useRef(false)
  const suggestionRequestSeqRef = useRef(0)
  const selectedSuggestionTitleRef = useRef<string | null>(null)

  useEffect(() => {
    if (initial || labelColorTouchedRef.current) return
    setLabelColor(resolveDefaultLabelColor(
      calendarId,
      defaultLabelColorsByCalendar,
      defaultLabelColor
    ))
  }, [calendarId, defaultLabelColor, defaultLabelColorsByCalendar, initial])

  useEffect(() => {
    const query = title.trim()
    if (
      !isNewEvent ||
      !familyId ||
      !userId ||
      !query ||
      isComposingTitle ||
      selectedSuggestionTitleRef.current === title
    ) return

    const requestSeq = suggestionRequestSeqRef.current
    const timer = setTimeout(() => {
      void getEventSuggestions(familyId, userId, query)
        .then((results) => {
          if (suggestionRequestSeqRef.current === requestSeq) setSuggestions(results)
        })
        .catch(() => {
          if (suggestionRequestSeqRef.current === requestSeq) setSuggestions([])
        })
    }, 250)

    return () => clearTimeout(timer)
  }, [familyId, isComposingTitle, isNewEvent, title, userId])

  useLayoutEffect(() => {
    const textarea = descriptionTextareaRef.current
    if (!textarea) return

    const maxHeight = 224
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [description])

  const triggerShake = () => {
    setEndShake(false)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setEndShake(true))
    })
    setTimeout(() => setEndShake(false), 400)
  }

  const closeForm = () => {
    if (isClosing || saving) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onClose()
      return
    }
    setIsClosing(true)
  }

  useEffect(() => {
    if (!isClosing) return
    const timer = setTimeout(onClose, 280)
    return () => clearTimeout(timer)
  }, [isClosing, onClose])

  const handleClose = () => {
    if (saving || isClosing) return
    // Preferences can arrive after the form opens. A newly loaded default is not an edit.
    const originalColor = initial ? initial.label_color : resolveDefaultLabelColor(
      original.calendarId, defaultLabelColorsByCalendar, defaultLabelColor
    )
    const changed =
      title.trim() !== original.title.trim() ||
      description.trim() !== original.description.trim() ||
      calendarId !== original.calendarId || labelColor !== originalColor ||
      startDate !== original.startDate || endDate !== original.endDate ||
      isAllDay !== original.isAllDay ||
      (!isAllDay && (startTime !== original.startTime || endTime !== original.endTime)) ||
      !isSameRecurrenceRule(recurrence, original.recurrence) ||
      reminderMinutes.size !== original.reminderMinutes.size ||
      [...reminderMinutes].some((offset) => !original.reminderMinutes.has(offset))

    if (changed) setShowDiscardConfirm(true)
    else closeForm()
  }

  const closeLabelPicker = () => {
    setLabelPickerOpen(false)
    labelPickerTrigger.current?.focus({ preventScroll: true })
  }
  const selectLabelColor = (color: string | null) => {
    labelColorTouchedRef.current = true
    setLabelColor(color)
    closeLabelPicker()
  }

  const formRef = useModalFocus(() => {
    if (labelPickerOpen) closeLabelPicker()
    else if (activeTimePicker) setActiveTimePicker(null)
    else handleClose()
  })
  const recurrenceRef = useModalFocus(() => {
    setRecurrenceModal(recurrenceModal === 'custom' ? 'picker' : null)
  }, recurrenceModal !== null)
  const conversionRef = useModalFocus(() => setShowConversionConfirm(false), showConversionConfirm)
  const discardRef = useModalFocus(() => setShowDiscardConfirm(false), showDiscardConfirm)

  const toggleAllDay = (val: boolean) => {
    setIsAllDay(val)
    setReminderError(null)
    setActiveTimePicker(null)
  }

  const toggleTimePicker = (which: 'start' | 'end') => {
    setActiveTimePicker((prev) => (prev === which ? null : which))
  }

  const keepEndAtOrAfterStart = (
    nextStartDate: string,
    nextStartTime: string,
    nextEndDate = endDate,
    nextEndTime = endTime,
    nextIsAllDay = isAllDay
  ) => {
    const start = nextIsAllDay
      ? new Date(nextStartDate + 'T00:00:00')
      : new Date(`${nextStartDate}T${nextStartTime}`)
    const end = nextIsAllDay
      ? new Date(nextEndDate + 'T00:00:00')
      : new Date(`${nextEndDate}T${nextEndTime}`)

    if (end < start) {
      setEndDate(nextStartDate)
      if (!nextIsAllDay) setEndTime(nextStartTime)
      triggerShake()
      return false
    }

    return true
  }

  const handleStartDateChange = (value: string) => {
    if (!value || !canEditStartDate) return
    if (followingAnchorDate && value < followingAnchorDate) {
      setDateError('이후 일정은 선택한 일정 날짜 이후로만 이동할 수 있어요.')
      return
    }

    setDateError(null)
    setStartDate(value)
    setEndDate(shiftDate(endDate, startDate, value))
  }

  const handleEndDateChange = (value: string) => {
    if (!value || !canEditEndDate) return
    if (value < startDate) {
      setStartDate(shiftDate(startDate, endDate, value))
      setEndDate(value)
    } else if (keepEndAtOrAfterStart(startDate, startTime, value)) {
      setEndDate(value)
    }
  }

  const handleStartTimeChange = (h: number, m: number) => {
    const newStartTime = buildTime(h, m)
    const wall = (d: string, t: string) => following ? new Date(followingInstant(d, t)) : buildLocalDateTime(d, t)
    const currentStart = wall(startDate, startTime)
    const currentEnd = wall(endDate, endTime)
    const durationMs = Math.max(0, currentEnd.getTime() - currentStart.getTime())
    const newStart = wall(startDate, newStartTime)
    const newEnd = new Date(newStart.getTime() + durationMs)

    setStartTime(newStartTime)
    setEndDate(following ? followingCalendarPart(newEnd.toISOString(), 'date') : formatLocalDate(newEnd))
    setEndTime(following ? followingCalendarPart(newEnd.toISOString(), 'time') : formatLocalTime(newEnd))
  }

  const handleEndTimeChange = (h: number, m: number) => {
    const newEndTime = buildTime(h, m)
    if (keepEndAtOrAfterStart(startDate, startTime, endDate, newEndTime, false)) {
      setEndTime(newEndTime)
    }
  }

  const incompatibleReminders = [...reminderMinutes].filter((offset) => {
    if (isAllowedReminderOffset(offset, isAllDay)) return false
    if (!initialReminderMinutes.includes(offset)) return true
    return isAllDay && !initial?.is_all_day && !usesFixedMorningAllDayReminder(true, offset)
  })

  const reminderStartAt = startDate
    ? (isAllDay ? buildAllDayISO(startDate) : buildISO(startDate, startTime))
    : null
  const liveAlarmOfferDueAt = reminderStartAt && !alarmOfferHidden &&
    onEnableEventAlarmPush && userId && familyId && canOfferEventAlarmPush()
    ? Math.max(0, ...alarmOfferOffsets
      .filter((offset) => reminderMinutes.has(offset) && !incompatibleReminders.includes(offset))
      .map((offset) => Date.parse(getReminderTriggerAt(reminderStartAt, isAllDay, offset))))
    : 0
  const showAlarmOffer = liveAlarmOfferDueAt > alarmOfferNow

  useEffect(() => {
    if (!showAlarmOffer) return
    const delay = Math.max(0, liveAlarmOfferDueAt - Date.now())
    const timeout = window.setTimeout(() => setAlarmOfferNow(Date.now()), Math.min(delay, 2_147_483_647))
    return () => window.clearTimeout(timeout)
  }, [alarmOfferNow, liveAlarmOfferDueAt, showAlarmOffer])

  const addReminder = (offset: number) => {
    if (reminderMinutes.has(offset) && editingReminder !== offset) {
      setReminderError('같은 시각의 알람이 이미 있어요.')
      return
    }
    const next = new Set(reminderMinutes)
    if (typeof editingReminder === 'number') next.delete(editingReminder)
    next.add(offset)
    if (typeof editingReminder !== 'number' && !reminderMinutes.has(offset) &&
        !alarmOfferHidden && onEnableEventAlarmPush && userId && familyId &&
        reminderStartAt && isAllowedReminderOffset(offset, isAllDay) && canOfferEventAlarmPush()) {
      const now = Date.now()
      if (Date.parse(getReminderTriggerAt(reminderStartAt, isAllDay, offset)) > now) {
        setAlarmOfferNow(now)
        setAlarmOfferOffsets((current) => [...current, offset])
      }
    }
    if (typeof editingReminder === 'number' && editingReminder !== offset) {
      setAlarmOfferOffsets((current) => current.filter((item) => item !== editingReminder))
    }
    setReminderMinutes(next)
    setEditingReminder(undefined)
    setReminderError(null)
  }

  const checkRemindersBeforeSave = () => {
    if (editingReminder === undefined && incompatibleReminders.length === 0) return true
    setReminderError(editingReminder !== undefined
      ? '설정 중인 알람을 추가하거나 취소해 주세요.'
      : '현재 일정에 사용할 수 없는 알람을 변경하거나 삭제해 주세요.')
    reminderSectionRef.current?.scrollIntoView?.({ block: 'nearest' })
    reminderSectionRef.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus({ preventScroll: true })
    return false
  }

  const handleTitleChange = (value: string) => {
    suggestionRequestSeqRef.current += 1
    selectedSuggestionTitleRef.current = null
    setTitle(value)
    setSuggestions([])
  }

  const applySuggestion = (suggestion: EventSuggestion) => {
    suggestionRequestSeqRef.current += 1
    selectedSuggestionTitleRef.current = suggestion.title
    labelColorTouchedRef.current = true
    setTitle(suggestion.title)
    setSuggestions([])
    setSuggestionsOpen(false)
    titleInputRef.current?.blur()
    setLabelColor(suggestion.label_color)
    setLabelPickerOpen(false)
    setReminderMinutes(new Set(
      suggestion.event_reminders.map((reminder) => reminder.remind_minutes_before)
    ))
    setAlarmOfferOffsets([])
    setEditingReminder(undefined)
    setReminderError(null)
    setIsAllDay(suggestion.is_all_day)
    setActiveTimePicker(null)
    setDateError(null)

    if (suggestion.calendar_id && calendars.some((calendar) => calendar.id === suggestion.calendar_id)) {
      setCalendarId(suggestion.calendar_id)
    }

    if (suggestion.is_all_day) {
      setEndDate(startDate)
      return
    }

    const sourceStart = new Date(suggestion.start_at)
    const sourceEnd = suggestion.end_at ? new Date(suggestion.end_at) : null
    const durationMs = sourceEnd && sourceEnd > sourceStart
      ? sourceEnd.getTime() - sourceStart.getTime()
      : 60 * 60 * 1000
    const nextStartTime = formatLocalTime(sourceStart)
    const nextStart = buildLocalDateTime(startDate, nextStartTime)
    const nextEnd = new Date(nextStart.getTime() + durationMs)

    setStartTime(nextStartTime)
    setEndDate(formatLocalDate(nextEnd))
    setEndTime(formatLocalTime(nextEnd))
  }

  const persistEvent = async () => {
    if (!title.trim() || !startDate) return
    if (dateError || regularConversionError) return
    if (!checkRemindersBeforeSave()) return
    if (followingAnchorDate && startDate !== original.startDate && startDate < followingAnchorDate) {
      setDateError('이후 일정은 선택한 일정 날짜 이후로만 이동할 수 있어요.')
      return
    }

    const startAt = following ? followingInstant(startDate, isAllDay ? '00:00' : startTime) : isAllDay ? buildAllDayISO(startDate) : buildISO(startDate, startTime)
    const endAt = following ? followingInstant(endDate, isAllDay ? '00:00' : endTime) : isAllDay ? buildAllDayISO(endDate) : buildISO(endDate, endTime)

    if (new Date(endAt) < new Date(startAt)) return
    const recurrenceToSave = isNewEvent
      || isRegularEventEdit
      || (isFollowingSeriesEdit && !isSameRecurrenceRule(recurrence, initialRecurrence))
      ? recurrence
      : null

    setSaving(true)
    setSaveError(null)
    try {
      await onSave({
        calendarId,
        title: title.trim(),
        description: description.trim() || null,
        startAt,
        endAt,
        localStartDate: startDate,
        localEndDate: endDate,
        isAllDay,
        reminderMinutes: Array.from(reminderMinutes),
        ...(initial && !(isRegularEventEdit && recurrenceToSave) && isAllDay === initial.is_all_day &&
          reminderMinutes.size === new Set(initialReminderMinutes).size &&
          initialReminderMinutes.every((offset) => reminderMinutes.has(offset))
          ? { remindersChanged: false }
          : {}),
        ...(following ? { followingIntent: {
          startDateChanged: startDate !== original.startDate,
          clockChanged: isAllDay !== original.isAllDay || startTime !== original.startTime,
          durationChanged: isAllDay !== original.isAllDay || (
            Date.parse(followingInstant(endDate, endTime)) - Date.parse(followingInstant(startDate, startTime))
            !== Date.parse(followingInstant(original.endDate, original.endTime)) - Date.parse(followingInstant(original.startDate, original.startTime))
          ),
        } } : {}),
        recurrence: recurrenceToSave,
        labelColor,
      })
      onClose()
    } catch (e) {
      console.error('[EventFormModal] save failed:', e)
      setSaveError(following && e instanceof ApiClientError && e.status === 409
        ? FOLLOWING_CONFLICT_MESSAGE : '저장에 실패했습니다. 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    if (isClosing || saving) return
    if (dateError || regularConversionError) return
    if (!checkRemindersBeforeSave()) return
    if (isRegularEventEdit && recurrence) {
      setShowConversionConfirm(true)
      return
    }
    await persistEvent()
  }

  const timeBtnCls = (active: boolean) =>
    `min-h-10 min-w-14 rounded-xl px-2 text-sm font-semibold tabular-nums transition-colors shrink-0 sm:min-w-20 sm:min-h-11 sm:px-4 ${
      active
        ? 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-500 dark:bg-accent-950/60 dark:text-accent-300'
        : 'bg-stone-200/65 dark:bg-stone-800 text-stone-800 dark:text-stone-100'
    }`

  const dateBtnCls = 'relative grid min-h-10 min-w-0 place-items-center overflow-hidden rounded-xl bg-stone-200/65 px-1 text-center text-[clamp(0.75rem,3.7vw,0.875rem)] font-semibold text-stone-800 focus-within:ring-2 focus-within:ring-accent-700 dark:bg-stone-800 dark:text-stone-100 dark:focus-within:ring-accent-300 sm:min-h-11 sm:px-4'
  const reminderBtnCls = 'min-h-11 rounded-xl border border-stone-300 px-2 text-xs font-semibold text-stone-700 disabled:opacity-50 dark:border-stone-700 dark:text-stone-200 sm:px-3'
  const reminderPresets = isAllDay ? [1440, 2880, 10080] : [10, 60, 1440]

  return (
    <div className={`fixed inset-0 z-[70] bg-stone-950/35 dark:bg-black/60 flex items-end sm:items-center justify-center sm:p-6 motion-reduce:animate-none ${isClosing ? 'modal-slide-down pointer-events-none' : 'modal-slide-up'}`}>
      <div
        ref={formRef}
        role="dialog"
        aria-modal="true"
        aria-label={initial ? '일정 수정' : '일정 추가'}
        aria-describedby={followingAnchorDate ? cutoffNoticeId : undefined}
        tabIndex={-1}
        className="flex h-dvh w-full flex-col overflow-hidden rounded-t-[1.75rem] bg-stone-50 shadow-2xl outline-none dark:bg-[#11100f] sm:h-[min(900px,calc(100dvh-48px))] sm:max-w-[640px] sm:rounded-3xl"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
      <div className="mx-auto mt-2 h-1 w-12 shrink-0 rounded-full bg-stone-300/60 dark:bg-stone-700/70" />

      {/* 헤더 */}
      <div className="flex shrink-0 items-center justify-between px-4 py-2 sm:px-6 sm:py-3">
        <button
          onClick={handleClose}
          disabled={saving || isClosing}
          className="-ml-2 grid size-11 place-items-center rounded-full text-stone-600 transition-colors hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
          aria-label="닫기"
        >
          <X size={26} strokeWidth={1.8} />
        </button>
        <button
          onClick={handleSave}
          disabled={!title.trim() || !startDate || saving || isClosing || Boolean(dateError || regularConversionError)}
          className="min-h-11 rounded-full bg-accent-700 px-6 text-sm font-bold text-white transition-colors enabled:hover:bg-accent-950 disabled:bg-stone-200 disabled:text-stone-600 dark:bg-accent-300 dark:text-stone-950 dark:enabled:hover:bg-accent-200 dark:disabled:bg-stone-800 dark:disabled:text-stone-400"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>

      {(dateError ?? regularConversionError ?? saveError) && (
        <p role="alert" className="mx-5 mb-3 shrink-0 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {dateError ?? regularConversionError ?? saveError}
        </p>
      )}

      <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(2rem,env(safe-area-inset-bottom))]">
        {/* 제목 */}
        <div
          className="relative px-5 pb-4 sm:px-8 sm:pb-5"
          onFocus={() => setSuggestionsOpen(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setSuggestionsOpen(false)
            }
          }}
        >
          <input
            ref={titleInputRef}
            data-autofocus
            aria-label="제목"
            type="text"
            value={title}
            onChange={(event) => handleTitleChange(event.target.value)}
            onCompositionStart={() => {
              suggestionRequestSeqRef.current += 1
              setIsComposingTitle(true)
            }}
            onCompositionEnd={(event) => {
              handleTitleChange(event.currentTarget.value)
              setIsComposingTitle(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && suggestionsOpen && suggestions.length > 0) {
                event.stopPropagation()
                setSuggestionsOpen(false)
              }
            }}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggestionsOpen && suggestions.length > 0}
            aria-controls="event-title-suggestions"
            placeholder="제목"
            className="w-full bg-transparent text-[1.625rem] font-extrabold leading-tight tracking-normal text-stone-900 placeholder:text-stone-500 focus:outline-none dark:text-stone-100 dark:placeholder:text-stone-400 sm:text-[2rem]"
          />
          {suggestionsOpen && suggestions.length > 0 && (
            <div
              id="event-title-suggestions"
              role="listbox"
              className="absolute left-5 right-5 top-full z-20 overflow-hidden rounded-lg border border-stone-200 bg-white shadow-lg dark:border-stone-800 dark:bg-stone-900 sm:left-8 sm:right-8"
            >
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.id}
                  type="button"
                  role="option"
                  aria-selected="false"
                  onMouseDown={(event) => {
                    // WebKit can blur the input and remove this button before click.
                    if (event.button === 0) event.preventDefault()
                  }}
                  onClick={() => applySuggestion(suggestion)}
                  className="flex w-full items-center justify-between gap-4 border-b border-stone-100 px-4 py-3 text-left last:border-b-0 hover:bg-stone-50 focus:bg-stone-50 focus:outline-none dark:border-stone-800 dark:hover:bg-stone-800 dark:focus:bg-stone-800"
                >
                  <span className="min-w-0 truncate text-base font-semibold text-stone-900 dark:text-stone-100">
                    {suggestion.title}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-stone-600 dark:text-stone-400">
                    {suggestion.is_all_day
                      ? '종일'
                      : formatLocalTime(new Date(suggestion.start_at))}
                    {suggestion.event_reminders.length > 0
                      ? ` · 알림 ${suggestion.event_reminders.length}개`
                      : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="border-y border-stone-200/70 dark:border-stone-900">
          {/* 캘린더 선택 */}
          <div className="grid min-h-14 grid-cols-[3.25rem_1fr] items-center border-b border-stone-200/70 dark:border-stone-900 sm:min-h-16 sm:grid-cols-[4.5rem_1fr]">
            <div className="flex justify-center text-stone-600 dark:text-stone-400">
              <CalendarDays size={22} strokeWidth={1.8} />
            </div>
            <div className="min-w-0 pr-4 sm:pr-6">
              {calendars.length > 0 ? (
                <div className="flex flex-wrap gap-1 py-2 sm:gap-2">
                  {calendars.map((cal) => {
                    const active = calendarId === cal.id
                    return (
                      <button
                        key={cal.id}
                        onClick={() => setCalendarId(cal.id)}
                        aria-pressed={active}
                        className={`flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2 text-sm font-semibold transition-colors sm:min-h-11 sm:px-3 ${active
                          ? 'border-accent-500 bg-accent-50 text-accent-700 dark:bg-accent-950/60 dark:text-accent-300'
                          : 'border-transparent text-stone-600 dark:text-stone-300'
                        }`}
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: toDisplayColor(cal.color) }}
                        />
                        <span className="truncate">{cal.name}</span>
                        {active && <Check aria-hidden size={14} className="shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <span className="text-base font-semibold text-stone-600 dark:text-stone-400 sm:text-lg">캘린더 없음</span>
              )}
            </div>
          </div>

          {/* 종일 토글 */}
          <div className="grid min-h-14 grid-cols-[3.25rem_1fr_auto] items-center border-b border-stone-200/70 dark:border-stone-900 sm:min-h-16 sm:grid-cols-[4.5rem_1fr_auto]">
            <div className="flex justify-center text-stone-600 dark:text-stone-400">
              <Clock3 size={22} strokeWidth={1.8} />
            </div>
            <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">종일</span>
            <button
              onClick={() => toggleAllDay(!isAllDay)}
              aria-pressed={isAllDay}
              className={`relative mr-4 h-7 w-14 rounded-full transition-colors after:absolute after:-inset-y-2 after:inset-x-0 sm:mr-6 ${isAllDay ? 'bg-accent-700 dark:bg-accent-300' : 'bg-stone-500'}`}
              aria-label="종일"
            >
              <span
                className={`absolute left-1 top-1 size-5 rounded-full bg-white shadow motion-safe:transition-transform ${isAllDay ? 'translate-x-7 dark:bg-stone-950' : 'translate-x-0'}`}
              />
            </button>
          </div>

          {/* 날짜/시간 */}
          <div className="grid grid-cols-[3.25rem_1fr] border-b border-stone-200/70 dark:border-stone-900 sm:grid-cols-[4.5rem_1fr]">
            <div />
            <div className="py-3 pr-4 sm:py-4 sm:pr-6">
              {followingAnchorDate && (
                <div
                  id={cutoffNoticeId}
                  className={`mb-3 flex items-start gap-2 rounded-xl px-3 py-2.5 ${isPastCutoff
                    ? 'bg-[#faf0de] text-[#754409] dark:bg-[#392b1c] dark:text-[#ffdb9b]'
                    : 'bg-stone-200/65 text-stone-700 dark:bg-stone-800 dark:text-stone-200'}`}
                >
                  {isPastCutoff
                    ? <TriangleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={17} strokeWidth={1.65} />
                    : <CalendarRange aria-hidden="true" className="mt-0.5 shrink-0" size={17} strokeWidth={1.65} />}
                  <div>
                    <p className="text-sm font-semibold">
                      <time dateTime={followingAnchorDate}>{formatRecurrenceCutoffDate(followingAnchorDate)}</time> 일정부터 변경
                    </p>
                    {isPastCutoff && <p className="mt-0.5 text-xs">이미 지난 일정도 바뀔 수 있어요.</p>}
                  </div>
                </div>
              )}
              {isAllSeriesEdit && (
                <p className="mb-3 rounded-2xl bg-stone-100 px-4 py-3 text-sm text-stone-500 dark:bg-stone-900 dark:text-stone-400">
                  전체 반복 일정에서는 제목, 시간, 알림 등 공통 정보만 변경할 수 있어요.
                </p>
              )}

              <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-y-2.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-y-3">
                <span className="text-base font-medium text-stone-800 dark:text-stone-100 sm:text-lg">시작</span>
                <div className={`flex justify-end gap-2 ${isAllDay ? '' : 'min-w-0'}`}>
                  <EventDatePicker
                    field="start"
                    className={`${isAllDay ? 'w-full max-w-[18rem]' : 'flex-1 max-w-[18rem]'} ${dateBtnCls}`}
                    value={startDate}
                    disabled={!canEditStartDate}
                    min={followingAnchorDate ?? undefined}
                    onChange={handleStartDateChange}
                  />
                  {!isAllDay && (
                    <button
                      onClick={() => toggleTimePicker('start')}
                      aria-expanded={activeTimePicker === 'start'}
                      className={timeBtnCls(activeTimePicker === 'start')}
                    >
                      {startTime}
                    </button>
                  )}
                </div>

                {!isAllDay && activeTimePicker === 'start' && (
                  <div className="col-span-2">
                    <TimeWheelPicker
                      hours={parseInt(startTime.split(':')[0])}
                      minutes={parseInt(startTime.split(':')[1])}
                      onChange={handleStartTimeChange}
                    />
                  </div>
                )}

                <span className="text-base font-medium text-stone-800 dark:text-stone-100 sm:text-lg">종료</span>
                <div className={`flex justify-end gap-2 ${endShake ? 'shake' : ''}`}>
                  <EventDatePicker
                    field="end"
                    className={`${isAllDay ? 'w-full max-w-[18rem]' : 'flex-1 max-w-[18rem]'} ${dateBtnCls}`}
                    value={endDate}
                    disabled={!canEditEndDate}
                    onChange={handleEndDateChange}
                  />
                  {!isAllDay && (
                    <button
                      onClick={() => toggleTimePicker('end')}
                      aria-expanded={activeTimePicker === 'end'}
                      className={timeBtnCls(activeTimePicker === 'end')}
                    >
                      {endTime}
                    </button>
                  )}
                </div>

                {!isAllDay && activeTimePicker === 'end' && (
                  <div className="col-span-2">
                    <TimeWheelPicker
                      hours={parseInt(endTime.split(':')[0])}
                      minutes={parseInt(endTime.split(':')[1])}
                      onChange={handleEndTimeChange}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 라벨 색상 */}
          <button
            type="button"
            ref={labelPickerTrigger}
            onClick={() => setLabelPickerOpen((v) => !v)}
            aria-expanded={labelPickerOpen}
            aria-controls={labelPickerOpen ? labelPickerId : undefined}
            className="grid min-h-14 w-full grid-cols-[3.25rem_1fr_auto] items-center border-b border-stone-200/70 text-left dark:border-stone-900 sm:min-h-16 sm:grid-cols-[4.5rem_1fr_auto]"
          >
            <div className="flex justify-center text-stone-600 dark:text-stone-400">
              <Tag size={22} strokeWidth={1.8} />
            </div>
            <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">라벨</span>
            <div className="mr-4 flex items-center gap-2 text-right sm:mr-6">
              {labelColor ? (
                <>
                  <span
                    className="event-label-tone h-5 w-5 rounded-full shrink-0 sm:h-6 sm:w-6"
                    style={getEventLabelStyle(labelColor, labelKind) ?? { backgroundColor: toEventLabelDisplayColor(labelColor) }}
                  />
                  <span className="text-sm font-semibold text-stone-600 dark:text-stone-400">
                    {LABEL_COLOR_NAMES[labelColor] ?? labelColor}
                  </span>
                </>
              ) : (
                <span className="text-sm font-semibold text-stone-600 dark:text-stone-400">
                  캘린더 색상 사용
                </span>
              )}
              <ChevronRight aria-hidden size={18} className={`text-stone-600 dark:text-stone-400 ${labelPickerOpen ? 'rotate-90' : ''}`} />
            </div>
          </button>

          {labelPickerOpen && (
            <div id={labelPickerId} className="border-b border-stone-200/70 px-6 py-4 dark:border-stone-900">
              <button
                type="button"
                onClick={() => selectLabelColor(null)}
                className="flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
                title="캘린더 색상 사용"
                aria-pressed={labelColor === null}
              >
                <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 bg-gradient-to-br from-stone-200 to-stone-400 dark:from-stone-600 dark:to-stone-800 ${
                  labelColor === null ? 'border-stone-600 dark:border-stone-300' : 'border-stone-200 dark:border-stone-700'
                }`}>
                  {labelColor === null && <Check size={12} className="text-stone-950 dark:text-white" strokeWidth={2.5} />}
                </span>
                캘린더 색상 사용
              </button>

              <p id={`${labelPickerId}-base`} className="mb-1 mt-3 text-xs font-semibold text-stone-600 dark:text-stone-400">
                파스텔
              </p>
              <div role="group" aria-labelledby={`${labelPickerId}-base`} className="grid grid-cols-4 min-[320px]:grid-cols-6">
                {LABEL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => selectLabelColor(color)}
                    className="grid min-h-11 w-full place-items-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
                    title={LABEL_COLOR_NAMES[color]}
                    aria-label={LABEL_COLOR_NAMES[color]}
                    aria-pressed={labelColor === color}
                  >
                    <span aria-hidden="true" className={`event-label-tone flex size-8 items-center justify-center rounded-full border-2 ${
                      labelColor === color ? 'scale-110 border-stone-800 dark:border-white' : 'border-transparent'
                    }`} style={getEventLabelStyle(color, labelKind)}>
                      {labelColor === color && <Check size={16} strokeWidth={2.5} />}
                    </span>
                  </button>
                ))}
              </div>

              <p id={`${labelPickerId}-vivid`} className="mb-1 mt-4 border-t border-stone-200/70 pt-3 text-xs font-semibold text-stone-600 dark:border-stone-800 dark:text-stone-400">
                비비드
              </p>
              <div role="group" aria-labelledby={`${labelPickerId}-vivid`} className="grid grid-cols-3 min-[320px]:grid-cols-6">
                {VIVID_LABEL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => selectLabelColor(color)}
                    className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
                    title={LABEL_COLOR_NAMES[color]}
                    aria-pressed={labelColor === color}
                  >
                    <span
                      aria-hidden="true"
                      className={`event-label-tone event-label-swatch-bordered flex size-8 items-center justify-center rounded-full ${labelColor === color ? 'outline-2 outline-offset-2 outline-stone-950 dark:outline-white' : ''}`}
                      style={getEventLabelStyle(color, labelKind)}
                    >
                      {labelColor === color && <Check size={16} strokeWidth={2.5} />}
                    </span>
                    <span className="whitespace-nowrap text-[11px] font-medium leading-4 text-stone-900 dark:text-stone-100">
                      {LABEL_COLOR_NAMES[color]}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 알림 */}
          <div ref={reminderSectionRef} className="grid grid-cols-[3.25rem_1fr] border-b border-stone-200/70 dark:border-stone-900 sm:grid-cols-[4.5rem_1fr]">
            <div className="flex justify-center pt-4 text-stone-600 dark:text-stone-400 sm:pt-4">
              <Bell size={22} strokeWidth={1.8} />
            </div>
            <div className="py-3 pr-4 sm:py-4 sm:pr-6">
              <div className="mb-2 flex items-center justify-between gap-3 sm:mb-3">
                <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">알람</span>
              </div>
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {reminderPresets.map((offset) => (
                  <button
                    key={offset}
                    type="button"
                    aria-label={`${formatReminderOffset(offset)} 추가`}
                    disabled={reminderMinutes.has(offset) || editingReminder !== undefined}
                    onClick={() => addReminder(offset)}
                    className={reminderBtnCls}
                  >
                    {formatReminderOffset(offset)}
                  </button>
                ))}
                <button
                  type="button"
                  aria-expanded={editingReminder === null}
                  disabled={editingReminder !== undefined}
                  onClick={() => { setEditingReminder(null); setReminderError(null) }}
                  className={reminderBtnCls}
                >
                  직접 설정
                </button>
              </div>
              {reminderMinutes.size > 0 && (
                <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
                  {[...reminderMinutes].map((offset) => {
                    const label = formatReminderOffset(offset)
                    const incompatible = incompatibleReminders.includes(offset)
                    const due = reminderStartAt && !incompatible
                      ? new Date(getReminderTriggerAt(reminderStartAt, isAllDay, offset))
                      : null
                    const past = due !== null && due.getTime() < openedAt
                    return (
                      <li key={offset} className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          aria-label={`${label} 수정`}
                          disabled={editingReminder !== undefined}
                          onClick={() => { setEditingReminder(offset); setReminderError(null) }}
                          className="min-h-11 flex-1 py-2 text-left text-sm font-semibold text-stone-800 dark:text-stone-100"
                        >
                          {label}
                          {incompatible ? (
                            <span className="block text-xs text-red-700 dark:text-red-300">변경 또는 삭제가 필요해요</span>
                          ) : due && (isAllDay || offset < 0 || past) && (
                            <span className="block text-xs font-normal text-stone-600 dark:text-stone-400">
                              {REMINDER_DATE_FORMAT.format(due)}{past ? ' · 이미 지난 시각' : ' 예정'}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`${label} 삭제`}
                          disabled={editingReminder !== undefined}
                          onClick={() => {
                            setReminderMinutes(new Set([...reminderMinutes].filter((value) => value !== offset)))
                            setAlarmOfferOffsets((current) => current.filter((item) => item !== offset))
                            setReminderError(null)
                          }}
                          className="grid size-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
                        >
                          <Trash2 size={17} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {showAlarmOffer && editingReminder === undefined && (
                <div role="group" aria-labelledby={alarmOfferTitleId}
                  className="mt-2 space-y-1 rounded-2xl border border-accent-300/45 bg-accent-50 p-3 dark:border-accent-700/35 dark:bg-accent-950/45">
                  <p id={alarmOfferTitleId} className="text-sm font-semibold text-stone-900 dark:text-stone-100">알림을 받아볼까요?</p>
                  <p className="text-xs leading-snug text-stone-600 dark:text-stone-400">
                    이 기기에서 일정 알림을 받으려면 알림을 허용해 주세요.<br />
                    알림 설정은 나중에도 바꿀 수 있어요.
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3">
                    <button type="button"
                      className="min-h-11 min-w-[106px] rounded-xl bg-accent-700 px-6 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:bg-accent-300 dark:text-stone-950 dark:focus-visible:outline-accent-300"
                      onClick={() => {
                        setAlarmOfferHidden(true)
                        if (!userId || !familyId || liveAlarmOfferDueAt <= Date.now() || !canOfferEventAlarmPush()) return
                        void onEnableEventAlarmPush?.(userId, familyId)
                      }}>
                      알림 허용
                    </button>
                    <button type="button"
                      className="min-h-11 rounded-xl px-4 text-xs font-semibold text-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:text-stone-300 dark:focus-visible:outline-accent-300"
                      onClick={() => {
                        dismissEventAlarmPushOffer()
                        setAlarmOfferHidden(true)
                      }}>
                      나중에
                    </button>
                  </div>
                </div>
              )}
              {editingReminder !== undefined && (
                <EventReminderPicker
                  key={`${isAllDay}:${editingReminder}`}
                  allDay={isAllDay}
                  offset={editingReminder}
                  startAt={reminderStartAt}
                  onApply={addReminder}
                  onCancel={() => { setEditingReminder(undefined); setReminderError(null) }}
                />
              )}
              {reminderError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{reminderError}</p>}
            </div>
          </div>

          {/* 메모 */}
          <div className="grid grid-cols-[3.25rem_1fr] border-b border-stone-200/70 dark:border-stone-900 sm:grid-cols-[4.5rem_1fr]">
            <div className="flex justify-center pt-4 text-stone-600 dark:text-stone-400 sm:pt-4">
              <AlignLeft size={22} strokeWidth={1.8} />
            </div>
            <div className="py-3 pr-4 sm:py-4 sm:pr-6">
              <textarea
                ref={descriptionTextareaRef}
                aria-label="메모 (선택)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="메모 (선택)"
                rows={2}
                className="w-full resize-none rounded-xl bg-stone-200/65 px-3 py-2.5 text-base text-stone-800 placeholder:text-stone-600 focus:outline-none focus:ring-2 focus:ring-accent-700 dark:bg-stone-800 dark:text-stone-100 dark:placeholder:text-stone-400 dark:focus:ring-accent-300 sm:px-4 sm:py-3"
              />
            </div>
          </div>

          {/* 반복 */}
          {(isNewEvent || isRegularEventEdit || isFollowingSeriesEdit) && (
            <button
              type="button"
              onClick={() => setRecurrenceModal('picker')}
              className="grid min-h-14 w-full grid-cols-[3.25rem_1fr_auto] items-center text-left sm:min-h-16 sm:grid-cols-[4.5rem_1fr_auto]"
            >
              <div className="flex justify-center text-stone-600 dark:text-stone-400">
                <RefreshCw size={22} strokeWidth={1.8} />
              </div>
              <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">반복</span>
              <div className="mr-4 flex items-center gap-1 text-sm font-semibold text-stone-600 dark:text-stone-400 sm:mr-6">
                <span>{recurrence ? buildRecurrenceLabel(recurrence) : '안 함'}</span>
                <ChevronRight size={18} />
              </div>
            </button>
          )}
        </div>
      </div>

      {recurrenceModal && (
        <div
          ref={recurrenceRef}
          role="dialog"
          aria-modal="true"
          aria-label={recurrenceModal === 'picker' ? '반복 선택' : '반복 사용자화'}
          tabIndex={-1}
        >
          {recurrenceModal === 'picker' ? (
            <RecurrencePickerSheet
              value={recurrence}
              customRule={customRule}
              onSelect={(rule) => { setRecurrence(rule); setRecurrenceModal(null) }}
              onCustomize={() => setRecurrenceModal('custom')}
              onClose={() => setRecurrenceModal(null)}
              allowNone={isNewEvent || isRegularEventEdit}
            />
          ) : (
            <RecurrenceCustomModal
              initial={customRule ?? recurrence}
              startDate={startDate}
              onSave={(rule) => { setCustomRule(rule); setRecurrence(rule); setRecurrenceModal(null) }}
              onBack={() => setRecurrenceModal('picker')}
            />
          )}
        </div>
      )}

      {showConversionConfirm && (
        <div
          ref={conversionRef}
          tabIndex={-1}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 px-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recurrence-conversion-title"
          data-testid="recurrence-conversion-confirm"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl dark:bg-stone-900">
            <h2 id="recurrence-conversion-title" className="text-lg font-bold text-stone-900 dark:text-stone-100">
              반복 일정으로 전환할까요?
            </h2>
            <p className="mt-2 text-sm leading-6 text-stone-600 dark:text-stone-400">
              현재 일정이 반복 일정의 첫 일정이 됩니다. 반복 해제는 아직 지원하지 않아요.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                data-autofocus
                onClick={() => setShowConversionConfirm(false)}
                disabled={saving}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-stone-500 transition-colors hover:bg-stone-100 disabled:opacity-50 dark:text-stone-400 dark:hover:bg-stone-800"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowConversionConfirm(false)
                  void persistEvent()
                }}
                disabled={saving}
                className="min-h-11 rounded-xl bg-accent-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-accent-300 dark:text-stone-950"
              >
                반복으로 전환
              </button>
            </div>
          </div>
        </div>
      )}
      {showDiscardConfirm && (
        <div
          ref={discardRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="event-discard-title"
          aria-describedby="event-discard-description"
          tabIndex={-1}
          className="fixed inset-0 z-[100] grid place-items-center bg-stone-950/35 px-5 dark:bg-black/60"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl dark:bg-stone-900">
            <h2 id="event-discard-title" className="text-lg font-bold text-stone-900 dark:text-stone-100">
              {initial ? '수정 사항을 버릴까요?' : '작성을 취소할까요?'}
            </h2>
            <p id="event-discard-description" className="mt-2 text-sm text-stone-600 dark:text-stone-300">
              {initial ? '변경한 내용은 저장되지 않아요.' : '입력한 내용은 저장되지 않아요.'}
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => { setShowDiscardConfirm(false); closeForm() }}
                className="min-h-11 rounded-xl text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                {initial ? '수정 취소' : '작성 취소'}
              </button>
              <button
                type="button"
                data-autofocus
                onClick={() => setShowDiscardConfirm(false)}
                className="min-h-11 rounded-xl bg-accent-700 text-sm font-semibold text-white dark:bg-accent-300 dark:text-stone-950"
              >
                {initial ? '계속 수정' : '계속 작성'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
