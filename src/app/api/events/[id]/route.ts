import { after, NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUserId } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { sendEventNotification } from '@/lib/push-utils'
import type { RecurrenceFreq, RecurrenceScope } from '@/types/recurrence'
import { isRecurrenceEndDateValid, VALID_SCOPES } from '@/types/recurrence'
import { FOLLOWING_CONFLICT_MESSAGE, type FollowingEditIntent, type FollowingRuleSnapshot } from '@/lib/following-edit'
import { ALLOWED_LABEL_COLORS } from '@/lib/label-colors'
import { REMINDER_TIME_ZONE } from '@/lib/reminders'
import { isReminderOffsetList } from '@/lib/event-reminder-options'
import { deriveLunarAnchor, generateLunarOccurrenceDates, LunarRangeError, type LunarAnchor } from '@/lib/lunar-recurrence'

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
  return (rule.freq === 'daily' || rule.freq === 'weekly' || rule.freq === 'monthly' ||
      rule.freq === 'yearly' || rule.freq === 'lunar_yearly') &&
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
  reminderMinutes?: number[]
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

function getTodayInReminderTimeZone(): string {
  return getDateInReminderTimeZone(new Date())
}

function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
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
  if (!['daily', 'weekly', 'monthly', 'yearly', 'lunar_yearly'].includes(recurrence.freq)) {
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

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actorUserId = await getAuthenticatedUserId(req)
  if (!actorUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id: eventId } = await params
  const body = (await req.json()) as UpdateEventRequest
  const usesOffsets = 'reminderOffsets' in body
  const rawOffsets = usesOffsets ? body.reminderOffsets : body.reminderMinutes
  if (rawOffsets !== undefined && !isReminderOffsetList(rawOffsets)) {
    return NextResponse.json({ error: 'Invalid reminder offsets' }, { status: 400 })
  }
  const offsets = rawOffsets === undefined ? undefined : [...new Set(rawOffsets)]
  const reminderArgs = {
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

  // ── Regular event -> recurring series ─────────────────────
  if (!scope && body.recurrence) {
    const validationError = getRegularConversionError(body, offsets)
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 })
    }

    let rpcName: 'convert_event_to_recurring_series_authorized' | 'convert_lunar_event_to_recurring_series_authorized' = 'convert_event_to_recurring_series_authorized'
    let rpcArgs: Record<string, unknown> = {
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
      p_freq:             body.recurrence.freq,
      p_interval:         body.recurrence.interval,
      p_days_of_week:     body.recurrence.daysOfWeek ?? [],
      p_day_of_month:     body.recurrence.dayOfMonth ?? null,
      p_end_date:         body.recurrence.endDate ?? null,
      p_label_color:      body.labelColor ?? null,
      p_today:            getTodayInReminderTimeZone(),
    }
    if (body.recurrence.freq === 'lunar_yearly') {
      let anchor: LunarAnchor
      let occurrenceDates: string[]
      try {
        anchor = deriveLunarAnchor(body.localStartDate!)
        if ((body.recurrence.lunarMonth != null && body.recurrence.lunarMonth !== anchor.month)
            || (body.recurrence.lunarDay != null && body.recurrence.lunarDay !== anchor.day)
            || (body.recurrence.lunarLeap != null && body.recurrence.lunarLeap !== anchor.leap)) {
          return NextResponse.json({ error: 'Invalid lunar anchor' }, { status: 400 })
        }
        occurrenceDates = generateLunarOccurrenceDates({
          anchor, startDate: body.localStartDate!, endDate: body.recurrence.endDate ?? null,
        })
      } catch (e) {
        if (e instanceof LunarRangeError) {
          return NextResponse.json({ error: e.message, code: e.code }, { status: 400 })
        }
        throw e
      }
      rpcName = 'convert_lunar_event_to_recurring_series_authorized'
      rpcArgs = {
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
        p_lunar_month:      anchor.month,
        p_lunar_day:        anchor.day,
        p_lunar_leap:       anchor.leap,
        p_end_date:         body.recurrence.endDate ?? null,
        p_occurrence_dates: occurrenceDates,
        p_label_color:      body.labelColor ?? null,
        p_today:            getTodayInReminderTimeZone(),
      }
    }
    const { data: result, error } = await supabaseAdmin.rpc(rpcName, rpcArgs as never)

    if (error) {
      if (error.message === 'not_found') return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      if (error.message === 'already_recurring') return NextResponse.json({ error: 'Event is already recurring' }, { status: 409 })
      if (error.message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      if (error.message === 'past_event') return NextResponse.json({ error: 'Past events cannot be converted to recurring events' }, { status: 400 })
      if (error.message === 'multi_day_event') return NextResponse.json({ error: 'Multi-day events cannot be converted to recurring events' }, { status: 400 })
      if (error.message === 'start_day_not_selected') return NextResponse.json({ error: 'The recurrence days must include the event start day' }, { status: 400 })
      if (error.message.startsWith('invalid_')) return NextResponse.json({ error: 'Invalid recurrence conversion request' }, { status: 400 })
      return NextResponse.json({ error: 'Failed to convert event to recurring series' }, { status: 500 })
    }

    const { family_id, new_calendar_id, new_title, new_start_at } = result as UpdateResult
    after(async () => {
      await sendEventNotification({
        familyId: family_id,
        calendarId: new_calendar_id,
        actorUserId,
        action: 'updated',
        eventTitle: new_title,
        eventStartAt: new_start_at,
      })
    })
    return new NextResponse(null, { status: 204 })
  }

  if (scope === 'following') {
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
    if (requested && (!['daily', 'weekly', 'monthly', 'yearly', 'lunar_yearly'].includes(requested.freq)
        || !Number.isInteger(requested.interval) || requested.interval < 1 || requested.interval > 32767
        || (requested.endDate != null && (!isDateString(requested.endDate) || !isRecurrenceEndDateValid(requested.freq, target, requested.endDate))))) {
      return NextResponse.json({ error: 'Invalid recurrence rule' }, { status: 400 })
    }
    // The server supplies lunar dates, never a client-supplied occurrence list.
    let lunarDates: string[] | null = null
    let rule = requested ? { ...requested, endDate: requested.endDate ?? null } : null
    const {data: stored, error: readError} = await supabaseAdmin.rpc('get_following_event_rule_authorized', {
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
      ...('title' in body ? {title: body.title} : {}),
      ...('description' in body ? {description: body.description} : {}),
      ...('calendarId' in body ? {calendarId: body.calendarId} : {}),
      ...('labelColor' in body ? {labelColor: body.labelColor} : {}),
      ...('isAllDay' in body ? {isAllDay: body.isAllDay} : {}),
      ...(offsets !== undefined ? {reminderOffsets: offsets} : {}),
      startAt: body.startAt, endAt: body.endAt,
      startDateChanged: intent.startDateChanged, expectedRule: body.expectedRule,
      clockChanged: intent.clockChanged, durationChanged: intent.durationChanged,
    }
    const { data, error } = await supabaseAdmin.rpc('apply_following_event_edit_authorized', {
      actor: actorUserId, anchor: eventId, expected_series: body.expectedSeriesId, expected_revision: body.expectedRevision,
      cutoff, first_day: target, wanted, rule_patch: rule, lunar_dates: lunarDates,
    })
    if (error) {
      if (['stale_following_edit', 'following_conflict', 'incompatible_start', 'unsupported_following_change'].includes(error.message)) {
        return NextResponse.json({ error: FOLLOWING_CONFLICT_MESSAGE }, { status: 409 })
      }
      if (error.message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      if (error.message === 'not_found') return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      if (['invalid_end_date', 'invalid_event_range', 'invalid_reminder_offsets', 'invalid_recurrence', 'invalid_title'].includes(error.message)) {
        return NextResponse.json({ error: 'Invalid following edit' }, { status: 400 })
      }
      return NextResponse.json({ error: 'Failed to split recurring event' }, { status: 500 })
    }
    const result = data as UpdateResult
    if (result.is_changed) {
      after(async () => sendEventNotification({familyId: result.family_id, calendarId: result.new_calendar_id,
        actorUserId, action: 'updated', eventTitle: result.new_title, eventStartAt: result.new_start_at}))
    }
    return new NextResponse(null, {status: 204})
  }

  // ── Series update ────────────────────────────────────────
  if (scope) {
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
      if (error.message === 'invalid_reminder_offsets') return NextResponse.json({ error: 'Invalid reminder offsets' }, { status: 400 })
      if (error.message === 'not_found')       return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      if (error.message === 'not_series_event') return NextResponse.json({ error: 'Not a series event' }, { status: 400 })
      if (error.message === 'forbidden')       return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      return NextResponse.json({ error: 'Failed to update recurring event' }, { status: 500 })
    }

    const { is_changed, family_id, new_calendar_id, new_title, new_start_at } = result as UpdateResult
    if (is_changed) {
      after(async () => {
        await sendEventNotification({
          familyId: family_id,
          calendarId: new_calendar_id,
          actorUserId,
          action: 'updated',
          eventTitle: new_title,
          eventStartAt: new_start_at,
        })
      })
    }
    return new NextResponse(null, { status: 204 })
  }

  // ── Single event update ───────────────────────────────────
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
    if (error.message === 'invalid_reminder_offsets') return NextResponse.json({ error: 'Invalid reminder offsets' }, { status: 400 })
    if (error.message === 'not_found') return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    if (error.message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    return NextResponse.json({ error: 'Failed to update event' }, { status: 500 })
  }

  const { is_changed, family_id, new_calendar_id, new_title, new_start_at } = result as UpdateResult
  if (is_changed) {
    after(async () => {
      await sendEventNotification({
        familyId: family_id,
        calendarId: new_calendar_id,
        actorUserId,
        action: 'updated',
        eventTitle: new_title,
        eventStartAt: new_start_at,
      })
    })
  }

  return new NextResponse(null, { status: 204 })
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

  // ── Series delete ────────────────────────────────────────
  if (scope && scope !== 'single') {
    const { data: deleted, error } = await supabaseAdmin.rpc('delete_series_authorized', {
      p_actor_user_id:          actorUserId,
      p_event_id:               eventId,
      p_scope:                  scope,
      p_anchor_occurrence_date: anchorOccurrenceDate ?? null,
    })

    if (error) {
      if (error.message === 'not_found')       return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      if (error.message === 'not_series_event') return NextResponse.json({ error: 'Not a series event' }, { status: 400 })
      if (error.message === 'forbidden')       return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      return NextResponse.json({ error: 'Failed to delete series events' }, { status: 500 })
    }

    const { family_id, calendar_id, title, start_at } = deleted as DeleteResult
    after(async () => {
      await sendEventNotification({
        familyId: family_id,
        calendarId: calendar_id,
        actorUserId,
        action: 'deleted',
        eventTitle: title,
        eventStartAt: start_at,
      })
    })
    return new NextResponse(null, { status: 204 })
  }

  // ── Single event delete ──────────────────────────────────
  if (scope === 'single') {
    const { data: deleted, error } = await supabaseAdmin.rpc('delete_series_authorized', {
      p_actor_user_id:          actorUserId,
      p_event_id:               eventId,
      p_scope:                  'single',
      p_anchor_occurrence_date: null,
    })

    if (error) {
      if (error.message === 'not_found')  return NextResponse.json({ error: 'Event not found' }, { status: 404 })
      if (error.message === 'forbidden')  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      return NextResponse.json({ error: 'Failed to delete event' }, { status: 500 })
    }

    const { family_id, calendar_id, title, start_at } = deleted as DeleteResult
    after(async () => {
      await sendEventNotification({
        familyId: family_id,
        calendarId: calendar_id,
        actorUserId,
        action: 'deleted',
        eventTitle: title,
        eventStartAt: start_at,
      })
    })
    return new NextResponse(null, { status: 204 })
  }

  // ── Regular (non-series) hard delete ─────────────────────
  const { data: deleted, error } = await supabaseAdmin.rpc('delete_event_authorized', {
    p_actor_user_id: actorUserId,
    p_event_id:      eventId,
  })

  if (error) {
    if (error.message === 'not_found') return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    if (error.message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    return NextResponse.json({ error: 'Failed to delete event' }, { status: 500 })
  }

  const { family_id, calendar_id, title, start_at } = deleted as DeleteResult
  after(async () => {
    await sendEventNotification({
      familyId: family_id,
      calendarId: calendar_id,
      actorUserId,
      action: 'deleted',
      eventTitle: title,
      eventStartAt: start_at,
    })
  })

  return new NextResponse(null, { status: 204 })
}
