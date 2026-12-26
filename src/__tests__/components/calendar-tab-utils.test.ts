import {
  calendarFilterKey,
  getUtcTimePart,
  getVisibleEventRange,
  isEventInRange,
  readStoredFilter,
  saveStoredFilter,
} from '@/components/calendar/calendar-tab-utils'
import type { CalendarEvent } from '@/lib/calendar'

const makeEvent = (overrides: Partial<CalendarEvent>): CalendarEvent => ({
  id: 'evt-1',
  family_id: 'fam-1',
  calendar_id: null,
  created_by: 'user-1',
  title: '테스트',
  description: null,
  start_at: '2026-04-15T09:00:00.000Z',
  end_at: '2026-04-15T10:00:00.000Z',
  is_all_day: false,
  is_cancelled: false,
  label_color: null,
  series_id: null,
  series_occurrence_date: null,
  created_at: '2026-04-01T00:00:00.000Z',
  updated_at: '2026-04-01T00:00:00.000Z',
  ...overrides,
})

describe('calendar-tab-utils', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('getVisibleEventRange returns family-scoped key and ordered bounds', () => {
    const range = getVisibleEventRange('fam-1', 2026, 3)
    expect(range.key.startsWith('fam-1:')).toBe(true)
    expect(range.start < range.endExclusive).toBe(true)
  })

  it('isEventInRange includes in-range events and multi-day all-day events overlapping start', () => {
    const start = new Date('2026-04-01T00:00:00.000Z')
    const endExclusive = new Date('2026-05-01T00:00:00.000Z')

    expect(isEventInRange(makeEvent({ start_at: '2026-04-15T09:00:00.000Z' }), start, endExclusive)).toBe(true)
    expect(isEventInRange(makeEvent({ start_at: '2026-05-01T00:00:00.000Z' }), start, endExclusive)).toBe(false)
    expect(isEventInRange(makeEvent({
      start_at: '2026-03-30T00:00:00.000Z',
      end_at: '2026-04-02T00:00:00.000Z',
      is_all_day: true,
    }), start, endExclusive)).toBe(true)
    expect(isEventInRange(makeEvent({
      start_at: '2026-03-30T00:00:00.000Z',
      end_at: '2026-03-31T00:00:00.000Z',
      is_all_day: true,
    }), start, endExclusive)).toBe(false)
  })

  it('readStoredFilter and saveStoredFilter round-trip calendar IDs safely', () => {
    expect(readStoredFilter('fam-1')).toBeNull()
    saveStoredFilter('fam-1', new Set(['cal-1', 'cal-2']))
    expect(readStoredFilter('fam-1')).toEqual(new Set(['cal-1', 'cal-2']))

    localStorage.setItem(calendarFilterKey('fam-1'), 'not-json')
    expect(readStoredFilter('fam-1')).toBeNull()
  })

  it('getUtcTimePart extracts HH:MM:SS or returns null', () => {
    expect(getUtcTimePart('2026-04-15T09:30:45.000Z')).toBe('09:30:45')
    expect(getUtcTimePart(null)).toBeNull()
  })
})
