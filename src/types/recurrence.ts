export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'lunar_yearly'

export interface RecurrenceRule {
  freq: RecurrenceFreq
  interval: number
  daysOfWeek?: number[]   // 0=Sun … 6=Sat, weekly only
  dayOfMonth?: number     // 1-31, monthly only
  lunarMonth?: number     // 1-12, lunar_yearly only
  lunarDay?: number       // 1-30, lunar_yearly only
  lunarLeap?: boolean     // leap month anchor, lunar_yearly only
  endDate?: string        // YYYY-MM-DD (solar)
}

export type RecurrenceScope = 'single' | 'following' | 'all'
export const VALID_SCOPES: RecurrenceScope[] = ['single', 'following', 'all']

const FREQ_LABEL: Record<RecurrenceFreq, string> = {
  daily: '매일',
  weekly: '매주',
  monthly: '매월',
  yearly: '매년',
  lunar_yearly: '매년',
}

export const DOW_KR = ['일', '월', '화', '수', '목', '금', '토']

export function getRecurrenceIntervalUnit(freq: RecurrenceFreq): string {
  switch (freq) {
    case 'daily':
      return '일'
    case 'weekly':
      return '주'
    case 'monthly':
      return '개월'
    case 'yearly':
    case 'lunar_yearly':
      return '년'
  }
}

export function buildRecurrenceLabel(rule: RecurrenceRule): string {
  const freq = FREQ_LABEL[rule.freq]
  const interval = rule.interval > 1 ? `${rule.interval}` : ''

  if (rule.freq === 'weekly' && rule.daysOfWeek && rule.daysOfWeek.length > 0) {
    const days = [...rule.daysOfWeek].sort().map((d) => DOW_KR[d]).join(', ')
    return interval ? `${interval}주마다 ${days}요일` : `매주 ${days}요일`
  }
  if (rule.freq === 'lunar_yearly' && rule.lunarMonth && rule.lunarDay) {
    return `매년 음력 ${rule.lunarLeap ? '윤' : ''}${rule.lunarMonth}월 ${rule.lunarDay}일`
  }
  if (rule.freq === 'monthly' && rule.dayOfMonth) {
    return interval ? `${interval}개월마다 ${rule.dayOfMonth}일` : `매월 ${rule.dayOfMonth}일`
  }
  if (interval) {
    return `${interval}${getRecurrenceIntervalUnit(rule.freq)}마다`
  }
  return freq
}

export function formatRecurrenceDate(date: string): string {
  const value = new Date(date + 'T00:00:00')
  return `${value.getFullYear()}년 ${value.getMonth() + 1}월 ${value.getDate()}일`
}

const cutoffDateFormatter = new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', timeZone: 'UTC',
})

export function formatRecurrenceCutoffDate(date: string): string {
  return cutoffDateFormatter.format(new Date(date + 'T00:00:00Z'))
}

export function getRecurrenceEndCapYears(freq: RecurrenceFreq): number {
  return freq === 'yearly' || freq === 'lunar_yearly' ? 20 : 2
}

export function getRecurrenceDefaultGenerationYears(freq: RecurrenceFreq): number {
  return freq === 'yearly' || freq === 'lunar_yearly' ? 20 : 1
}

// Feb 29 clamps to Feb 28 in non-leap years, matching PostgreSQL year intervals.
export function addYearsClamped(date: string, years: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  const month = value.getUTCMonth()
  value.setUTCFullYear(value.getUTCFullYear() + years)
  if (value.getUTCMonth() !== month) value.setUTCDate(0)
  return value.toISOString().slice(0, 10)
}

export function getRecurrenceEndCapDate(freq: RecurrenceFreq, startDate: string): string {
  return addYearsClamped(startDate, getRecurrenceEndCapYears(freq))
}

export function isRecurrenceEndDateValid(
  freq: RecurrenceFreq,
  startDate: string,
  endDate: string
): boolean {
  return endDate >= startDate && endDate <= getRecurrenceEndCapDate(freq, startDate)
}

export function buildRecurrenceEndLabel(rule: RecurrenceRule): string {
  if (rule.endDate) {
    return `${formatRecurrenceDate(rule.endDate)}까지`
  }

  return '종료일 미설정'
}
