import { after, NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUserId } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { sendEventNotification } from '@/lib/push-utils'
import { ALLOWED_LABEL_COLORS } from '@/lib/label-colors'
import { isAllowedReminderOffset, isReminderOffsetList } from '@/lib/event-reminder-options'
import { REMINDER_TIME_ZONE } from '@/lib/reminders'
import { isRecurrenceEndDateValid, type RecurrenceFreq } from '@/types/recurrence'
import { deriveLunarAnchor, generateLunarOccurrenceDates, LunarRangeError } from '@/lib/lunar-recurrence'

function getDateInReminderTimeZone(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: REMINDER_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

interface RecurrenceInput {
  freq: RecurrenceFreq
  interval: number
  daysOfWeek?: number[]
  dayOfMonth?: number | null
  lunarMonth?: number | null
  lunarDay?: number | null
  lunarLeap?: boolean | null
  endDate?: string | null
}

interface CreateEventRequest {
  calendarId: string | null
  title: string
  description: string | null
  startAt: string
  endAt: string | null
  isAllDay: boolean
  reminderMinutes?: number[]
  reminderOffsets?: number[]
  recurrence?: RecurrenceInput | null
  labelColor?: string | null
}

export async function POST(req: NextRequest) {
  const actorUserId = await getAuthenticatedUserId(req)
  if (!actorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await req.json()) as CreateEventRequest
  const { calendarId, title, description, startAt, endAt, isAllDay, recurrence, labelColor } = body
  const offsets = 'reminderOffsets' in body ? body.reminderOffsets : body.reminderMinutes ?? []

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
    if (!['daily', 'weekly', 'monthly', 'yearly', 'lunar_yearly'].includes(recurrence.freq)) {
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
        p_label_color:      labelColor ?? null,
      })
      if (error) {
        if (error.message === 'no_family')  return NextResponse.json({ error: 'Family not found' }, { status: 403 })
        if (error.message === 'forbidden')  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
        if (error.message.startsWith('invalid_')) return NextResponse.json({ error: 'Invalid lunar recurrence request' }, { status: 400 })
        return NextResponse.json({ error: 'Failed to create recurring events' }, { status: 500 })
      }
      const lunarResult = data as { series_id: string; event_count: number }[] | null
      if (!lunarResult?.length) {
        return NextResponse.json({ error: 'Failed to create recurring events' }, { status: 500 })
      }
      after(async () => {
        const { data: firstEvent } = await supabaseAdmin
          .from('events')
          .select('family_id, calendar_id')
          .eq('series_id', lunarResult[0].series_id)
          .order('series_occurrence_date', { ascending: true })
          .limit(1)
          .single()
        if (firstEvent) {
          await sendEventNotification({
            familyId: firstEvent.family_id,
            calendarId: firstEvent.calendar_id,
            actorUserId,
            action: 'created',
            eventTitle: title,
            eventStartAt: startAt,
          })
        }
      })
      return NextResponse.json({ seriesId: lunarResult[0].series_id, eventCount: lunarResult[0].event_count }, { status: 201 })
    }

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
      p_label_color:      labelColor ?? null,
    })

    if (error) {
      if (error.message === 'no_family')  return NextResponse.json({ error: 'Family not found' }, { status: 403 })
      if (error.message === 'forbidden')  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      return NextResponse.json({ error: 'Failed to create recurring events' }, { status: 500 })
    }

    const result = data as { series_id: string; event_count: number }[] | null
    if (!result?.length) {
      return NextResponse.json({ error: 'Failed to create recurring events' }, { status: 500 })
    }

    after(async () => {
      const { data: firstEvent } = await supabaseAdmin
        .from('events')
        .select('family_id, calendar_id')
        .eq('series_id', result[0].series_id)
        .order('series_occurrence_date', { ascending: true })
        .limit(1)
        .single()

      if (firstEvent) {
        await sendEventNotification({
          familyId: firstEvent.family_id,
          calendarId: firstEvent.calendar_id,
          actorUserId,
          action: 'created',
          eventTitle: title,
          eventStartAt: startAt,
        })
      }
    })

    return NextResponse.json({ seriesId: result[0].series_id, eventCount: result[0].event_count }, { status: 201 })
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
    if (error.message === 'no_family') return NextResponse.json({ error: 'Family not found' }, { status: 403 })
    if (error.message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    return NextResponse.json({ error: 'Failed to create event' }, { status: 500 })
  }

  if (!events?.length) {
    return NextResponse.json({ error: 'Failed to create event' }, { status: 500 })
  }

  after(async () => {
    await sendEventNotification({
      familyId: events[0].family_id,
      calendarId,
      actorUserId,
      action: 'created',
      eventTitle: title,
      eventStartAt: startAt,
    })
  })

  return NextResponse.json(events[0], { status: 201 })
}
