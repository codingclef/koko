import { getCalendarGridRange } from '@/lib/calendar-grid'
import type { CalendarEvent, FamilyMember } from '@/lib/calendar'
import type { FollowingEditIntent, FollowingRuleSnapshot } from '@/lib/following-edit'
import type { RecurrenceRule, RecurrenceScope } from '@/types/recurrence'

export const MAX_EVENT_RANGE_CACHE = 12

export type FamilyMembersStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FamilyMembersState {
  familyId: string | null
  members: FamilyMember[]
  status: FamilyMembersStatus
}

export interface EventRangeRequest {
  promise: Promise<CalendarEvent[]>
  isCurrent: () => boolean
}

export interface RecurringEventCreateResult {
  seriesId: string
  eventCount: number
}

export interface CalendarEventSaveParams {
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
  recurrence: RecurrenceRule | null
  labelColor: string | null
  scope?: RecurrenceScope
}

export function getVisibleEventRange(familyId: string, year: number, month: number) {
  const { start, endExclusive } = getCalendarGridRange(year, month)
  return {
    key: `${familyId}:${start.toISOString()}:${endExclusive.toISOString()}`,
    start,
    endExclusive,
  }
}

export function isEventInRange(event: CalendarEvent, start: Date, endExclusive: Date) {
  const eventStart = new Date(event.start_at)
  if (eventStart >= endExclusive) return false
  if (eventStart >= start) return true
  if (!event.is_all_day || !event.end_at) return false
  return new Date(event.end_at) >= start
}

export function calendarFilterKey(familyId: string) {
  return `koko_calendar_filter_${familyId}`
}

export function readStoredFilter(familyId: string): Set<string> | null {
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

export function saveStoredFilter(familyId: string, ids: Set<string>) {
  try {
    localStorage.setItem(calendarFilterKey(familyId), JSON.stringify([...ids]))
  } catch {}
}

export function getUtcTimePart(isoString: string | null) {
  return isoString ? new Date(isoString).toISOString().slice(11, 19) : null
}
