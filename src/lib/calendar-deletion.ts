export class CalendarNotEmptyError extends Error {
  constructor() { super('calendar_not_empty') }
}

export function hideCalendarInBrowser(
  activeIds: ReadonlySet<string>, calendarIds: string[], calendarId: string
): Set<string> | null {
  const shown = activeIds.size ? calendarIds.filter((id) => activeIds.has(id)) : calendarIds
  if (!shown.includes(calendarId) || shown.length <= 1) return null
  return new Set(shown.filter((id) => id !== calendarId))
}
