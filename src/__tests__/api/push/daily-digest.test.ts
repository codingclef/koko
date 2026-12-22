/**
 * @jest-environment node
 */
import { GET, POST } from '@/app/api/cron/daily-digest/route'
import { NextRequest } from 'next/server'

// Keep these route outcome/unit fixtures single-page. Real pagination is
// independently exercised by paging tests and the capped PostgREST fixture.
jest.mock('@/lib/daily-digest-pagination', () => ({
  ...jest.requireActual('@/lib/daily-digest-pagination'),
  readDigestPages: async (
    _budget: unknown,
    load: (after: undefined, limit: number) => PromiseLike<{ data: unknown; error: unknown }>
  ) => {
    const { data, error } = await load(undefined, 256)
    if (error || !Array.isArray(data)) throw new Error('Digest input query failed')
    return data
  },
}))

// ── mocks ────────────────────────────────────────────────────

const mockDispatch = jest.fn()
jest.mock('@/lib/daily-digest-delivery', () => ({
  ...jest.requireActual('@/lib/daily-digest-delivery'),
  createDigestSender: () => (...args: unknown[]) => mockDispatch(...args),
}))
jest.mock('@/lib/webpush', () => ({
  __esModule: true,
  default: { sendNotification: jest.fn() },
}))

const mockFrom = jest.fn()
jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => mockFrom(...args) },
}))

// ── builder helper ───────────────────────────────────────────

type BuilderResult = { data: unknown; error: unknown }

function makeBuilder(result: BuilderResult) {
  const builder: Record<string, unknown> = {}
  ;['select', 'eq', 'in', 'is', 'lte', 'gte', 'or', 'insert', 'upsert', 'delete', 'update', 'gt', 'order', 'limit'].forEach((m) => {
    builder[m] = jest.fn().mockReturnValue(builder)
  })
  builder['then'] = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
    const fields = (builder.select as jest.Mock).mock.calls[0]?.[0]
    const data = fields === 'id, user_id' && Array.isArray(result.data)
      ? result.data.map((row) => ({ id: 'discovery-' + row.user_id, ...row }))
      : result.data
    return Promise.resolve({ ...result, data }).then(onFulfilled, onRejected)
  }
  builder['catch'] = (onRejected: (e: unknown) => unknown) =>
    Promise.resolve(result).catch(onRejected)
  return builder
}

function rejectedBuilder() {
  const builder = makeBuilder({ data: null, error: null })
  builder.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
    Promise.reject(new Error('private-transport-marker')).then(resolve, reject)
  return builder
}

/** setupFromSequence에 전달할 error 결과 */
function fail(error: unknown): BuilderResult { return { data: null, error } }

function setupFromSequence(sequence: (BuilderResult | unknown)[]) {
  sequence.forEach((item) => {
    const result: BuilderResult =
      item !== null && typeof item === 'object' && 'data' in (item as object) && 'error' in (item as object)
        ? (item as BuilderResult)
        : { data: item, error: null }
    mockFrom.mockImplementationOnce(() => makeBuilder(result))
  })
}

// ── fixtures ──────────────────────────────────────────────────

const TODAY_KST = (() => {
  const nowKST = new Date(Date.now() + 9 * 60 * 60 * 1000)
  return nowKST.toISOString().slice(0, 10)
})()

function makeEvent(overrides: Partial<{
  id: string; family_id: string; calendar_id: string | null
  title: string; start_at: string; end_at: string | null; is_all_day: boolean
}> = {}) {
  return {
    id: 'ev-1', family_id: 'fam-1', calendar_id: null,
    title: '테스트 일정',
    start_at: `${TODAY_KST}T10:00:00+09:00`,
    end_at: null, is_all_day: false,
    ...overrides,
  }
}

const SUB = { id: 'sub1', endpoint: 'https://ep', p256dh: 'k', auth: 'a', user_id: 'u1' }

/**
 * 정상 흐름 from() 호출 순서 (병렬 쿼리 반영):
 * 1. push_subscriptions  - distinct user_id
 * 2. daily_digest_log    - 이미 발송 여부
 * --- Promise.all([family_members, calendar_members, push_subscriptions, user_preferences]) ---
 * 3. family_members
 * 4. calendar_members    - [] 이면 events(calendar) 쿼리 스킵됨
 * 5. push_subscriptions  - 기기별 전체
 * 6. user_preferences    - notify_daily_digest 여부
 * --- Promise.all([events_family, events_calendar?]) ---
 * 7. events (family 공용)
 * 8. daily_digest_log    - insert
 */
function setupHappyPath(events: unknown[] = [makeEvent()]) {
  setupFromSequence([
    [{ user_id: 'u1' }],                         // 1
    [],                                           // 2
    [{ user_id: 'u1', family_id: 'fam-1' }],     // 3
    [],                                           // 4 calendar_members → [] → calendar events 스킵
    [SUB],                                        // 5 push_subscriptions full
    [],                                           // 6 user_preferences
    events,                                       // 7 events (family)
    [{ user_id: 'u1' }],                          // 8 insert
  ])
}

function digestSummary(sentUsers: number, overrides: Record<string, number> = {}) {
  const skippedReasons = {
    alreadySent: 0, disabled: 0, noSubscriptions: 0, noEvents: 0, claimConflict: 0,
    claimError: 0, pushNoDelivery: 0, pushError: 0, ...overrides,
  }
  return { sentUsers, skippedUsers: Object.values(skippedReasons).reduce((total, count) => total + count, 0), skippedReasons }
}

function setupBeforeClaim() {
  setupFromSequence([[{ user_id: 'u1' }], [], [{ user_id: 'u1', family_id: 'fam-1' }], [], [SUB], [], [makeEvent()]])
}

// ── env setup ─────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks()
  process.env.CRON_SECRET = 'test-secret'
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub'
  process.env.VAPID_PRIVATE_KEY = 'priv'
  mockDispatch.mockResolvedValue({ sent: 1, removed: 0 })
})

function makeRequest(secret = 'test-secret') {
  return new NextRequest('http://localhost/api/cron/daily-digest', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}` },
  })
}

function makeGetRequest(secret = 'test-secret') {
  return new NextRequest('http://localhost/api/cron/daily-digest', {
    method: 'GET',
    headers: { Authorization: `Bearer ${secret}` },
  })
}
// ── tests ──────────────────────────────────────────────────────

describe('POST /api/cron/daily-digest', () => {
  it('CRON_SECRET 불일치 시 401을 반환한다', async () => {
    const res = await POST(makeRequest('wrong'))
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('CRON_SECRET이 없으면 Bearer undefined도 거부한다', async () => {
    delete process.env.CRON_SECRET
    const res = await POST(makeRequest('undefined'))
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('push 구독이 없으면 sentUsers=0을 반환한다', async () => {
    setupFromSequence([[]])
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual(digestSummary(0))
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('push_subscriptions DB 오류 시 500을 반환한다', async () => {
    setupFromSequence([fail({ message: 'connection error', code: '500' })])
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'DB error' })
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('daily_digest_log 사전조회 DB 오류 시 500을 반환한다', async () => {
    setupFromSequence([
      [{ user_id: 'u1' }],
      fail({ message: 'connection error', code: '500' }),
    ])
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'DB error' })
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('family_members DB 오류 시 500을 반환한다', async () => {
    setupFromSequence([
      [{ user_id: 'u1' }],
      [],
      fail({ message: 'connection error', code: '500' }), // family_members
      [],                                                  // calendar_members
      [SUB],
      [],                                                  // user_preferences
    ])
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'DB error' })
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('events DB 오류 시 500을 반환한다', async () => {
    setupFromSequence([
      [{ user_id: 'u1' }],
      [],
      [{ user_id: 'u1', family_id: 'fam-1' }],
      [],
      [SUB],
      [],                                                  // user_preferences
      fail({ message: 'connection error', code: '500' }), // events(family)
    ])
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'DB error' })
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('이벤트가 있으면 push를 발송하고 sentUsers=1을 반환한다', async () => {
    setupHappyPath()
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect((await res.json()).sentUsers).toBe(1)
    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })

  it('payload에 title, tag, 멘트, 이벤트명이 포함된다', async () => {
    setupHappyPath()
    await POST(makeRequest())
    const payload = JSON.parse(mockDispatch.mock.calls[0][1])
    expect(payload.title).toBe('오늘의 일정')
    expect(payload.tag).toBe('koko-daily-digest')
    expect(payload.body).toContain('오늘 하루도 힘차게 달려보아요!')
    expect(payload.body).toContain('테스트 일정')
  })

  describe('이벤트 없는 날', () => {
    it('push 미발송, log 미기록', async () => {
      setupFromSequence([
        [{ user_id: 'u1' }],
        [],
        [{ user_id: 'u1', family_id: 'fam-1' }],
        [],   // calendar_members
        [SUB],
        [],   // user_preferences
        [],   // events family - 없음
      ])
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(mockDispatch).not.toHaveBeenCalled()
      expect(await res.json()).toEqual(digestSummary(0, { noEvents: 1 }))
      expect(mockFrom).toHaveBeenCalledTimes(7)
    })
  })

  describe('알림 수신 설정 (notify_daily_digest)', () => {
    it('notify_daily_digest가 false인 사용자는 건너뛰고 true 또는 미설정 사용자에게만 발송한다', async () => {
      const subU2 = { ...SUB, id: 'sub2', user_id: 'u2' }
      const subU3 = { ...SUB, id: 'sub3', user_id: 'u3' }
      setupFromSequence([
        [{ user_id: 'u1' }, { user_id: 'u2' }, { user_id: 'u3' }],
        [],
        [
          { user_id: 'u1', family_id: 'fam-1' },
          { user_id: 'u2', family_id: 'fam-1' },
          { user_id: 'u3', family_id: 'fam-1' },
        ],
        [],
        [SUB, subU2, subU3],
        [
          { user_id: 'u1', notify_daily_digest: false },
          { user_id: 'u2', notify_daily_digest: true },
          // u3 has no user_preferences row → treated as true
        ],
        [makeEvent()],
        [{ user_id: 'u2' }],
        [{ user_id: 'u3' }],
      ])
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(digestSummary(2, { disabled: 1 }))
      expect(mockDispatch).toHaveBeenCalledTimes(2)
      const sentUserIds = mockDispatch.mock.calls.map((call) => call[2])
      expect(sentUserIds).toEqual(expect.arrayContaining(['u2', 'u3']))
      expect(sentUserIds).not.toContain('u1')
    })
  })

  describe('캘린더 멤버십', () => {
    it('내가 속하지 않은 캘린더 일정은 digest에 포함되지 않는다', async () => {
      // An unexpected returned row outside the requested scope fails closed.
      const calEvent = makeEvent({ calendar_id: 'cal-other' })
      setupFromSequence([
        [{ user_id: 'u1' }],
        [],
        [{ user_id: 'u1', family_id: 'fam-1' }],
        [{ user_id: 'u1', calendar_id: 'cal-mine' }],
        [SUB],
        [],          // user_preferences
        [],          // events family - 없음
        [calEvent],  // unexpected row from the restricted read
      ])
      const res = await POST(makeRequest())
      expect(mockDispatch).not.toHaveBeenCalled()
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'DB error' })
    })

    it('캘린더 멤버십이 남아도 현재 가족이 다르면 발송하지 않는다', async () => {
      setupFromSequence([
        [{ user_id: 'u1' }], [], [{ user_id: 'u1', family_id: 'fam-1' }],
        [{ user_id: 'u1', calendar_id: 'cal-old' }], [SUB], [], [],
        [makeEvent({ family_id: 'fam-old', calendar_id: 'cal-old' })],
      ])
      const res = await POST(makeRequest())
      expect(await res.json()).toEqual(digestSummary(0, { noEvents: 1 }))
      expect(mockDispatch).not.toHaveBeenCalled()
    })

    it('두 범위에서 같은 일정의 소속이 서로 다르게 보이면 선점도 하지 않는다', async () => {
      const familyEvent = makeEvent()
      setupFromSequence([
        [{ user_id: 'u1' }], [], [{ user_id: 'u1', family_id: 'fam-1' }],
        [{ user_id: 'u1', calendar_id: 'cal-mine' }], [SUB], [],
        [familyEvent], [{ ...familyEvent, calendar_id: 'cal-mine' }],
      ])
      const res = await POST(makeRequest())
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'DB error' })
      expect(mockFrom.mock.calls.filter(([table]) => table === 'daily_digest_log')).toHaveLength(1)
      expect(mockDispatch).not.toHaveBeenCalled()
    })
  })

  describe('정렬', () => {
    it('종일 일정이 시간 일정보다 앞에 온다', async () => {
      const timed = makeEvent({ id: 'ev-t', title: '시간 일정', start_at: `${TODAY_KST}T09:00:00+09:00` })
      const allDay = makeEvent({ id: 'ev-a', title: '종일 일정', is_all_day: true, start_at: `${TODAY_KST}T00:00:00+09:00` })
      setupHappyPath([timed, allDay])
      await POST(makeRequest())
      const body = JSON.parse(mockDispatch.mock.calls[0][1]).body as string
      expect(body.indexOf('종일 일정')).toBeLessThan(body.indexOf('시간 일정'))
    })

    it('같은 start_at이면 title asc으로 정렬된다', async () => {
      const same = `${TODAY_KST}T10:00:00+09:00`
      const evB = makeEvent({ id: 'ev-b', title: 'B 일정', start_at: same })
      const evA = makeEvent({ id: 'ev-a', title: 'A 일정', start_at: same })
      setupHappyPath([evB, evA])
      await POST(makeRequest())
      const body = JSON.parse(mockDispatch.mock.calls[0][1]).body as string
      expect(body.indexOf('A 일정')).toBeLessThan(body.indexOf('B 일정'))
    })
  })

  describe('5개 초과', () => {
    it('5개 초과 시 "외 N개 일정이 더 있어요"를 붙인다', async () => {
      const events = Array.from({ length: 7 }, (_, i) =>
        makeEvent({ id: `ev-${i}`, title: `일정${i}`, start_at: `${TODAY_KST}T${String(9 + i).padStart(2, '0')}:00:00+09:00` })
      )
      setupHappyPath(events)
      await POST(makeRequest())
      const body = JSON.parse(mockDispatch.mock.calls[0][1]).body as string
      expect(body).toContain('외 2개 일정이 더 있어요')
      expect(body).not.toContain('일정5')
    })
  })

  describe('end_at null 종일 일정', () => {
    it('end_at=null인 오늘 종일 일정은 포함된다', async () => {
      const ev = makeEvent({ is_all_day: true, end_at: null, start_at: `${TODAY_KST}T00:00:00+09:00` })
      setupHappyPath([ev])
      await POST(makeRequest())
      expect(mockDispatch).toHaveBeenCalledTimes(1)
    })

    it('DB가 Z 포맷으로 반환해도 오늘 종일 일정은 포함된다', async () => {
      const todayUtc = new Date(`${TODAY_KST}T00:00:00+09:00`).toISOString()
      const ev = makeEvent({ is_all_day: true, end_at: null, start_at: todayUtc })
      setupHappyPath([ev])
      await POST(makeRequest())
      const body = JSON.parse(mockDispatch.mock.calls[0][1]).body as string
      expect(body).toContain('종일')
      expect(body).toContain('테스트 일정')
    })

    it('queryTodayEvents .or() 조건에 end_at.is.null 분기가 포함된다', async () => {
      const capturedOrArgs: string[] = []
      // setupHappyPath와 동일한 시퀀스, 단 events(family) builder에서 .or() 인자를 캡처
      const captureOrBuilder = (data: unknown) => {
        const builder = makeBuilder({ data, error: null })
        const origOr = builder['or'] as jest.Mock
        builder['or'] = jest.fn((arg: string) => { capturedOrArgs.push(arg); return origOr(arg) })
        return builder
      }
      mockFrom
        .mockImplementationOnce(() => makeBuilder({ data: [{ user_id: 'u1' }], error: null }))
        .mockImplementationOnce(() => makeBuilder({ data: [], error: null }))
        .mockImplementationOnce(() => makeBuilder({ data: [{ user_id: 'u1', family_id: 'fam-1' }], error: null }))
        .mockImplementationOnce(() => makeBuilder({ data: [], error: null }))
        .mockImplementationOnce(() => makeBuilder({ data: [SUB], error: null }))
        .mockImplementationOnce(() => makeBuilder({ data: [], error: null }))
        .mockImplementationOnce(() => captureOrBuilder([makeEvent()])) // events(family)
        .mockImplementationOnce(() => makeBuilder({ data: [{ user_id: 'u1' }], error: null }))
      await POST(makeRequest())
      expect(capturedOrArgs.some((arg) => arg.includes('end_at.is.null,start_at.gte.'))).toBe(true)
    })
  })

  describe('멀티데이 종일 일정', () => {
    it('어제 시작해 오늘 이어지는 종일 일정은 포함된다', async () => {
      const yesterday = new Date(Date.now() + 9 * 60 * 60 * 1000 - 86400000).toISOString().slice(0, 10)
      const ev = makeEvent({
        is_all_day: true,
        start_at: `${yesterday}T00:00:00+09:00`,
        end_at: `${TODAY_KST}T23:59:59+09:00`,
      })
      setupHappyPath([ev])
      await POST(makeRequest())
      expect(mockDispatch).toHaveBeenCalledTimes(1)
    })
  })

  describe('중복 발송 방지', () => {
    it('사전 조회에서 이미 발송된 user는 skip한다', async () => {
      setupFromSequence([
        [{ user_id: 'u1' }],
        [{ user_id: 'u1' }],
      ])
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(digestSummary(0, { alreadySent: 1 }))
      expect(mockDispatch).not.toHaveBeenCalled()
    })

    it('정상 upsert 충돌은 오류와 구분하며 push를 보내지 않는다', async () => {
      setupBeforeClaim()
      setupFromSequence([[]])
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(digestSummary(0, { claimConflict: 1 }))
      expect(mockDispatch).not.toHaveBeenCalled()
      expect(mockFrom).toHaveBeenCalledTimes(8)
    })

    it('실제 DB 오류는 행을 함께 받더라도 push 및 정리를 하지 않고 집계만 남긴다', async () => {
      setupBeforeClaim()
      setupFromSequence([{ data: [{ user_id: 'u1' }], error: { message: 'private-db-marker', code: '500' } }])
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await POST(makeRequest())
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual(digestSummary(0, { claimError: 1 }))
        expect(mockDispatch).not.toHaveBeenCalled()
        expect(mockFrom).toHaveBeenCalledTimes(8)
        expect(log.mock.calls).toEqual([['[daily-digest] claim_error', { count: 1 }]])
      } finally {
        log.mockRestore()
      }
    })

    it.each<[string, unknown]>([
      ['누락된 데이터', null],
      ['배열 아닌 데이터', { user_id: 'u1' }],
      ['누락된 행', [null]],
      ['다른 사용자의 행', [{ user_id: 'private-user-marker' }]],
      ['중복 행', [{ user_id: 'u1' }, { user_id: 'u1' }]],
    ])('선점 응답이 %s이면 push 하지 않는다', async (_, invalidClaim) => {
      setupBeforeClaim()
      setupFromSequence([invalidClaim])
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await POST(makeRequest())
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual(digestSummary(0, { claimError: 1 }))
        expect(mockDispatch).not.toHaveBeenCalled()
        expect(mockFrom).toHaveBeenCalledTimes(8)
        expect(log.mock.calls).toEqual([['[daily-digest] claim_error', { count: 1 }]])
      } finally {
        log.mockRestore()
      }
    })

    it('선점 전송 오류는 집계하고 정상 선점된 별도 사용자의 push만 한 번 보낸다', async () => {
      const otherSub = { ...SUB, id: 'other-sub', user_id: 'u2' }
      setupFromSequence([
        [{ user_id: 'u1' }, { user_id: 'u2' }],
        [],
        [{ user_id: 'u1', family_id: 'fam-1' }, { user_id: 'u2', family_id: 'fam-1' }],
        [],
        [SUB, otherSub],
        [],
        [makeEvent()],
      ])
      mockFrom.mockImplementationOnce(rejectedBuilder)
      const accepted = makeBuilder({ data: [{ user_id: 'u2' }], error: null })
      mockFrom.mockImplementationOnce(() => accepted)
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await POST(makeRequest())
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual(digestSummary(1, { claimError: 1 }))
        expect(mockFrom).toHaveBeenCalledTimes(9)
        expect(accepted.select).toHaveBeenCalledWith('user_id')
        expect(accepted.upsert).toHaveBeenCalledWith({ user_id: 'u2', sent_date: TODAY_KST }, {
          onConflict: 'user_id,sent_date', ignoreDuplicates: true,
        })
        expect(accepted.delete).not.toHaveBeenCalled()
        expect(mockDispatch).toHaveBeenCalledTimes(1)
        expect(mockDispatch.mock.calls[0][0]).toEqual([expect.objectContaining({ id: 'other-sub' })])
        expect(log.mock.calls).toEqual([['[daily-digest] claim_error', { count: 1 }]])
      } finally {
        log.mockRestore()
      }
    })
  })

  it('여러 상황을 개인정보 없는 한 개의 사용자별 집계로 합친다', async () => {
    setupFromSequence([
      ['sent-before', 'u1', 'no-events', 'no-subs'].map((id) => ({ user_id: id })),
      [{ user_id: 'sent-before' }],
      [{ user_id: 'u1', family_id: 'fam-1' }, { user_id: 'no-events', family_id: 'private-family-marker' }],
      [],
      [SUB, { ...SUB, id: 'private-sub-marker', user_id: 'no-events' }],
      [],
      [makeEvent({ title: 'private-title-marker' })],
      [{ user_id: 'u1' }],
    ])
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual(digestSummary(1, { alreadySent: 1, noEvents: 1, noSubscriptions: 1 }))
    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })

  it('예상하지 못한 저장소 오류에도 HTTP 응답에는 구체적인 오류가 없다', async () => {
    mockFrom.mockImplementationOnce(() => { throw new Error('private-transport-marker') })
    const res = await POST(makeRequest())
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'DB error' })
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  describe('전송 실패 시 log 삭제 (재시도 허용)', () => {
    it('sent=0이면 log를 삭제한다', async () => {
      mockDispatch.mockResolvedValue({ sent: 0, removed: 1 })
      setupFromSequence([
        [{ user_id: 'u1' }],
        [],
        [{ user_id: 'u1', family_id: 'fam-1' }],
        [],
        [SUB],
        [],
        [makeEvent()],
        [{ user_id: 'u1' }], // insert 성공
        null,                 // 9 delete
      ])
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(digestSummary(0, { pushNoDelivery: 1 }))
      expect(mockFrom).toHaveBeenCalledTimes(9)
    })

    it.each([false, true])('미발송 후 해제 실패는 기록하고 삭제를 재시도하지 않는다 (%s)', async (throws) => {
      mockDispatch.mockResolvedValue({ sent: 0, ambiguous: 0 })
      setupHappyPath()
      const cleanup = throws ? rejectedBuilder() : makeBuilder(fail({ message: 'private-cleanup' }))
      mockFrom.mockImplementationOnce(() => cleanup)
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await POST(makeRequest())
        expect(await res.json()).toEqual(digestSummary(0, { pushError: 1 }))
        expect(mockFrom).toHaveBeenCalledTimes(9)
        expect(cleanup.delete).toHaveBeenCalledTimes(1)
        expect(cleanup.eq).toHaveBeenNthCalledWith(1, 'user_id', 'u1')
        expect(cleanup.eq).toHaveBeenNthCalledWith(2, 'sent_date', TODAY_KST)
        expect(log.mock.calls).toEqual([['[daily-digest] push_error', { count: 1 }]])
      } finally { log.mockRestore() }
    })

    it.each([
      [{ sent: 1, ambiguous: 1, lookupFailed: false }, digestSummary(1)],
      [{ sent: 0, ambiguous: 1, lookupFailed: false }, digestSummary(0, { pushError: 1 })],
      [{ sent: 1, ambiguous: 0, lookupFailed: true }, digestSummary(1)],
    ])('확정 또는 불명확한 발송은 날짜별 claim을 유지한다', async (result, summary) => {
      mockDispatch.mockResolvedValue(result)
      setupHappyPath()
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(await (await POST(makeRequest())).json()).toEqual(summary)
        expect(mockFrom).toHaveBeenCalledTimes(8)
      } finally { log.mockRestore() }
    })

    it('예상하지 못한 발송 예외에서는 log를 보존한다', async () => {
      mockDispatch.mockRejectedValue(new Error('private-provider-marker'))
      setupFromSequence([
        [{ user_id: 'u1' }],
        [],
        [{ user_id: 'u1', family_id: 'fam-1' }],
        [],
        [SUB],
        [],
        [makeEvent()],
        [{ user_id: 'u1' }], // insert 성공
      ])
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await POST(makeRequest())
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual(digestSummary(0, { pushError: 1 }))
        expect(mockFrom).toHaveBeenCalledTimes(8)
        expect(log.mock.calls).toEqual([['[daily-digest] push_error', { count: 1 }]])
      } finally {
        log.mockRestore()
      }
    })
  })
})

describe('GET /api/cron/daily-digest', () => {
  it('CRON_SECRET 불일치 시 401을 반환한다', async () => {
    const res = await GET(makeGetRequest('wrong'))
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('이벤트가 있으면 push를 발송하고 sentUsers=1을 반환한다', async () => {
    setupHappyPath()
    const res = await GET(makeGetRequest())
    expect(res.status).toBe(200)
    expect((await res.json()).sentUsers).toBe(1)
    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })
})
