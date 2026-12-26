import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUserId } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { ALLOWED_LABEL_COLORS } from '@/lib/label-colors'
import { isAllowedReminderOffset, isReminderOffsetList } from '@/lib/event-reminder-options'
import { isRecurrenceEndDateValid } from '@/types/recurrence'
import { deriveLunarAnchor, generateLunarOccurrenceDates, LunarRangeError } from '@/lib/lunar-recurrence'
import {
  getDateInReminderTimeZone,
  isDateString,
  isValidRecurrenceFreq,
  mapEventRpcError,
  scheduleEventNotification,
  scheduleRecurringSeriesCreatedNotification,
  type RecurrenceInput,
} from '@/lib/event-api-helpers'

interface CreateEventRequest {
  calendarId: string | null
  title: string
  description: string | null
  startAt: string
  endAt: string | null
  isAllDay: boolean
  reminderOffsets?: number[]
  recurrence?: RecurrenceInput | null
  labelColor?: string | null
}

const CREATE_EVENT_RPC_ERRORS = {
  no_family: { error: 'Family not found', status: 403 },
  forbidden: { error: 'Forbidden', status: 403 },
} as const

export async function POST(req: NextRequest) {
  const actorUserId = await getAuthenticatedUserId(req)
  if (!actorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await req.json()) as CreateEventRequest
  const { calendarId, title, description, startAt, endAt, isAllDay, recurrence, labelColor } = body
  const offsets = body.reminderOffsets ?? []

  if (!title || !startAt) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }
  if (typeof isAllDay !== 'boolean' || !isReminderOffsetList(offsets) ||
      offsets.some((offset) => !isAllowedReminderOffset(offset, isAllDay))) {
    return NextResponse.json({ error: 'Invalid reminder offsets' }, { status: 400 })
  }
  const reminderOffsets = [...new Set(offsets)]

  if (labelColor !== undefined && labelColor !== null && !ALLOWED_LABEL_COLORS.has(labelColor)) {
    return NextResponse.json({ error: 'Invalid label color' }, { status: 400 })
  }

  // ── Recurring event ──────────────────────────────────────
  if (recurrence) {
    return handleCreateRecurringEvent({
      actorUserId,
      calendarId,
      title,
      description,
      startAt,
      endAt,
      isAllDay,
      reminderOffsets,
      recurrence,
      labelColor: labelColor ?? null,
    })
  }

  // ── Single event ─────────────────────────────────────────
  const { data: events, error } = await supabaseAdmin.rpc('create_event_authorized', {
    p_actor_user_id:    actorUserId,
    p_calendar_id:      calendarId,
    p_title:            title,
    p_description:      description,
    p_start_at:         startAt,
    p_end_at:           endAt,
    p_is_all_day:       isAllDay,
    p_reminder_minutes: reminderOffsets,
    p_label_color:      labelColor ?? null,
  })

  if (error) {
    return mapEventRpcError(error.message, CREATE_EVENT_RPC_ERRORS, 'Failed to create event')
  }

  if (!events?.length) {
    return NextResponse.json({ error: 'Failed to create event' }, { status: 500 })
  }

  scheduleEventNotification({
    familyId: events[0].family_id,
    calendarId,
    actorUserId,
    action: 'created',
    eventId: events[0].id,
    eventTitle: title,
    eventStartAt: startAt,
    eventIsAllDay: isAllDay,
  })

  return NextResponse.json(events[0], { status: 201 })
}

async function handleCreateRecurringEvent(params: {
  actorUserId: string
  calendarId: string | null
  title: string
  description: string | null
  startAt: string
  endAt: string | null
  isAllDay: boolean
  reminderOffsets: number[]
  recurrence: RecurrenceInput
  labelColor: string | null
}): Promise<NextResponse> {
  const {
    actorUserId,
    calendarId,
    title,
    description,
    startAt,
    endAt,
    isAllDay,
    reminderOffsets,
    recurrence,
    labelColor,
  } = params

  if (!isValidRecurrenceFreq(recurrence.freq)) {
    return NextResponse.json({ error: 'Invalid recurrence frequency' }, { status: 400 })
  }

  if (recurrence.endDate) {
    const startDate = new Date(startAt)
    if (Number.isNaN(startDate.getTime())
        || !isDateString(recurrence.endDate)
        || !isRecurrenceEndDateValid(
          recurrence.freq,
          getDateInReminderTimeZone(startDate),
          recurrence.endDate
        )) {
      return NextResponse.json({ error: 'Invalid recurrence end date' }, { status: 400 })
    }
  }

  let seriesResult: { series_id: string; event_count: number }[] | null

  if (recurrence.freq === 'lunar_yearly') {
    if (recurrence.interval !== 1) {
      return NextResponse.json({ error: 'Invalid recurrence interval' }, { status: 400 })
    }
    const startDate = new Date(startAt)
    if (Number.isNaN(startDate.getTime())) {
      return NextResponse.json({ error: 'Invalid event range' }, { status: 400 })
    }
    const localStartDate = getDateInReminderTimeZone(startDate)
    let anchor
    let occurrenceDates: string[]
    try {
      anchor = deriveLunarAnchor(localStartDate)
      if ((recurrence.lunarMonth != null && recurrence.lunarMonth !== anchor.month)
          || (recurrence.lunarDay != null && recurrence.lunarDay !== anchor.day)
          || (recurrence.lunarLeap != null && recurrence.lunarLeap !== anchor.leap)) {
        return NextResponse.json({ error: 'Invalid lunar anchor' }, { status: 400 })
      }
      occurrenceDates = generateLunarOccurrenceDates({
        anchor, startDate: localStartDate, endDate: recurrence.endDate ?? null,
      })
    } catch (e) {
      if (e instanceof LunarRangeError) {
        return NextResponse.json({ error: e.message, code: e.code }, { status: 400 })
      }
      throw e
    }
    const { data, error } = await supabaseAdmin.rpc('create_lunar_recurring_series_authorized', {
      p_actor_user_id:    actorUserId,
      p_calendar_id:      calendarId,
      p_title:            title,
      p_description:      description,
      p_start_at:         startAt,
      p_end_at:           endAt,
      p_is_all_day:       isAllDay,
      p_reminder_minutes: reminderOffsets,
      p_lunar_month:      anchor.month,
      p_lunar_day:        anchor.day,
      p_lunar_leap:       anchor.leap,
      p_end_date:         recurrence.endDate ?? null,
      p_occurrence_dates: occurrenceDates,
      p_label_color:      labelColor,
    })
    if (error) {
      return mapEventRpcError(
        error.message,
        CREATE_EVENT_RPC_ERRORS,
        'Failed to create recurring events',
        { prefix: 'invalid_', error: 'Invalid lunar recurrence request', status: 400 }
      )
    }
    seriesResult = data as { series_id: string; event_count: number }[] | null
  } else {
    const { data, error } = await supabaseAdmin.rpc('create_recurring_series_authorized', {
      p_actor_user_id:    actorUserId,
      p_calendar_id:      calendarId,
      p_title:            title,
      p_description:      description,
      p_start_at:         startAt,
      p_end_at:           endAt,
      p_is_all_day:       isAllDay,
      p_reminder_minutes: reminderOffsets,
      p_freq:             recurrence.freq,
      p_interval:         recurrence.interval,
      p_days_of_week:     recurrence.daysOfWeek ?? [],
      p_day_of_month:     recurrence.dayOfMonth ?? null,
      p_end_date:         recurrence.endDate ?? null,
      p_label_color:      labelColor,
    })
    if (error) {
      return mapEventRpcError(error.message, CREATE_EVENT_RPC_ERRORS, 'Failed to create recurring events')
    }
    seriesResult = data as { series_id: string; event_count: number }[] | null
  }

  if (!seriesResult?.length) {
    return NextResponse.json({ error: 'Failed to create recurring events' }, { status: 500 })
  }

  scheduleRecurringSeriesCreatedNotification({
    seriesId: seriesResult[0].series_id,
    actorUserId,
    eventTitle: title,
    eventStartAt: startAt,
    eventIsAllDay: isAllDay,
  })

  return NextResponse.json(
    { seriesId: seriesResult[0].series_id, eventCount: seriesResult[0].event_count },
    { status: 201 }
  )
}
