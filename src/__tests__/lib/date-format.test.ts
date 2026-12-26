import { formatLocalDate, formatLocalTime, pad2 } from '@/lib/date-format'

describe('date-format', () => {
  it('pad2 zero-pads single-digit numbers', () => {
    expect(pad2(0)).toBe('00')
    expect(pad2(7)).toBe('07')
    expect(pad2(12)).toBe('12')
  })

  it('formatLocalDate and formatLocalTime format local date and time parts', () => {
    const sample = new Date(2026, 3, 5, 9, 4)
    expect(formatLocalDate(sample)).toBe('2026-04-05')
    expect(formatLocalTime(sample)).toBe('09:04')
  })
})
