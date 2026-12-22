import {
  buildTime,
  getRegularConversionError,
  isSameRecurrenceRule,
  resolveDefaultLabelColor,
  shiftDate,
} from '@/components/calendar/event-form-utils'

describe('event-form-utils', () => {
  it('shiftDate preserves day span across month boundaries', () => {
    expect(shiftDate('2026-04-30', '2026-04-28', '2026-05-01')).toBe('2026-05-03')
  })

  it('buildTime zero-pads hours and minutes', () => {
    expect(buildTime(9, 5)).toBe('09:05')
    expect(buildTime(14, 30)).toBe('14:30')
  })

  it('isSameRecurrenceRule compares rule fields regardless of daysOfWeek order', () => {
    expect(isSameRecurrenceRule(null, null)).toBe(true)
    expect(isSameRecurrenceRule({ freq: 'weekly', interval: 1, daysOfWeek: [1, 5] }, { freq: 'weekly', interval: 1, daysOfWeek: [5, 1] })).toBe(true)
    expect(isSameRecurrenceRule({ freq: 'weekly', interval: 1, daysOfWeek: [1] }, { freq: 'weekly', interval: 2, daysOfWeek: [1] })).toBe(false)
  })

  it('resolveDefaultLabelColor prefers explicit calendar preference including null over account fallback', () => {
    expect(resolveDefaultLabelColor('cal-1', { 'cal-1': null }, '#ef4444')).toBeNull()
    expect(resolveDefaultLabelColor('cal-1', { 'cal-1': '#3b82f6' }, '#ef4444')).toBe('#3b82f6')
    expect(resolveDefaultLabelColor('cal-2', { 'cal-1': '#3b82f6' }, '#ef4444')).toBe('#ef4444')
  })

  it('getRegularConversionError validates past date, multi-day span, and weekly start day', () => {
    expect(getRegularConversionError(false, { freq: 'daily', interval: 1 }, '2026-04-01', '2026-04-01', '2026-04-10')).toBeNull()
    expect(getRegularConversionError(true, { freq: 'daily', interval: 1 }, '2026-04-09', '2026-04-09', '2026-04-10')).toBe('과거 일정은 반복 일정으로 전환할 수 없어요.')
    expect(getRegularConversionError(true, { freq: 'daily', interval: 1 }, '2026-04-10', '2026-04-11', '2026-04-10')).toBe('여러 날에 걸친 일정은 아직 반복 일정으로 전환할 수 없어요.')
    // 2026-04-17 is Friday (day 5)
    expect(getRegularConversionError(true, { freq: 'weekly', interval: 1, daysOfWeek: [1, 3] }, '2026-04-17', '2026-04-17', '2026-04-10')).toBe('반복 요일에 일정 시작 요일을 포함해주세요.')
    expect(getRegularConversionError(true, { freq: 'weekly', interval: 1, daysOfWeek: [1, 5] }, '2026-04-17', '2026-04-17', '2026-04-10')).toBeNull()
  })
})
