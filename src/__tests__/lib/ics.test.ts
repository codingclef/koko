import {
  buildCalendarIcs,
  escapeIcsText,
  exportCalendarIcs,
  foldIcsLine,
  sanitizeIcsFilename,
} from '@/lib/ics'
import type { CalendarEvent } from '@/lib/calendar'

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'evt-1',
    family_id: 'fam-1',
    calendar_id: 'cal-1',
    created_by: 'user-1',
    title: '소아과 정기 검진',
    description: null,
    start_at: '2026-12-24T05:00:00.000Z',
    end_at: '2026-12-24T06:00:00.000Z',
    is_all_day: false,
    is_cancelled: false,
    label_color: null,
    series_id: null,
    series_occurrence_date: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-10T01:02:03.000Z',
    ...overrides,
  }
}

describe('escapeIcsText', () => {
  it('RFC 5545 특수문자와 줄바꿈을 이스케이프한다', () => {
    expect(escapeIcsText('a\\b;c,d\r\ne\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf')
  })
})

describe('foldIcsLine', () => {
  it('75바이트 이하 줄은 그대로 유지한다', () => {
    const line = 'SUMMARY:Hello World'
    expect(foldIcsLine(line)).toBe(line)
  })

  it('한글(3바이트)과 이모지(4바이트)를 멀티바이트 중간에서 자르지 않고 75옥텟 이내로 접는다', () => {
    const longLine = `SUMMARY:${'가나다라마바사아자차카타파하🎉'.repeat(5)}`
    const folded = foldIcsLine(longLine)
    const parts = folded.split('\r\n')

    expect(parts.length).toBeGreaterThan(1)
    for (let i = 0; i < parts.length; i++) {
      const byteLength = Buffer.byteLength(parts[i], 'utf8')
      expect(byteLength).toBeLessThanOrEqual(75)
      if (i > 0) expect(parts[i].startsWith(' ')).toBe(true)
    }

    // Unfolding (removing CRLF + single space) restores the exact original string.
    const unfolded = folded.replace(/\r\n /g, '')
    expect(unfolded).toBe(longLine)
  })
})

describe('sanitizeIcsFilename', () => {
  it('특수문자를 제거하고 .ics 확장자를 붙인다', () => {
    expect(sanitizeIcsFilename('병원 / 검진: 2026*')).toBe('병원 검진 2026.ics')
  })

  it('빈 문자열이나 점만 있는 경우 기본 파일명으로 대체한다', () => {
    expect(sanitizeIcsFilename('... / :')).toBe('koko-calendar.ics')
  })

  it('파일명 길이를 제한하고 60자 절단 후 말미 점을 제거한다', () => {
    const name = `${'a'.repeat(59)}.trailing`
    const result = sanitizeIcsFilename(name)
    expect(result).toBe(`${'a'.repeat(59)}.ics`)
    expect(result.length).toBeLessThanOrEqual(64)
  })
})

describe('buildCalendarIcs', () => {
  const fixedNow = new Date('2026-12-25T00:00:00.000Z')

  it('일반 시간 일정을 RFC 5545 CRLF 형식으로 생성하고 VALARM은 포함하지 않는다', () => {
    const ics = buildCalendarIcs(
      '가족 전체 일정',
      [makeEvent({ description: '예방접종 수첩, 신분증\n챙기기' })],
      fixedNow
    )

    expect(ics.endsWith('\r\n')).toBe(true)
    expect(ics).toContain('BEGIN:VCALENDAR\r\n')
    expect(ics).toContain('VERSION:2.0\r\n')
    expect(ics).toContain('X-WR-CALNAME:가족 전체 일정\r\n')
    expect(ics).toContain('UID:evt-1@koko.app\r\n')
    expect(ics).toContain('DTSTAMP:20261225T000000Z\r\n')
    expect(ics).toContain('LAST-MODIFIED:20261210T010203Z\r\n')
    expect(ics).toContain('DTSTART:20261224T050000Z\r\n')
    expect(ics).toContain('DTEND:20261224T060000Z\r\n')
    expect(ics).toContain('SUMMARY:소아과 정기 검진\r\n')
    expect(ics).toContain('DESCRIPTION:예방접종 수첩\\, 신분증\\n챙기기\r\n')
    expect(ics).not.toContain('BEGIN:VALARM')
    expect(ics).toContain('END:VCALENDAR\r\n')
  })

  it('end_at이 없는 시간 일정은 기본 1시간으로 설정한다', () => {
    const ics = buildCalendarIcs(
      '민지 일정',
      [makeEvent({ start_at: '2026-12-24T05:00:00.000Z', end_at: null })],
      fixedNow
    )

    expect(ics).toContain('DTSTART:20261224T050000Z\r\n')
    expect(ics).toContain('DTEND:20261224T060000Z\r\n')
  })

  it('종일 일정은 로컬 날짜 기준 VALUE=DATE와 배타적 종료일(+1일)로 생성한다', () => {
    const start = new Date(2026, 11, 24, 0, 0, 0)
    const end = new Date(2026, 11, 26, 0, 0, 0)
    const ics = buildCalendarIcs(
      '가족 여행',
      [
        makeEvent({
          id: 'allday-1',
          is_all_day: true,
          start_at: start.toISOString(),
          end_at: end.toISOString(),
        }),
        makeEvent({
          id: 'allday-single',
          is_all_day: true,
          start_at: new Date(2026, 11, 31, 0, 0, 0).toISOString(),
          end_at: null,
        }),
      ],
      fixedNow
    )

    expect(ics).toContain('DTSTART;VALUE=DATE:20261224\r\n')
    expect(ics).toContain('DTEND;VALUE=DATE:20261227\r\n')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n')
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n')
  })

  it('end_at <= start_at인 시간 일정은 RFC 5545에 따라 DTEND를 생략한다', () => {
    const ics = buildCalendarIcs(
      '테스트',
      [
        makeEvent({ id: 'zero-dur', start_at: '2026-12-24T05:00:00.000Z', end_at: '2026-12-24T05:00:00.000Z' }),
        makeEvent({ id: 'neg-dur', start_at: '2026-12-24T05:00:00.000Z', end_at: '2026-12-24T04:00:00.000Z' }),
      ],
      fixedNow
    )

    expect(ics).toContain('UID:zero-dur@koko.app\r\n')
    expect(ics).toContain('UID:neg-dur@koko.app\r\n')
    expect(ics).not.toContain('DTEND:')
  })

  it('중복 ID, 잘못된 start_at, 공백 description, 빈 updated_at, 특수문자 캘린더명을 안전하게 처리한다', () => {
    const ics = buildCalendarIcs(
      '우리, 가족; 일정',
      [
        makeEvent({ id: 'dup-1', description: '   ', updated_at: '' }),
        makeEvent({ id: 'dup-1', title: '중복 무시' }),
        makeEvent({ id: 'invalid-date', start_at: 'not-a-date' }),
      ],
      fixedNow
    )

    expect(ics).toContain('X-WR-CALNAME:우리\\, 가족\\; 일정\r\n')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(ics).not.toContain('DESCRIPTION:')
    expect(ics).not.toContain('LAST-MODIFIED:')
    expect(ics).not.toContain('invalid-date')
  })
})

describe('exportCalendarIcs', () => {
  const originalShare = navigator.share
  const originalCanShare = navigator.canShare
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL

  beforeEach(() => {
    jest.useFakeTimers()
    URL.createObjectURL = jest.fn(() => 'blob:mock-ics-url')
    URL.revokeObjectURL = jest.fn()
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    Object.defineProperty(navigator, 'share', { value: originalShare, configurable: true, writable: true })
    Object.defineProperty(navigator, 'canShare', { value: originalCanShare, configurable: true, writable: true })
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  })

  it('파일 공유를 지원하면 navigator.share를 우선 호출한다', async () => {
    const shareMock = jest.fn().mockResolvedValue(undefined)
    const canShareMock = jest.fn().mockReturnValue(true)
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true, writable: true })
    Object.defineProperty(navigator, 'canShare', { value: canShareMock, configurable: true, writable: true })

    const result = await exportCalendarIcs('가족 전체 일정', [makeEvent()])

    expect(result).toBe('shared')
    expect(shareMock).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('사용자가 공유 시트를 취소하면 cancelled를 반환하고 다운로드하지 않는다', async () => {
    const abortError = Object.assign(new Error('cancelled'), { name: 'AbortError' })
    Object.defineProperty(navigator, 'share', {
      value: jest.fn().mockRejectedValue(abortError),
      configurable: true,
      writable: true,
    })
    Object.defineProperty(navigator, 'canShare', {
      value: jest.fn().mockReturnValue(true),
      configurable: true,
      writable: true,
    })

    const result = await exportCalendarIcs('가족 전체 일정', [makeEvent()])

    expect(result).toBe('cancelled')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('share가 NotAllowedError로 실패하거나 미지원이면 .ics 파일 다운로드로 fallback한다', async () => {
    const notAllowed = Object.assign(new Error('gesture expired'), { name: 'NotAllowedError' })
    Object.defineProperty(navigator, 'share', {
      value: jest.fn().mockRejectedValue(notAllowed),
      configurable: true,
      writable: true,
    })
    Object.defineProperty(navigator, 'canShare', {
      value: jest.fn().mockReturnValue(true),
      configurable: true,
      writable: true,
    })

    const result = await exportCalendarIcs('민지 일정', [makeEvent()])

    expect(result).toBe('downloaded')
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)

    jest.advanceTimersByTime(59_999)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-ics-url')
  })

  it('Android Chrome처럼 canShare가 false이거나 예외를 던지면 바로 .ics 파일을 다운로드한다', async () => {
    const shareMock = jest.fn()
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true, writable: true })
    Object.defineProperty(navigator, 'canShare', {
      value: jest.fn(() => { throw new Error('unsupported') }),
      configurable: true,
      writable: true,
    })

    const result = await exportCalendarIcs('병원 / 검진', [makeEvent()])

    expect(result).toBe('downloaded')
    expect(shareMock).not.toHaveBeenCalled()
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
  })
})
