/**
 * @jest-environment node
 */
jest.mock('next/server', () => {
  const actual = jest.requireActual('next/server')
  return {
    ...actual,
    after: (callback: () => unknown) => callback(),
  }
})

const mockSendEventNotification = jest.fn()
jest.mock('@/lib/push-utils', () => ({
  sendEventNotification: (...args: unknown[]) => mockSendEventNotification(...args),
}))

const mockFrom = jest.fn()
jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (table: unknown) => mockFrom(table),
  },
}))

import {
  getDateInReminderTimeZone,
  isDateString,
  isValidRecurrenceFreq,
  mapEventRpcError,
  scheduleEventNotification,
  scheduleRecurringSeriesCreatedNotification,
} from '@/lib/event-api-helpers'

beforeEach(() => {
  jest.clearAllMocks()
  mockSendEventNotification.mockResolvedValue(undefined)
})

describe('event-api-helpers', () => {
  describe('isValidRecurrenceFreq', () => {
    it('허용된 반복 주기만 true를 반환한다', () => {
      for (const freq of ['daily', 'weekly', 'monthly', 'yearly', 'lunar_yearly']) {
        expect(isValidRecurrenceFreq(freq)).toBe(true)
      }
      expect(isValidRecurrenceFreq('hourly')).toBe(false)
      expect(isValidRecurrenceFreq(null)).toBe(false)
    })
  })

  describe('isDateString', () => {
    it('유효한 YYYY-MM-DD 날짜만 허용한다', () => {
      expect(isDateString('2026-04-17')).toBe(true)
      expect(isDateString('2026-02-29')).toBe(false)
      expect(isDateString('2024-02-29')).toBe(true)
      expect(isDateString('2026-4-7')).toBe(false)
      expect(isDateString(null)).toBe(false)
    })
  })

  describe('getDateInReminderTimeZone', () => {
    it('UTC 자정 직전 시각을 +09:00 기준으로 다음 날 날짜로 변환한다', () => {
      expect(getDateInReminderTimeZone(new Date('2026-04-16T15:00:00.000Z'))).toBe('2026-04-17')
      expect(getDateInReminderTimeZone(new Date('2026-04-16T14:59:59.000Z'))).toBe('2026-04-16')
    })
  })

  describe('mapEventRpcError', () => {
    it('정확 일치 -> prefix 일치 -> fallback 500 순으로 응답을 매핑한다', async () => {
      const exact = mapEventRpcError(
        'forbidden',
        { forbidden: { error: 'Forbidden', status: 403 } },
        'Fallback'
      )
      expect(exact.status).toBe(403)
      expect(await exact.json()).toEqual({ error: 'Forbidden' })

      const prefixed = mapEventRpcError(
        'invalid_date',
        {},
        'Fallback',
        { prefix: 'invalid_', error: 'Invalid input', status: 400 }
      )
      expect(prefixed.status).toBe(400)
      expect(await prefixed.json()).toEqual({ error: 'Invalid input' })

      const fallback = mapEventRpcError('unknown_err', {}, 'Fallback')
      expect(fallback.status).toBe(500)
      expect(await fallback.json()).toEqual({ error: 'Fallback' })
    })
  })

  describe('notification schedulers', () => {
    it('scheduleEventNotification은 after 콜백을 통해 알림을 발송한다', async () => {
      scheduleEventNotification({
        familyId: 'fam-1',
        calendarId: null,
        actorUserId: 'user-1',
        action: 'updated',
        eventTitle: '회의',
        eventStartAt: '2026-04-17T09:00:00.000Z',
      })
      expect(mockSendEventNotification).toHaveBeenCalledWith(
        expect.objectContaining({ familyId: 'fam-1', action: 'updated', eventTitle: '회의' })
      )
    })

    it('scheduleRecurringSeriesCreatedNotification은 첫 회차를 조회해 알림을 발송한다', async () => {
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                single: () => Promise.resolve({ data: { family_id: 'fam-1', calendar_id: 'cal-1' }, error: null }),
              }),
            }),
          }),
        }),
      })

      scheduleRecurringSeriesCreatedNotification({
        seriesId: 'series-1',
        actorUserId: 'user-1',
        eventTitle: '주간 회의',
        eventStartAt: '2026-04-17T09:00:00.000Z',
      })
      await new Promise((resolve) => setImmediate(resolve))

      expect(mockSendEventNotification).toHaveBeenCalledWith({
        familyId: 'fam-1',
        calendarId: 'cal-1',
        actorUserId: 'user-1',
        action: 'created',
        eventTitle: '주간 회의',
        eventStartAt: '2026-04-17T09:00:00.000Z',
      })
    })
  })
})
