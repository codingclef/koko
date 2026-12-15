import {
  deriveLunarAnchor,
  generateLunarOccurrenceDates,
  LunarRangeError,
} from '@/lib/lunar-recurrence'

describe('lunar recurrence generator', () => {
  it('시작일에서 음력 기준일을 도출한다', () => {
    expect(deriveLunarAnchor('2026-09-25')).toEqual({
      year: 2026, month: 8, day: 15, leap: false,
    })
    expect(deriveLunarAnchor('2025-07-25')).toEqual({
      year: 2025, month: 6, day: 1, leap: true,
    })
  })

  it('매년 음력 같은 날의 양력 날짜를 생성하고 첫 발생일은 시작일과 같다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: deriveLunarAnchor('2026-09-25'),
      startDate: '2026-09-25',
      endDate: '2030-12-31',
    })
    expect(dates).toEqual([
      '2026-09-25', '2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12',
    ])
  })

  it('윤달이 없는 해에는 평달 같은 날로 대체한다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: deriveLunarAnchor('2025-07-25'),
      startDate: '2025-07-25',
      endDate: '2028-12-31',
    })
    expect(dates).toEqual(['2025-07-25', '2026-07-14', '2027-07-04', '2028-07-22'])
  })

  it('음력 30일이 29일짜리 달에 걸리면 29일로 당긴다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: { year: 2027, month: 2, day: 30, leap: false },
      startDate: '2027-04-06',
      endDate: '2030-12-31',
    })
    expect(dates).toEqual(['2027-04-06', '2028-03-25', '2029-04-13', '2030-04-02'])
    // 2026년 음력 2월은 29일까지라 30일 기준은 29일로 clamp된다
    const clamped = generateLunarOccurrenceDates({
      anchor: { year: 2025, month: 2, day: 30, leap: false },
      startDate: '2025-03-28',
      endDate: '2027-12-31',
    })
    expect(clamped).toEqual(['2025-03-28', '2026-04-16', '2027-04-06'])
  })

  it('음력 12월은 양력 이듬해로 넘어가도 연도가 어긋나지 않는다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: deriveLunarAnchor('2027-02-06'),
      startDate: '2027-02-06',
      endDate: '2030-12-31',
    })
    expect(dates).toEqual(['2027-02-06', '2028-01-26', '2029-02-12', '2030-02-02'])
  })

  it('종료일 프리셋 경계에서는 늦어진 해의 발생일이 제외될 수 있다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: deriveLunarAnchor('2026-09-25'),
      startDate: '2026-09-25',
      endDate: '2036-09-25',
    })
    // 2036년 음력 8월 15일은 양력 10월 4일이라 종료일을 넘는다
    expect(dates[dates.length - 1]).toBe('2035-09-16')
    expect(dates).toHaveLength(10)
  })

  it('종료일이 없으면 20년 horizon까지 생성한다', () => {
    const dates = generateLunarOccurrenceDates({
      anchor: deriveLunarAnchor('2026-09-25'),
      startDate: '2026-09-25',
    })
    expect(dates.length).toBeGreaterThanOrEqual(20)
    expect(dates[dates.length - 1] <= '2046-09-25').toBe(true)
  })

  it('2050년을 넘는 생성은 조용히 자르지 않고 오류를 던진다', () => {
    expect(() => generateLunarOccurrenceDates({
      anchor: { year: 2049, month: 8, day: 15, leap: false },
      startDate: '2049-09-12',
    })).toThrow(LunarRangeError)
    expect(() => deriveLunarAnchor('2051-01-01')).toThrow(LunarRangeError)
  })
})
