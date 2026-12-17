import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { dispatchPushNotifications } from '@/lib/push-utils'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'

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

function getTodayKST(): { start: string; end: string; date: string } {
  const nowKST = new Date(Date.now() + 9 * 60 * 60 * 1000)
  const dateStr = nowKST.toISOString().slice(0, 10)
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
    timeZone: 'Asia/Seoul',
  })
}

function buildBody(events: EventRow[]): string {
  const sorted = [...events].sort((a, b) => {
    if (a.is_all_day !== b.is_all_day) return a.is_all_day ? -1 : 1
    if (a.start_at !== b.start_at) return a.start_at < b.start_at ? -1 : 1
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0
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

async function queryTodayEvents(
  filter: { type: 'family'; ids: string[] } | { type: 'calendar'; ids: string[] },
  todayStart: string,
  todayEnd: string
): Promise<EventRow[]> {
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

  const query =
    filter.type === 'family'
      ? base.in('family_id', filter.ids).is('calendar_id', null)
      : base.in('calendar_id', filter.ids)

  const { data, error } = await query
  if (error) throw new Error(`queryTodayEvents failed: ${error.message}`)
  return (data ?? []) as EventRow[]
}

function digestJson(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function createSkippedReasons(alreadySent = 0) {
  return { alreadySent, noSubscriptions: 0, noEvents: 0, claimConflict: 0, claimError: 0, pushNoDelivery: 0, pushError: 0 }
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
  const { start: todayStart, end: todayEnd, date: sentDate } = getTodayKST()

  const { data: subRows, error: subError } = await supabaseAdmin.from('push_subscriptions').select('user_id')
  if (subError) return digestJson({ error: 'DB error' }, 500)
  const allUserIds = [...new Set((subRows ?? []).map((r) => r.user_id).filter(Boolean))] as string[]
  if (allUserIds.length === 0) return digestResult(0, createSkippedReasons())

  const { data: sentLogs, error: sentLogsError } = await supabaseAdmin
    .from('daily_digest_log')
    .select('user_id')
    .eq('sent_date', sentDate)
    .in('user_id', allUserIds)
  if (sentLogsError) return digestJson({ error: 'DB error' }, 500)
  const alreadySentSet = new Set((sentLogs ?? []).map((r) => r.user_id))
  const pendingUserIds = allUserIds.filter((id) => !alreadySentSet.has(id))
  const skippedReasons = createSkippedReasons(allUserIds.length - pendingUserIds.length)
  if (pendingUserIds.length === 0) return digestResult(0, skippedReasons)

  const [memberRows, calMemberRows, allSubsRows] = await Promise.all([
    supabaseAdmin.from('family_members').select('user_id, family_id').in('user_id', pendingUserIds),
    supabaseAdmin.from('calendar_members').select('user_id, calendar_id').in('user_id', pendingUserIds),
    supabaseAdmin.from('push_subscriptions').select('id, endpoint, p256dh, auth, user_id').in('user_id', pendingUserIds),
  ])
  if (memberRows.error || calMemberRows.error || allSubsRows.error) {
    return digestJson({ error: 'DB error' }, 500)
  }

  const userFamilyMap = new Map<string, string>()
  for (const row of memberRows.data ?? []) {
    if (row.user_id && row.family_id) userFamilyMap.set(row.user_id, row.family_id)
  }

  const userCalendarMap = new Map<string, string[]>()
  for (const row of calMemberRows.data ?? []) {
    if (!row.user_id || !row.calendar_id) continue
    const arr = userCalendarMap.get(row.user_id) ?? []
    arr.push(row.calendar_id)
    userCalendarMap.set(row.user_id, arr)
  }

  const familyIds = [...new Set([...userFamilyMap.values()])]
  const calendarIds = [...new Set([...userCalendarMap.values()].flat())]

  let familyEvents: EventRow[], calEvents: EventRow[]
  try {
    ;[familyEvents, calEvents] = await Promise.all([
      familyIds.length > 0 ? queryTodayEvents({ type: 'family', ids: familyIds }, todayStart, todayEnd) : Promise.resolve([]),
      calendarIds.length > 0 ? queryTodayEvents({ type: 'calendar', ids: calendarIds }, todayStart, todayEnd) : Promise.resolve([]),
    ])
  } catch {
    return digestJson({ error: 'DB error' }, 500)
  }

  const todayStartMs = new Date(todayStart).getTime()

  // end_at=null 종일 이벤트는 DB .or() 필터를 통과하므로 메모리에서 보정
  const allEvents = [...familyEvents, ...calEvents].filter((e) => {
    if (!e.is_all_day) return true
    return new Date(e.end_at ?? e.start_at).getTime() >= todayStartMs
  })

  const subsByUser = new Map<string, PushSubRow[]>()
  for (const sub of allSubsRows.data ?? []) {
    if (!sub.user_id) continue
    const { user_id, ...pushSub } = sub
    const arr = subsByUser.get(user_id) ?? []
    arr.push(pushSub)
    subsByUser.set(user_id, arr)
  }

  const outcomes = await Promise.all(
    pendingUserIds.map(async (userId): Promise<PendingOutcome> => {
      const familyId = userFamilyMap.get(userId)
      const myCalendarIds = new Set(userCalendarMap.get(userId) ?? [])
      const userSubs = subsByUser.get(userId)
      if (!userSubs?.length) return 'noSubscriptions'

      const visibleEvents = allEvents.filter(
        (e) => e.family_id === familyId && (e.calendar_id === null || myCalendarIds.has(e.calendar_id))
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
        const { sent } = await dispatchPushNotifications(userSubs, payload)
        if (sent === 0) {
          await supabaseAdmin.from('daily_digest_log').delete().eq('user_id', userId).eq('sent_date', sentDate)
          return 'pushNoDelivery'
        }
        return 'sent'
      } catch {
        await supabaseAdmin.from('daily_digest_log').delete().eq('user_id', userId).eq('sent_date', sentDate)
        return 'pushError'
      }
    })
  )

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
