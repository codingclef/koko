import { getTodayInReminderTimeZone } from '@/lib/reminders'
import type { RecurrenceRule } from '@/types/recurrence'

// Date-only ISO strings use UTC, so a daylight-saving change cannot shift the day.
export function shiftDate(date: string, from: string, to: string): string {
  return new Date(Date.parse(date) + (Date.parse(to) - Date.parse(from))).toISOString().slice(0, 10)
}

export function buildTime(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function formatLocalDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatLocalTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function buildLocalDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time}`)
}

export function parseDate(isoString: string): string {
  const d = new Date(isoString)
  return formatLocalDate(d)
}

export function parseTime(isoString: string): string {
  const d = new Date(isoString)
  return formatLocalTime(d)
}

export function buildISO(date: string, time: string): string {
  return new Date(`${date}T${time}`).toISOString()
}

export function buildAllDayISO(date: string): string {
  return new Date(date + 'T00:00:00').toISOString()
}

export function isSameRecurrenceRule(a: RecurrenceRule | null, b: RecurrenceRule | null): boolean {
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

export function resolveDefaultLabelColor(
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

export function getRegularConversionError(
  isRegularEventEdit: boolean,
  recurrence: RecurrenceRule | null,
  startDate: string,
  endDate: string,
  today = getTodayInReminderTimeZone()
): string | null {
  if (!isRegularEventEdit || !recurrence) return null
  if (startDate < today) {
    return '과거 일정은 반복 일정으로 전환할 수 없어요.'
  }
  if (startDate !== endDate) {
    return '여러 날에 걸친 일정은 아직 반복 일정으로 전환할 수 없어요.'
  }
  if (
    recurrence.freq === 'weekly' &&
    recurrence.daysOfWeek?.length &&
    !recurrence.daysOfWeek.includes(new Date(`${startDate}T00:00:00Z`).getUTCDay())
  ) {
    return '반복 요일에 일정 시작 요일을 포함해주세요.'
  }
  return null
}
