/** @jest-environment node */
import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/cron/daily-digest/route'

const mockFrom = jest.fn()
const mockRpc = jest.fn()
const mockPush = jest.fn()
jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (...a: unknown[]) => mockFrom(...a), rpc: (...a: unknown[]) => mockRpc(...a) },
}))
jest.mock('@/lib/daily-digest-transport', () => ({
  sendDigestPush: (...a: unknown[]) => mockPush(...a),
}))

type Row = Record<string, string | boolean | null>
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
function fixture(userCount: number, deviceCount: number) {
  const users = Array.from({ length: userCount }, (_, i) => 'u' + i)
  const devices: Row[] = users.flatMap(uid => Array.from({ length: deviceCount }, (_, i) => ({
    id: uid + '-' + String(i).padStart(3, '0'), endpoint: 'https://fixture.invalid/' + uid + '-' + i,
    user_id: uid, p256dh: 'fixture-p', auth: 'fixture-a', updated_at: '2026-01-01T00:00:00Z',
  })))
  const date = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
  const tables: Record<string, Row[]> = { push_subscriptions: devices, daily_digest_log: [],
    family_members: users.map(user_id => ({ user_id, family_id: 'family' })), calendar_members: [],
    user_preferences: [],
    events: [{ id: 'event', family_id: 'family', calendar_id: null, is_cancelled: false, is_all_day: false,
      title: 'Fixture', start_at: date + 'T10:00:00+09:00', end_at: null }],
  }
  const metrics = { metadataParallel: 0, metadataMax: 0, metadataSizes: [] as number[], deliveries: [] as string[],
    total: 0, peak: 0, userPeak: 0, ownersPeak: 0, release: 0, claimed: 0, refreshes: 0 }
  const state: { metadataFailure: boolean; atRefresh: (ids: string[]) => void; outcome: (id: string) => number } = {
    metadataFailure: false, atRefresh: () => {}, outcome: () => 201,
  }
  const running = new Map<string, number>()
  mockPush.mockImplementation(async ({ endpoint }) => {
    const row = devices.find(d => d.endpoint === endpoint)!
    const uid = String(row.user_id)
    const id = String(row.id)
    running.set(uid, (running.get(uid) ?? 0) + 1)
    metrics.userPeak = Math.max(metrics.userPeak, running.get(uid)!)
    metrics.ownersPeak = Math.max(metrics.ownersPeak, running.size)
    metrics.peak = Math.max(metrics.peak, ++metrics.total)
    metrics.deliveries.push(id)
    await tick()
    --metrics.total
    running.set(uid, running.get(uid)! - 1)
    if (!running.get(uid)) running.delete(uid)
    const result = state.outcome(id)
    if (!result) throw new Error('simulated lost acknowledgement')
    return result
  })
  mockRpc.mockImplementation(async (method, args) => {
    if (method !== 'get_active_push_subscription_ids') throw new Error('unrecognized fixture RPC')
    const ids: string[] = args.p_subscription_ids
    state.atRefresh(ids)
    metrics.refreshes++
    return { data: devices.filter(d => ids.includes(String(d.id))).map(d => d.id), error: null }
  })
  mockFrom.mockImplementation((table: string) => {
    let op = 'read', fields = '', cap = Infinity, mutation: Row = {}
    const preds: ((r: Row) => boolean)[] = []
    let batch = 0
    const b = {
      select(x: string) { fields = x; return b },
      eq(k: string, v: string | boolean) { preds.push(r => r[k] === v); return b },
      gt(k: string, v: string) { preds.push(r => String(r[k]) > v); return b },
      in(k: string, vs: string[]) { batch = vs.length; preds.push(r => vs.includes(String(r[k]))); return b },
      is(k: string, v: null) { preds.push(r => r[k] === v); return b },
      order() { return b }, limit(n: number) { cap = n; return b },
      lte() { return b }, or() { return b },
      upsert(r: Row) { op = 'claim'; mutation = r; return b },
      delete() { op = 'delete'; return b }, update() { op = 'update'; return b },
      then(ok: (x: unknown) => unknown, fail: (e: unknown) => unknown) {
        return (async () => {
          if (op === 'claim') {
            const duplicate = tables[table].some(r => r.user_id === mutation.user_id && r.sent_date === mutation.sent_date)
            if (!duplicate) { tables[table].push(mutation); metrics.claimed++ }
            return { data: duplicate ? [] : [mutation], error: null }
          }
          const matched = tables[table].filter(r => preds.every(p => p(r))).slice(0, cap)
          if (op !== 'read' && table === 'push_subscriptions') {
            metrics.metadataMax = Math.max(metrics.metadataMax, ++metrics.metadataParallel)
            metrics.metadataSizes.push(batch)
            await tick()
            metrics.metadataParallel--
            if (state.metadataFailure) throw new Error('simulated metadata timeout')
          }
          if (op === 'delete') {
            tables[table] = tables[table].filter(r => !matched.includes(r))
            if (table === 'daily_digest_log') metrics.release++
          }
          const keys = fields.split(', ')
          return { data: matched.map(r => Object.fromEntries(keys.map(k => [k, r[k]]))), error: null }
        })().then(ok, fail)
      },
    }
    return b
  })
  const run = async (post = false) => {
    const req = new NextRequest('http://localhost/api/cron/daily-digest', {
      method: post ? 'POST' : 'GET', headers: { Authorization: 'Bearer synthetic' },
    })
    const response = await (post ? POST : GET)(req)
    expect(response.status).toBe(200)
    return response.json()
  }
  return { state, devices, tables, run, metrics }
}

beforeEach(() => { process.env.CRON_SECRET = 'synthetic'; jest.clearAllMocks() })
afterEach(() => { jest.restoreAllMocks() })

it('caps 6 × 66 at 4 simultaneous recipients, 2 devices per recipient, 8 sends; serializes 64-key metadata', async () => {
  const { run, metrics } = fixture(6, 66)
  expect((await run()).sentUsers).toBe(6)
  expect(metrics).toMatchObject({ peak: 8, ownersPeak: 4, userPeak: 2, metadataMax: 1, claimed: 6, release: 0 })
  expect(metrics.metadataSizes.sort((a,b) => a-b)).toEqual([...Array(6).fill(2), ...Array(6).fill(64)])
  expect(new Set(metrics.deliveries).size).toBe(396)
  expect((await run(true)).skippedReasons.alreadySent).toBe(6)
  expect(metrics.deliveries).toHaveLength(396)
})

it('keeps partial and uncertain claims despite metadata errors, but retries definitive zero next invocation', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const f = fixture(3, 2)
  f.state.metadataFailure = true
  f.state.outcome = id => id.startsWith('u0') ? (id.endsWith('000') ? 201 : 410) : id.startsWith('u1') ? 0 : 429
  const first = await f.run()
  expect(first).toMatchObject({ sentUsers: 1, skippedReasons: { pushError: 1, pushNoDelivery: 1 } })
  expect(f.metrics.release).toBe(1)
  f.state.metadataFailure = false; f.state.outcome = () => 201
  expect(await f.run(true)).toMatchObject({ sentUsers: 1, skippedReasons: { alreadySent: 2 } })
  expect(f.metrics.deliveries.slice(6)).toEqual(['u2-000', 'u2-001'])
})

it('checks queued device bindings again and does not remove a newly registered version', async () => {
  const f = fixture(1, 5)
  f.state.atRefresh = ids => {
    if (ids.includes('u0-002')) {
      f.devices[2].user_id = 'new-owner'
      f.devices[3].p256dh = 'replacement-key'
    }
  }
  f.state.outcome = id => {
    if (id === 'u0-004') { f.devices[4].updated_at = '2026-01-02T00:00:00Z'; return 410 }
    return 201
  }
  expect((await f.run()).sentUsers).toBe(1)
  expect(f.metrics.deliveries).toEqual(['u0-000', 'u0-001', 'u0-004'])
  expect(f.tables.push_subscriptions).toHaveLength(5)
})

it('allows a known pre-send lookup failure to retry, but keeps a claim after an accepted earlier wave', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const f = fixture(2, 4)
  f.state.atRefresh = ids => {
    if (ids.includes('u0-000') || ids.includes('u1-002')) throw new Error('synthetic read unavailable')
  }
  expect(await f.run()).toMatchObject({ sentUsers: 1, skippedReasons: { pushError: 1 } })
  f.state.atRefresh = () => {}
  expect(await f.run(true)).toMatchObject({ sentUsers: 1, skippedReasons: { alreadySent: 1 } })
  expect(f.metrics.deliveries).toHaveLength(6)
})

it.each([0, 408, 500, 503])('keeps the daily claim on uncertain provider response %i', async code => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const f = fixture(1, 1)
  f.state.outcome = () => code
  expect(await f.run()).toMatchObject({ sentUsers: 0, skippedReasons: { pushError: 1 } })
  expect(await f.run(true)).toMatchObject({ sentUsers: 0, skippedReasons: { alreadySent: 1 } })
  expect(f.metrics.deliveries).toHaveLength(1)
})

it('overlapping GET and POST take a single claim per owner', async () => {
  const f = fixture(4, 4)
  const pair = await Promise.all([f.run(), f.run(true)])
  expect(pair.reduce((n,v) => n + v.sentUsers, 0)).toBe(4)
  expect(f.metrics.claimed).toBe(4)
  expect(f.metrics.deliveries).toHaveLength(16)
  expect(new Set(f.metrics.deliveries).size).toBe(16)
})
