import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createDigestSender, mapDigestRecipients } from '@/lib/daily-digest-delivery'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { DigestReadBudget, digestChunks, readDigestPages, type DigestKey } from '@/lib/daily-digest-pagination'
import { APP_TIME_ZONE, getTodayInReminderTimeZone } from '@/lib/reminders'

type EventRow = {
  id: string
  family_id: string
  calendar_id: string | null
  title: string
  start_at: string
  end_at: string | null
  is_all_day: boolean
}

type PushSubRow = { id: string; endpoint: string; p256dh: string; auth: string }

function getTodayRange(): { start: string; end: string; date: string } {
  const dateStr = getTodayInReminderTimeZone()
  return {
    start: `${dateStr}T00:00:00+09:00`,
    end: `${dateStr}T23:59:59+09:00`,
    date: dateStr,
  }
}

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: APP_TIME_ZONE,
  })
}

function buildBody(events: EventRow[]): string {
  const sorted = [...events].sort((a, b) => {
    if (a.is_all_day !== b.is_all_day) return a.is_all_day ? -1 : 1
    if (a.start_at !== b.start_at) return a.start_at < b.start_at ? -1 : 1
    if (a.title !== b.title) return a.title < b.title ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const shown = sorted.slice(0, 5)
  const extra = sorted.length - shown.length
  const lines = shown.map((e) => {
    const prefix = e.is_all_day ? '종일' : formatTime(e.start_at)
    return `・${prefix}  ${e.title}`
  })
  if (extra > 0) lines.push(`외 ${extra}개 일정이 더 있어요`)
  return ['오늘 하루도 힘차게 달려보아요!', ...lines].join('\n')
}

async function readScopedPages<Row>(
  budget: DigestReadBudget,
  ids: readonly string[],
  load: (chunk: string[], after: DigestKey | undefined, limit: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
  key: (row: Row) => DigestKey,
  scope: (row: Row) => string | null,
): Promise<Row[]> {
  const result: Row[] = []
  for (const chunk of digestChunks(ids)) {
    const allowed = new Set(chunk)
    const rows = await readDigestPages(budget, (after, limit) => load(chunk, after, limit), key)
    for (const row of rows) {
      const id = scope(row)
      if (!id || !allowed.has(id)) throw new Error('Digest input outside requested scope')
      result.push(row)
    }
  }
  return result
}

async function queryTodayEvents(
  budget: DigestReadBudget,
  filter: { type: 'family' | 'calendar'; ids: string[] },
  todayStart: string,
  todayEnd: string
): Promise<EventRow[]> {
  return readScopedPages<EventRow>(budget, filter.ids, (ids, after, limit) => {
    const base = supabaseAdmin
      .from('events')
      .select('id, family_id, calendar_id, title, start_at, end_at, is_all_day')
      .eq('is_cancelled', false)
      .lte('start_at', todayEnd)
      .or([
        `and(is_all_day.eq.true,end_at.gte.${todayStart})`,      // 멀티데이 종일
        `and(is_all_day.eq.true,end_at.is.null,start_at.gte.${todayStart})`, // 단일 종일
        `and(is_all_day.eq.false,start_at.gte.${todayStart})`,   // 시간 이벤트
      ].join(','))
    const query = filter.type === 'family'
      ? base.in('family_id', ids).is('calendar_id', null)
      : base.in('calendar_id', ids)
    if (after) query.gt('id', after[0])
    return query.order('id').limit(limit)
  }, (row) => [row.id], (row) => {
    if (filter.type === 'calendar') return row.calendar_id
    return row.calendar_id === null ? row.family_id : null
  })
}

function sameDigestEvent(left: EventRow, right: EventRow): boolean {
  return left.family_id === right.family_id && left.calendar_id === right.calendar_id
    && left.start_at === right.start_at && left.end_at === right.end_at
    && left.is_all_day === right.is_all_day && left.title === right.title
}

function digestJson(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function createSkippedReasons(alreadySent = 0) {
  return { alreadySent, disabled: 0, noSubscriptions: 0, noEvents: 0, claimConflict: 0, claimError: 0, pushNoDelivery: 0, pushError: 0 }
}

function digestResult(sentUsers: number, skippedReasons: ReturnType<typeof createSkippedReasons>) {
  return digestJson({
    sentUsers,
    skippedUsers: Object.values(skippedReasons).reduce((total, count) => total + count, 0),
    skippedReasons,
  })
}

type PendingOutcome = 'sent' | Exclude<keyof ReturnType<typeof createSkippedReasons>, 'alreadySent'>

async function handleDailyDigest(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return digestJson({ error: 'Unauthorized' }, 401)
  }

  try {
    return await runDailyDigest()
  } catch {
    // Unexpected transport/cleanup failures must not serialize error details.
    return digestJson({ error: 'DB error' }, 500)
  }
}

async function runDailyDigest() {
  const { start: todayStart, end: todayEnd, date: sentDate } = getTodayRange()

  const budget = new DigestReadBudget()
  const discoveredSubs = await readDigestPages<{ id: string; user_id: string | null }>(budget, (after, limit) => {
    const query = supabaseAdmin.from('push_subscriptions').select('id, user_id')
    if (after) query.gt('id', after[0])
    return query.order('id').limit(limit)
  }, (row) => [row.id])
  const discoveredOwners = new Map(discoveredSubs.map((row) => [row.id, row.user_id]))
  const allUserIds = [...new Set(discoveredSubs.map((row) => row.user_id).filter((id): id is string => !!id))]
  if (allUserIds.length === 0) return digestResult(0, createSkippedReasons())

  const sentLogs = await readScopedPages<{ user_id: string }>(budget, allUserIds, (ids, after, limit) => {
    const query = supabaseAdmin.from('daily_digest_log').select('user_id').eq('sent_date', sentDate).in('user_id', ids)
    if (after) query.gt('user_id', after[0])
    return query.order('user_id').limit(limit)
  }, (row) => [row.user_id], (row) => row.user_id)
  const alreadySentSet = new Set(sentLogs.map((row) => row.user_id))
  const pendingUserIds = allUserIds.filter((id) => !alreadySentSet.has(id))
  const skippedReasons = createSkippedReasons(allUserIds.length - pendingUserIds.length)
  if (pendingUserIds.length === 0) return digestResult(0, skippedReasons)

  const [memberRows, calMemberRows, allSubsRows, prefRows] = await Promise.all([
    readScopedPages<{ user_id: string; family_id: string }>(budget, pendingUserIds, (ids, after, limit) => {
      const query = supabaseAdmin.from('family_members').select('user_id, family_id').in('user_id', ids)
      if (after) query.gt('user_id', after[0])
      return query.order('user_id').limit(limit)
    }, (row) => [row.user_id], (row) => row.user_id),
    readScopedPages<{ user_id: string; calendar_id: string }>(budget, pendingUserIds, (ids, after, limit) => {
      const query = supabaseAdmin.from('calendar_members').select('user_id, calendar_id').in('user_id', ids)
      // These keys come only from the typed UUID columns of the prior page.
      if (after) query.or(`user_id.gt.${after[0]},and(user_id.eq.${after[0]},calendar_id.gt.${after[1]})`)
      return query.order('user_id').order('calendar_id').limit(limit)
    }, (row) => [row.user_id, row.calendar_id], (row) => row.user_id),
    readScopedPages<PushSubRow & { user_id: string | null }>(budget, pendingUserIds, (ids, after, limit) => {
      const query = supabaseAdmin.from('push_subscriptions').select('id, endpoint, p256dh, auth, user_id').in('user_id', ids)
      if (after) query.gt('id', after[0])
      return query.order('id').limit(limit)
    }, (row) => [row.id], (row) => row.user_id),
    readScopedPages<{ user_id: string; notify_daily_digest: boolean }>(budget, pendingUserIds, (ids, after, limit) => {
      const query = supabaseAdmin.from('user_preferences').select('user_id, notify_daily_digest').in('user_id', ids)
      if (after) query.gt('user_id', after[0])
      return query.order('user_id').limit(limit)
    }, (row) => [row.user_id], (row) => row.user_id),
  ])

  const disabledDigestUsers = new Set(
    prefRows.filter((row) => row.notify_daily_digest === false).map((row) => row.user_id)
  )

  const userFamilyMap = new Map<string, string>()
  for (const row of memberRows) {
    if (!row.family_id || (userFamilyMap.has(row.user_id) && userFamilyMap.get(row.user_id) !== row.family_id)) {
      throw new Error('Digest family membership changed during reads')
    }
    userFamilyMap.set(row.user_id, row.family_id)
  }
  const userCalendarMap = new Map<string, Set<string>>()
  for (const row of calMemberRows) {
    const ids = userCalendarMap.get(row.user_id) ?? new Set<string>()
    ids.add(row.calendar_id)
    userCalendarMap.set(row.user_id, ids)
  }

  const familyIds = [...new Set(userFamilyMap.values())]
  const calendarIds = [...new Set([...userCalendarMap.values()].flatMap((ids) => [...ids]))]
  const [familyEvents, calEvents] = await Promise.all([
    queryTodayEvents(budget, { type: 'family', ids: familyIds }, todayStart, todayEnd),
    queryTodayEvents(budget, { type: 'calendar', ids: calendarIds }, todayStart, todayEnd),
  ])
  // The queries are not one database snapshot. A moved event may be observed
  // twice; count identical rows once, and never decide between conflicting scopes.
  const eventsById = new Map<string, EventRow>()
  for (const event of [...familyEvents, ...calEvents]) {
    const prior = eventsById.get(event.id)
    if (prior && !sameDigestEvent(prior, event)) throw new Error('Digest event changed during reads')
    eventsById.set(event.id, event)
  }

  const todayStartMs = new Date(todayStart).getTime()

  // end_at=null 종일 이벤트는 DB .or() 필터를 통과하므로 메모리에서 보정
  const allEvents = [...eventsById.values()].filter((e) => {
    if (!e.is_all_day) return true
    return new Date(e.end_at ?? e.start_at).getTime() >= todayStartMs
  })

  const subsByUser = new Map<string, PushSubRow[]>()
  const completeSubs = new Map<string, PushSubRow & { user_id: string }>()
  for (const row of allSubsRows) {
    if (!row.user_id) throw new Error('Digest subscription ownership unavailable')
    const discoveredOwner = discoveredOwners.get(row.id)
    const prior = completeSubs.get(row.id)
    if ((discoveredOwner && discoveredOwner !== row.user_id) || (prior && (
      prior.user_id !== row.user_id || prior.endpoint !== row.endpoint || prior.p256dh !== row.p256dh || prior.auth !== row.auth
    ))) throw new Error('Digest subscription changed during reads')
    completeSubs.set(row.id, { ...row, user_id: row.user_id })
  }
  for (const { user_id, ...pushSub } of completeSubs.values()) {
    const arr = subsByUser.get(user_id) ?? []
    arr.push(pushSub)
    subsByUser.set(user_id, arr)
  }

  const send = createDigestSender()
  const outcomes = await mapDigestRecipients(pendingUserIds, async (userId): Promise<PendingOutcome> => {
    if (disabledDigestUsers.has(userId)) return 'disabled'
    const familyId = userFamilyMap.get(userId)
    const myCalendarIds = userCalendarMap.get(userId)
    const userSubs = subsByUser.get(userId)
    if (!userSubs?.length) return 'noSubscriptions'

    const visibleEvents = allEvents.filter(
      (e) => e.family_id === familyId && (e.calendar_id === null || myCalendarIds?.has(e.calendar_id))
    )
    if (visibleEvents.length === 0) return 'noEvents'

    const payload = JSON.stringify({
      title: '오늘의 일정',
      body: buildBody(visibleEvents),
      tag: 'koko-daily-digest',
      url: '/',
    })

    try {
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from('daily_digest_log')
        .upsert({ user_id: userId, sent_date: sentDate }, { onConflict: 'user_id,sent_date', ignoreDuplicates: true })
        .select('user_id')
      if (insertError || !Array.isArray(inserted)) return 'claimError'
      if (inserted.length === 0) return 'claimConflict'
      // Dispatch only after confirming this user's own newly inserted claim.
      if (inserted.length !== 1 || inserted[0]?.user_id !== userId) return 'claimError'
    } catch {
      return 'claimError'
    }

    try {
      const { sent, ambiguous, lookupFailed } = await send(userSubs, payload, userId)
      if (sent > 0) return 'sent'
      // Even one uncertain provider response can mean it accepted a push.
      if (ambiguous > 0) return 'pushError'
      // Only a known-zero attempt can release its claim. Never repeat an
      // ambiguous DELETE: a concurrent invocation may have claimed it anew.
      const { error } = await supabaseAdmin.from('daily_digest_log')
        .delete().eq('user_id', userId).eq('sent_date', sentDate)
      return error || lookupFailed ? 'pushError' : 'pushNoDelivery'
    } catch {
      return 'pushError'
    }
  })

  let sentUsers = 0
  for (const outcome of outcomes) {
    if (outcome === 'sent') sentUsers++
    else skippedReasons[outcome]++
  }
  if (skippedReasons.claimError > 0) {
    console.error('[daily-digest] claim_error', { count: skippedReasons.claimError })
  }
  if (skippedReasons.pushError > 0) {
    console.error('[daily-digest] push_error', { count: skippedReasons.pushError })
  }
  return digestResult(sentUsers, skippedReasons)
}

export async function GET(req: NextRequest) {
  return handleDailyDigest(req)
}

export async function POST(req: NextRequest) {
  return handleDailyDigest(req)
}
