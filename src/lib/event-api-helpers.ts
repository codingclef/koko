import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { sendEventNotification, type EventNotificationParams } from '@/lib/push-utils'
import { getTodayInReminderTimeZone, REMINDER_TIME_ZONE } from '@/lib/reminders'
import type { RecurrenceFreq } from '@/types/recurrence'

export { getTodayInReminderTimeZone }

export const VALID_RECURRENCE_FREQS: readonly RecurrenceFreq[] = [
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'lunar_yearly',
]

export interface RecurrenceInput {
  freq: RecurrenceFreq
  interval: number
  daysOfWeek?: number[]
  dayOfMonth?: number | null
  lunarMonth?: number | null
  lunarDay?: number | null
  lunarLeap?: boolean | null
  endDate?: string | null
}

export function isValidRecurrenceFreq(value: unknown): value is RecurrenceFreq {
  return typeof value === 'string' && (VALID_RECURRENCE_FREQS as readonly string[]).includes(value)
}

export function getDateInReminderTimeZone(date: Date): string {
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

export function isDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function scheduleEventNotification(params: EventNotificationParams): void {
  after(async () => {
    await sendEventNotification(params)
  })
}

export function scheduleRecurringSeriesCreatedNotification(params: {
  seriesId: string
  actorUserId: string
  eventTitle: string
  eventStartAt: string
  eventIsAllDay?: boolean
}): void {
  after(async () => {
    const { data: firstEvent } = await supabaseAdmin
      .from('events')
      .select('id, family_id, calendar_id')
      .eq('series_id', params.seriesId)
      .order('series_occurrence_date', { ascending: true })
      .limit(1)
      .single()

    if (firstEvent) {
      await sendEventNotification({
        familyId: firstEvent.family_id,
        calendarId: firstEvent.calendar_id,
        actorUserId: params.actorUserId,
        action: 'created',
        eventId: firstEvent.id,
        eventTitle: params.eventTitle,
        eventStartAt: params.eventStartAt,
        eventIsAllDay: params.eventIsAllDay,
      })
    }
  })
}

export interface RpcErrorResponseSpec {
  error: string
  status: number
}

export function mapEventRpcError(
  message: string,
  exactMatches: Record<string, RpcErrorResponseSpec>,
  fallbackError: string,
  prefixMatch?: { prefix: string; error: string; status: number }
): NextResponse {
  const matched = exactMatches[message]
  if (matched) {
    return NextResponse.json({ error: matched.error }, { status: matched.status })
  }
  if (prefixMatch && message.startsWith(prefixMatch.prefix)) {
    return NextResponse.json({ error: prefixMatch.error }, { status: prefixMatch.status })
  }
  return NextResponse.json({ error: fallbackError }, { status: 500 })
}
