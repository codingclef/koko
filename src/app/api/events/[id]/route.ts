import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUserId } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import type { RecurrenceFreq, RecurrenceScope } from '@/types/recurrence'
import { isRecurrenceEndDateValid, VALID_SCOPES } from '@/types/recurrence'
import { FOLLOWING_CONFLICT_MESSAGE, type FollowingEditIntent, type FollowingRuleSnapshot } from '@/lib/following-edit'
import { ALLOWED_LABEL_COLORS } from '@/lib/label-colors'
import { isReminderOffsetList } from '@/lib/event-reminder-options'
import { deriveLunarAnchor, generateLunarOccurrenceDates, LunarRangeError, type LunarAnchor } from '@/lib/lunar-recurrence'
import {
  getDateInReminderTimeZone,
  getTodayInReminderTimeZone,
  isDateString,
  isValidRecurrenceFreq,
  mapEventRpcError,
  scheduleEventNotification,
  type RecurrenceInput,
} from '@/lib/event-api-helpers'

interface StoredRecurrenceRule {
  freq: RecurrenceFreq
  interval: number
  end_date: string | null
  lunar_month: number | null
  lunar_day: number | null
  lunar_leap: boolean | null
}

function isStoredRecurrenceRule(value: unknown): value is StoredRecurrenceRule {
  if (typeof value !== 'object' || value === null) return false
  const rule = value as Partial<StoredRecurrenceRule>
  return isValidRecurrenceFreq(rule.freq) &&
    typeof rule.interval === 'number' && Number.isInteger(rule.interval) && rule.interval >= 1 &&
    (rule.end_date === null || (typeof rule.end_date === 'string' && isDateString(rule.end_date))) &&
    (rule.freq !== 'lunar_yearly' || (
      typeof rule.lunar_month === 'number' && Number.isInteger(rule.lunar_month) && rule.lunar_month >= 1 && rule.lunar_month <= 12 &&
      typeof rule.lunar_day === 'number' && Number.isInteger(rule.lunar_day) && rule.lunar_day >= 1 && rule.lunar_day <= 30 &&
      typeof rule.lunar_leap === 'boolean'
    ))
}

interface UpdateEventRequest {
  calendarId?: string | null
  title?: string
  description?: string | null
  startAt?: string
  endAt?: string | null
  localStartDate?: string
  localEndDate?: string
  startTime?: string | null
  endTime?: string | null
  isAllDay?: boolean
  reminderOffsets?: number[]
  labelColor?: string | null
  recurrence?: RecurrenceInput | null
  expectedSeriesId?: string
  expectedRevision?: string
  followingIntent?: FollowingEditIntent
  expectedRule?: FollowingRuleSnapshot
  // series-only
  scope?: RecurrenceScope
  anchorOccurrenceDate?: string | null
}

type ReminderRpcArgs = {
  p_reminder_minutes: number[] | null
  p_use_reminder_offsets?: true
}

type UpdateResult = {
  is_changed: boolean
  family_id: string
  new_calendar_id: string | null
  new_title: string
  new_start_at: string
  series_id?: string | null
  scope?: string | null
}

type DeleteResult = {
  family_id: string
  calendar_id: string | null
  title: string
  start_at: string
  series_id?: string | null
  scope?: string | null
}

function getIsoDatePart(value: string): string {
  return new Date(value).toISOString().slice(0, 10)
}

function scheduleUpdatedNotification(
  actorUserId: string,
  eventId: string,
  result: UpdateResult,
  eventIsAllDay?: boolean,
  always = false
): void {
  if (!always && !result.is_changed) return
  scheduleEventNotification({
    familyId: result.family_id,
    calendarId: result.new_calendar_id,
    actorUserId,
    action: 'updated',
    eventId,
    eventTitle: result.new_title,
    eventStartAt: result.new_start_at,
    eventIsAllDay,
  })
}

function getRegularConversionError(body: UpdateEventRequest, offsets: number[] | undefined): string | null {
  const recurrence = body.recurrence
  if (!recurrence || !body.title?.trim() || !body.startAt || !body.endAt
      || !isDateString(body.localStartDate) || !isDateString(body.localEndDate)
      || typeof body.isAllDay !== 'boolean' || offsets === undefined) {
    return 'Invalid recurrence conversion request'
  }
  if (body.localStartDate < getTodayInReminderTimeZone()) {
    return 'Past events cannot be converted to recurring events'
  }
  if (body.localStartDate !== body.localEndDate) {
    return 'Multi-day events cannot be converted to recurring events'
  }

  const startAt = new Date(body.startAt)
  const endAt = new Date(body.endAt)
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt < startAt) {
    return 'Invalid event range'
  }
  if (
    getDateInReminderTimeZone(startAt) !== body.localStartDate
    || getDateInReminderTimeZone(endAt) !== body.localEndDate
  ) {
    return 'Invalid local event date'
  }
  if (!isValidRecurrenceFreq(recurrence.freq)) {
    return 'Invalid recurrence frequency'
  }
  if (!Number.isInteger(recurrence.interval) || recurrence.interval < 1) {
    return 'Invalid recurrence interval'
  }
  if (recurrence.freq === 'lunar_yearly' && recurrence.interval !== 1) {
    return 'Invalid recurrence interval'
  }

  if (recurrence.freq === 'weekly' && recurrence.daysOfWeek?.length) {
    const uniqueDays = new Set(recurrence.daysOfWeek)
    if (
      uniqueDays.size !== recurrence.daysOfWeek.length
      || recurrence.daysOfWeek.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
    ) {
      return 'Invalid recurrence days'
    }

    const startDay = new Date(`${body.localStartDate}T00:00:00Z`).getUTCDay()
    if (!uniqueDays.has(startDay)) {
      return 'The recurrence days must include the event start day'
    }
  }

  if (
    recurrence.freq === 'monthly'
    && recurrence.dayOfMonth !== undefined
    && recurrence.dayOfMonth !== null
    && (!Number.isInteger(recurrence.dayOfMonth) || recurrence.dayOfMonth < 1 || recurrence.dayOfMonth > 31)
  ) {
    return 'Invalid recurrence day of month'
  }

  if (
    recurrence.endDate !== undefined
    && recurrence.endDate !== null
    && (!isDateString(recurrence.endDate)
      || !isRecurrenceEndDateValid(recurrence.freq, body.localStartDate, recurrence.endDate))
  ) {
    return 'Invalid recurrence end date'
  }

  return null
}

async function handleRegularEventConversion(
  actorUserId: string,
  eventId: string,
  body: UpdateEventRequest,
  offsets: number[] | undefined,
  reminderArgs: ReminderRpcArgs
): Promise<NextResponse> {
  const validationError = getRegularConversionError(body, offsets)
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 })
  }

  const baseRpcArgs = {
    p_actor_user_id:    actorUserId,
    p_event_id:         eventId,
    p_calendar_id:      body.calendarId ?? null,
    p_title:            body.title!,
    p_description:      body.description ?? null,
    p_start_at:         body.startAt!,
    p_end_at:           body.endAt!,
    p_local_start_date: body.localStartDate!,
    p_local_end_date:   body.localEndDate!,
    p_is_all_day:       body.isAllDay!,
    ...reminderArgs,
    p_reminder_minutes: offsets!,
    p_end_date:         body.recurrence!.endDate ?? null,
    p_label_color:      body.labelColor ?? null,
    p_today:            getTodayInReminderTimeZone(),
  }

  let result: unknown
  let error: { message: string } | null

  if (body.recurrence!.freq === 'lunar_yearly') {
    let anchor: LunarAnchor
    let occurrenceDates: string[]
    try {
      anchor = deriveLunarAnchor(body.localStartDate!)
      if ((body.recurrence!.lunarMonth != null && body.recurrence!.lunarMonth !== anchor.month)
          || (body.recurrence!.lunarDay != null && body.recurrence!.lunarDay !== anchor.day)
          || (body.recurrence!.lunarLeap != null && body.recurrence!.lunarLeap !== anchor.leap)) {
        return NextResponse.json({ error: 'Invalid lunar anchor' }, { status: 400 })
      }
      occurrenceDates = generateLunarOccurrenceDates({
        anchor, startDate: body.localStartDate!, endDate: body.recurrence!.endDate ?? null,
      })
    } catch (e) {
      if (e instanceof LunarRangeError) {
        return NextResponse.json({ error: e.message, code: e.code }, { status: 400 })
      }
      throw e
    }
    const response = await supabaseAdmin.rpc('convert_lunar_event_to_recurring_series_authorized', {
      ...baseRpcArgs,
      p_lunar_month:      anchor.month,
      p_lunar_day:        anchor.day,
      p_lunar_leap:       anchor.leap,
      p_occurrence_dates: occurrenceDates,
    })
    result = response.data
    error = response.error
  } else {
    const response = await supabaseAdmin.rpc('convert_event_to_recurring_series_authorized', {
      ...baseRpcArgs,
      p_freq:         body.recurrence!.freq,
      p_interval:     body.recurrence!.interval,
      p_days_of_week: body.recurrence!.daysOfWeek ?? [],
      p_day_of_month: body.recurrence!.dayOfMonth ?? null,
    })
    result = response.data
    error = response.error
  }

  if (error) {
    return mapEventRpcError(
      error.message,
      {
        not_found: { error: 'Event not found', status: 404 },
        already_recurring: { error: 'Event is already recurring', status: 409 },
        forbidden: { error: 'Forbidden', status: 403 },
        past_event: { error: 'Past events cannot be converted to recurring events', status: 400 },
        multi_day_event: { error: 'Multi-day events cannot be converted to recurring events', status: 400 },
        start_day_not_selected: { error: 'The recurrence days must include the event start day', status: 400 },
      },
      'Failed to convert event to recurring series',
      { prefix: 'invalid_', error: 'Invalid recurrence conversion request', status: 400 }
    )
  }

  scheduleUpdatedNotification(actorUserId, eventId, result as UpdateResult, body.isAllDay, true)
  return new NextResponse(null, { status: 204 })
}

async function handleFollowingSeriesUpdate(
  actorUserId: string,
  eventId: string,
  body: UpdateEventRequest,
  offsets: number[] | undefined
): Promise<NextResponse> {
  const cutoff = body.anchorOccurrenceDate
  const intent = body.followingIntent
  // A tab opened on the old app cannot say which revision it edited. Never turn it into an unguarded update.
  if (!body.expectedSeriesId || !body.expectedRevision || !intent || !body.expectedRule) {
    return NextResponse.json({ error: FOLLOWING_CONFLICT_MESSAGE }, { status: 409 })
  }
  if (!cutoff || !isDateString(cutoff) || !isDateString(body.localStartDate) || !isDateString(body.localEndDate)
      || !body.startAt || !body.endAt || !Number.isFinite(Date.parse(body.startAt)) || !Number.isFinite(Date.parse(body.endAt))
      || !Number.isFinite(Date.parse(body.expectedRevision)) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.expectedSeriesId)
      || typeof intent.startDateChanged !== 'boolean' || typeof intent.clockChanged !== 'boolean' || typeof intent.durationChanged !== 'boolean'
      || getDateInReminderTimeZone(new Date(body.startAt)) !== body.localStartDate || getDateInReminderTimeZone(new Date(body.endAt)) !== body.localEndDate
      || Date.parse(body.endAt) < Date.parse(body.startAt)) {
    return NextResponse.json({ error: 'Invalid following edit' }, { status: 400 })
  }

  const target = intent.startDateChanged ? body.localStartDate! : cutoff
  const requested = body.recurrence
  if (requested && (!isValidRecurrenceFreq(requested.freq)
      || !Number.isInteger(requested.interval) || requested.interval < 1 || requested.interval > 32767
      || (requested.endDate != null && (!isDateString(requested.endDate) || !isRecurrenceEndDateValid(requested.freq, target, requested.endDate))))) {
    return NextResponse.json({ error: 'Invalid recurrence rule' }, { status: 400 })
  }

  // The server supplies lunar dates, never a client-supplied occurrence list.
  let lunarDates: string[] | null = null
  let rule = requested ? { ...requested, endDate: requested.endDate ?? null } : null
  const { data: stored, error: readError } = await supabaseAdmin.rpc('get_following_event_rule_authorized', {
    p_actor_user_id: actorUserId, p_event_id: eventId, p_anchor_date: cutoff,
  })
  if (readError || !isStoredRecurrenceRule(stored)) {
    const status = readError?.message === 'forbidden' ? 403 : readError?.message === 'not_found' ? 404 : 500
    return NextResponse.json({ error: 'Cannot load recurring event' }, { status })
  }
  if (stored.freq === 'lunar_yearly' && target !== cutoff && (!requested || requested.freq === 'lunar_yearly')) {
    return NextResponse.json({ error: 'Invalid lunar change' }, { status: 400 })
  }
  if (requested?.freq === 'lunar_yearly') {
    try {
      const actual = deriveLunarAnchor(target)
      if ((stored.freq === 'lunar_yearly' && target !== cutoff) || requested.interval !== 1) {
        return NextResponse.json({ error: 'Invalid lunar change' }, { status: 400 })
      }
      const lunar: LunarAnchor = stored.freq === 'lunar_yearly' ? {
        ...actual, month: stored.lunar_month!, day: stored.lunar_day!, leap: stored.lunar_leap!,
      } : actual
      if ((requested.lunarMonth != null && requested.lunarMonth !== lunar.month)
        || (requested.lunarDay != null && requested.lunarDay !== lunar.day)
        || (requested.lunarLeap != null && requested.lunarLeap !== lunar.leap)) {
        return NextResponse.json({ error: 'Invalid lunar anchor' }, { status: 400 })
      }
      rule = { ...requested, endDate: requested.endDate ?? null, lunarMonth: lunar.month, lunarDay: lunar.day, lunarLeap: lunar.leap }
      lunarDates = generateLunarOccurrenceDates({ anchor: lunar, startDate: target, endDate: requested.endDate ?? null })
    } catch (error) {
      if (error instanceof LunarRangeError) return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
      throw error
    }
  }

  const wanted = {
    ...('title' in body ? { title: body.title } : {}),
    ...('description' in body ? { description: body.description } : {}),
    ...('calendarId' in body ? { calendarId: body.calendarId } : {}),
    ...('labelColor' in body ? { labelColor: body.labelColor } : {}),
    ...('isAllDay' in body ? { isAllDay: body.isAllDay } : {}),
    ...(offsets !== undefined ? { reminderOffsets: offsets } : {}),
    startAt: body.startAt, endAt: body.endAt,
    startDateChanged: intent.startDateChanged, expectedRule: body.expectedRule,
    clockChanged: intent.clockChanged, durationChanged: intent.durationChanged,
  }
  const { data, error } = await supabaseAdmin.rpc('apply_following_event_edit_authorized', {
    actor: actorUserId, anchor: eventId, expected_series: body.expectedSeriesId, expected_revision: body.expectedRevision,
    cutoff, first_day: target, wanted, rule_patch: rule, lunar_dates: lunarDates,
  })
  if (error) {
    return mapEventRpcError(
      error.message,
      {
        stale_following_edit: { error: FOLLOWING_CONFLICT_MESSAGE, status: 409 },
        following_conflict: { error: FOLLOWING_CONFLICT_MESSAGE, status: 409 },
        incompatible_start: { error: FOLLOWING_CONFLICT_MESSAGE, status: 409 },
        unsupported_following_change: { error: FOLLOWING_CONFLICT_MESSAGE, status: 409 },
        forbidden: { error: 'Forbidden', status: 403 },
        not_found: { error: 'Event not found', status: 404 },
        invalid_end_date: { error: 'Invalid following edit', status: 400 },
        invalid_event_range: { error: 'Invalid following edit', status: 400 },
        invalid_reminder_offsets: { error: 'Invalid following edit', status: 400 },
        invalid_recurrence: { error: 'Invalid following edit', status: 400 },
        invalid_title: { error: 'Invalid following edit', status: 400 },
      },
      'Failed to split recurring event'
    )
  }

  scheduleUpdatedNotification(actorUserId, eventId, data as UpdateResult, body.isAllDay)
  return new NextResponse(null, { status: 204 })
}

async function handleSeriesUpdate(
  actorUserId: string,
  eventId: string,
  scope: RecurrenceScope,
  body: UpdateEventRequest,
  reminderArgs: ReminderRpcArgs
): Promise<NextResponse> {
  const startTime = body.startTime ?? (body.startAt ? new Date(body.startAt).toISOString().slice(11, 19) : null)
  const endTime = body.endTime ?? (body.endAt ? new Date(body.endAt).toISOString().slice(11, 19) : null)

  const { data: result, error } = await supabaseAdmin.rpc('update_series_authorized', {
    p_actor_user_id:          actorUserId,
    p_event_id:               eventId,
    p_scope:                  scope,
    p_anchor_occurrence_date: body.anchorOccurrenceDate ?? null,
    p_title:                  body.title ?? null,
    p_description:            body.description ?? null,
    p_has_description:        'description' in body,
    p_start_at:               body.startAt ?? null,
    p_end_at:                 body.endAt ?? null,
    p_has_end_at:             'endAt' in body,
    p_start_time:             startTime,
    p_end_time:               endTime,
    p_is_all_day:             body.isAllDay ?? null,
    p_calendar_id:            body.calendarId ?? null,
    p_has_calendar_id:        'calendarId' in body,
    ...reminderArgs,
    p_label_color:            body.labelColor ?? null,
    p_has_label_color:        'labelColor' in body,
  })

  if (error) {
    return mapEventRpcError(
      error.message,
      {
        invalid_reminder_offsets: { error: 'Invalid reminder offsets', status: 400 },
        not_found: { error: 'Event not found', status: 404 },
        not_series_event: { error: 'Not a series event', status: 400 },
        forbidden: { error: 'Forbidden', status: 403 },
      },
      'Failed to update recurring event'
    )
  }

  scheduleUpdatedNotification(actorUserId, eventId, result as UpdateResult, body.isAllDay)
  return new NextResponse(null, { status: 204 })
}

async function handleSingleEventUpdate(
  actorUserId: string,
  eventId: string,
  body: UpdateEventRequest,
  reminderArgs: ReminderRpcArgs
): Promise<NextResponse> {
  const { data: result, error } = await supabaseAdmin.rpc('update_event_authorized', {
    p_actor_user_id:    actorUserId,
    p_event_id:         eventId,
    p_title:            body.title ?? null,
    p_description:      body.description ?? null,
    p_has_description:  'description' in body,
    p_start_at:         body.startAt ?? null,
    p_end_at:           body.endAt ?? null,
    p_has_end_at:       'endAt' in body,
    p_is_all_day:       body.isAllDay ?? null,
    p_calendar_id:      body.calendarId ?? null,
    p_has_calendar_id:  'calendarId' in body,
    ...reminderArgs,
    p_label_color:      body.labelColor ?? null,
    p_has_label_color:  'labelColor' in body,
  })

  if (error) {
    return mapEventRpcError(
      error.message,
      {
        invalid_reminder_offsets: { error: 'Invalid reminder offsets', status: 400 },
        not_found: { error: 'Event not found', status: 404 },
        forbidden: { error: 'Forbidden', status: 403 },
      },
      'Failed to update event'
    )
  }

  scheduleUpdatedNotification(actorUserId, eventId, result as UpdateResult, body.isAllDay)
  return new NextResponse(null, { status: 204 })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actorUserId = await getAuthenticatedUserId(req)
  if (!actorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id: eventId } = await params
  const body = (await req.json()) as UpdateEventRequest
  const usesOffsets = 'reminderOffsets' in body
  const rawOffsets = body.reminderOffsets
  if (rawOffsets !== undefined && !isReminderOffsetList(rawOffsets)) {
    return NextResponse.json({ error: 'Invalid reminder offsets' }, { status: 400 })
  }
  const offsets = rawOffsets === undefined ? undefined : [...new Set(rawOffsets)]
  const reminderArgs: ReminderRpcArgs = {
    p_reminder_minutes: offsets ?? null,
    ...(usesOffsets ? { p_use_reminder_offsets: true } : {}),
  }

  const scope = body.scope
  if (scope !== undefined && !VALID_SCOPES.includes(scope)) {
    return NextResponse.json({ error: 'Invalid scope' }, { status: 400 })
  }

  if ('labelColor' in body && body.labelColor !== null && body.labelColor !== undefined
      && !ALLOWED_LABEL_COLORS.has(body.labelColor)) {
    return NextResponse.json({ error: 'Invalid label color' }, { status: 400 })
  }
  if (scope === 'following' && !body.anchorOccurrenceDate) {
    return NextResponse.json({ error: 'anchorOccurrenceDate required for following scope' }, { status: 400 })
  }

  const requestedOccurrenceDate = body.localStartDate ?? (body.startAt ? getIsoDatePart(body.startAt) : null)
  const isScopedDateChange = Boolean(
    scope &&
    scope !== 'single' &&
    requestedOccurrenceDate &&
    body.anchorOccurrenceDate &&
    requestedOccurrenceDate !== body.anchorOccurrenceDate
  )
  if (isScopedDateChange && scope !== 'following') {
    return NextResponse.json(
      { error: 'Changing occurrence date is only supported for following scope' },
      { status: 400 }
    )
  }

  if (!scope && body.recurrence) {
    return handleRegularEventConversion(actorUserId, eventId, body, offsets, reminderArgs)
  }
  if (scope === 'following') {
    return handleFollowingSeriesUpdate(actorUserId, eventId, body, offsets)
  }
  if (scope) {
    return handleSeriesUpdate(actorUserId, eventId, scope, body, reminderArgs)
  }
  return handleSingleEventUpdate(actorUserId, eventId, body, reminderArgs)
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actorUserId = await getAuthenticatedUserId(req)
  if (!actorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id: eventId } = await params
  const url   = new URL(req.url)
  const scope = url.searchParams.get('scope') as RecurrenceScope | null
  const anchorOccurrenceDate = url.searchParams.get('anchorOccurrenceDate')

  if (scope !== null && !VALID_SCOPES.includes(scope)) {
    return NextResponse.json({ error: 'Invalid scope' }, { status: 400 })
  }
  if (scope === 'following' && !anchorOccurrenceDate) {
    return NextResponse.json({ error: 'anchorOccurrenceDate required for following scope' }, { status: 400 })
  }

  const { data: deleted, error } = scope
    ? await supabaseAdmin.rpc('delete_series_authorized', {
        p_actor_user_id:          actorUserId,
        p_event_id:               eventId,
        p_scope:                  scope,
        p_anchor_occurrence_date: scope === 'single' ? null : (anchorOccurrenceDate ?? null),
      })
    : await supabaseAdmin.rpc('delete_event_authorized', {
        p_actor_user_id: actorUserId,
        p_event_id:      eventId,
      })

  if (error) {
    return mapEventRpcError(
      error.message,
      {
        not_found: { error: 'Event not found', status: 404 },
        not_series_event: { error: 'Not a series event', status: 400 },
        forbidden: { error: 'Forbidden', status: 403 },
      },
      scope && scope !== 'single' ? 'Failed to delete series events' : 'Failed to delete event'
    )
  }

  const { family_id, calendar_id, title, start_at } = deleted as DeleteResult
  scheduleEventNotification({
    familyId: family_id,
    calendarId: calendar_id,
    actorUserId,
    action: 'deleted',
    eventTitle: title,
    eventStartAt: start_at,
  })

  return new NextResponse(null, { status: 204 })
}
