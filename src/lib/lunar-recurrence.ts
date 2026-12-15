import KoreanLunarCalendar from 'korean-lunar-calendar'
import { addYearsClamped } from '@/types/recurrence'

export interface LunarAnchor {
  year: number
  month: number
  day: number
  leap: boolean
}

export class LunarRangeError extends Error {
  readonly code = 'lunar_out_of_range'
  constructor() {
    super('음력 날짜는 2050년까지만 생성할 수 있어요. 종료일을 2050년 이전으로 설정해주세요.')
    this.name = 'LunarRangeError'
  }
}

const MAX_LUNAR_YEAR = 2050

function formatDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Derive the lunar anchor (month/day/leap) from a solar start date. */
export function deriveLunarAnchor(startDate: string): LunarAnchor {
  const [year, month, day] = startDate.split('-').map(Number)
  const calendar = new KoreanLunarCalendar()
  if (!calendar.setSolarDate(year, month, day)) {
    throw new LunarRangeError()
  }
  const lunar = calendar.getLunarCalendar()
  return { year: lunar.year, month: lunar.month, day: lunar.day, leap: lunar.intercalation ?? false }
}

function lunarToSolar(year: number, month: number, day: number, leap: boolean): string | null {
  const calendar = new KoreanLunarCalendar()
  if (!calendar.setLunarDate(year, month, day, leap)) return null
  const solar = calendar.getSolarCalendar()
  return formatDate(solar.year, solar.month, solar.day)
}

/**
 * Solar occurrence dates for a lunar yearly series.
 * First occurrence is exactly startDate; subsequent years increment the lunar
 * year, substituting the regular month when the leap month is absent and
 * clamping day 30 to 29 in short months. Horizon is the earlier of endDate
 * and startDate + 20 years. Throws LunarRangeError instead of silently
 * truncating when generation would need lunar years past 2050.
 */
export function generateLunarOccurrenceDates(params: {
  anchor: LunarAnchor
  startDate: string
  endDate?: string | null
}): string[] {
  const { anchor, startDate, endDate } = params
  const cap = addYearsClamped(startDate, 20)
  const horizon = endDate && endDate < cap ? endDate : cap

  const dates = [startDate]
  for (let year = anchor.year + 1; ; year += 1) {
    if (year > MAX_LUNAR_YEAR) {
      if (horizon > '2050-12-31') throw new LunarRangeError()
      break
    }
    const attempts: Array<[number, boolean]> = anchor.leap
      ? [[anchor.day, true], [Math.min(anchor.day, 29), true], [anchor.day, false], [Math.min(anchor.day, 29), false]]
      : [[anchor.day, false], [Math.min(anchor.day, 29), false]]
    let solar: string | null = null
    for (const [day, leap] of attempts) {
      solar = lunarToSolar(year, anchor.month, day, leap)
      if (solar) break
    }
    if (!solar) throw new LunarRangeError()
    if (solar > horizon) break
    dates.push(solar)
  }
  return dates
}
