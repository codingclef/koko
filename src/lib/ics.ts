import type { CalendarEvent } from '@/lib/calendar'

const ICS_LINE_MAX_OCTETS = 75
const DEFAULT_TIMED_DURATION_MS = 60 * 60 * 1000
const DOWNLOAD_URL_REVOKE_MS = 60_000

function utf8ByteLength(char: string): number {
  const cp = char.codePointAt(0) ?? 0
  if (cp <= 0x7f) return 1
  if (cp <= 0x7ff) return 2
  if (cp <= 0xffff) return 3
  return 4
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

export function foldIcsLine(line: string): string {
  const chunks: string[] = []
  let current = ''
  let currentBytes = 0
  let limit = ICS_LINE_MAX_OCTETS

  for (const char of line) {
    const bytes = utf8ByteLength(char)
    if (currentBytes + bytes > limit && current.length > 0) {
      chunks.push(current)
      current = char
      currentBytes = bytes
      limit = ICS_LINE_MAX_OCTETS - 1 // Continuation lines start with a 1-byte space.
    } else {
      current += char
      currentBytes += bytes
    }
  }

  chunks.push(current)
  return chunks.join('\r\n ')
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatIcsDateLocal(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
}

function addOneLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
}

function formatIcsDateTimeUtc(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  )
}

export function sanitizeIcsFilename(calendarName: string): string {
  const cleaned = calendarName
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 60)
    .replace(/\.+$/g, '')
    .trim()

  return `${cleaned || 'koko-calendar'}.ics`
}

export function buildCalendarIcs(
  calendarName: string,
  events: CalendarEvent[],
  now: Date = new Date()
): string {
  const dtStamp = formatIcsDateTimeUtc(now)
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Koko//Family Calendar//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
  ]

  const seenIds = new Set<string>()
  for (const event of events) {
    if (seenIds.has(event.id)) continue
    seenIds.add(event.id)

    const start = new Date(event.start_at)
    if (Number.isNaN(start.getTime())) continue

    lines.push('BEGIN:VEVENT')
    lines.push(`UID:${event.id}@koko.app`)
    lines.push(`DTSTAMP:${dtStamp}`)

    if (event.updated_at) {
      const updated = new Date(event.updated_at)
      if (!Number.isNaN(updated.getTime())) {
        lines.push(`LAST-MODIFIED:${formatIcsDateTimeUtc(updated)}`)
      }
    }

    if (event.is_all_day) {
      const parsedEnd = event.end_at ? new Date(event.end_at) : start
      const end = Number.isNaN(parsedEnd.getTime()) || parsedEnd < start ? start : parsedEnd
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateLocal(start)}`)
      lines.push(`DTEND;VALUE=DATE:${formatIcsDateLocal(addOneLocalDay(end))}`)
    } else {
      lines.push(`DTSTART:${formatIcsDateTimeUtc(start)}`)
      const parsedEnd = event.end_at ? new Date(event.end_at) : null
      if (!parsedEnd || Number.isNaN(parsedEnd.getTime())) {
        lines.push(`DTEND:${formatIcsDateTimeUtc(new Date(start.getTime() + DEFAULT_TIMED_DURATION_MS))}`)
      } else if (parsedEnd.getTime() > start.getTime()) {
        lines.push(`DTEND:${formatIcsDateTimeUtc(parsedEnd)}`)
      }
      // RFC 5545 §3.6.1 / §3.8.2.2: omit DTEND for zero-duration (end <= start) timed events.
    }

    lines.push(`SUMMARY:${escapeIcsText(event.title)}`)
    if (event.description?.trim()) {
      lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`)
    }
    lines.push('END:VEVENT')
  }

  lines.push('END:VCALENDAR')

  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}

export type ExportCalendarIcsResult = 'shared' | 'downloaded' | 'cancelled'

export async function exportCalendarIcs(
  calendarName: string,
  events: CalendarEvent[]
): Promise<ExportCalendarIcsResult> {
  const ics = buildCalendarIcs(calendarName, events)
  const filename = sanitizeIcsFilename(calendarName)

  if (
    typeof File !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    const file = new File([ics], filename, { type: 'text/calendar;charset=utf-8' })
    let canShareFile = false
    try {
      canShareFile = navigator.canShare({ files: [file] })
    } catch {
      canShareFile = false
    }

    if (canShareFile) {
      try {
        await navigator.share({ files: [file], title: calendarName })
        return 'shared'
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') {
          return 'cancelled'
        }
        // Fall through to direct download when share is blocked (e.g. expired user gesture on iOS).
      }
    }
  }

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_REVOKE_MS)
  }

  return 'downloaded'
}
