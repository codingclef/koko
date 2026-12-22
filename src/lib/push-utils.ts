import { supabaseAdmin } from '@/lib/supabase-admin'
import webpush from '@/lib/webpush'
import { digestChunks } from '@/lib/daily-digest-pagination'
import { REMINDER_TIME_ZONE } from '@/lib/reminders'
import type { EventAction } from '@/types/push'

type PushSub = { id: string; endpoint: string; p256dh: string; auth: string }

/** push 구독 목록에 payload를 발송하고 만료 구독을 정리한다. */
export async function dispatchPushNotifications(
  subs: PushSub[],
  payload: string,
  options?: { digestBatchActiveIds: true },
): Promise<{ sent: number; removed: number; failed: number }> {
  if (!subs.length) return { sent: 0, removed: 0, failed: 0 }
  const ids = subs.map((sub) => sub.id)
  const active = new Set<string>()
  // Every digest dispatch rechecks only its own subscription IDs. Finish all
  // lookups before sending the first device, so an incomplete lookup never sends.
  const batches = options?.digestBatchActiveIds ? digestChunks(ids) : [ids]
  for (const batch of batches) {
    const { data: activeIds, error } = await supabaseAdmin.rpc('get_active_push_subscription_ids', {
      p_subscription_ids: batch,
    })
    if (error || (options?.digestBatchActiveIds && !Array.isArray(activeIds))) {
      throw new Error('Push recipient access lookup failed')
    }
    const requested = new Set(batch)
    for (const id of activeIds ?? []) {
      if (options?.digestBatchActiveIds && !requested.has(id)) throw new Error('Unexpected active push recipient')
      active.add(id)
    }
  }
  const successIds: string[] = []
  const staleIds: string[] = []
  let failed = 0

  await Promise.all(
    subs.filter((sub) => active.has(sub.id)).map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: 86400, urgency: 'high' }
        )
        successIds.push(sub.id)
      } catch (err: unknown) {
        const status = (err as { statusCode?: number } | null)?.statusCode
        if (status === 404 || status === 410) staleIds.push(sub.id)
        else failed += 1
      }
    })
  )

  await Promise.all([
    successIds.length
      ? supabaseAdmin
          .from('push_subscriptions')
          .update({ last_used_at: new Date().toISOString() })
          .in('id', successIds)
      : Promise.resolve(),
    staleIds.length
      ? supabaseAdmin.from('push_subscriptions').delete().in('id', staleIds)
      : Promise.resolve(),
  ])

  if (failed > 0) console.error('[push-utils] delivery_failed', { count: failed })
  return { sent: successIds.length, removed: staleIds.length, failed }
}

export interface EventNotificationParams {
  familyId: string
  calendarId: string | null
  actorUserId: string
  action: EventAction
  eventTitle: string
  eventStartAt: string
}

/**
 * 이벤트 action에 따라 가족/캘린더 멤버에게 푸시 알림을 발송한다.
 * actor 본인은 제외된다.
 */
export async function sendEventNotification(params: EventNotificationParams): Promise<void> {
  const { familyId, calendarId, actorUserId, action, eventTitle, eventStartAt } = params

  let targetUserIds: string[]

  if (calendarId) {
    const { data: members } = await supabaseAdmin
      .from('calendar_members')
      .select('user_id')
      .eq('calendar_id', calendarId)
      .neq('user_id', actorUserId)
    targetUserIds = (members ?? []).map((m) => m.user_id)
  } else {
    const { data: members } = await supabaseAdmin
      .from('family_members')
      .select('user_id')
      .eq('family_id', familyId)
      .neq('user_id', actorUserId)
    targetUserIds = (members ?? []).map((m) => m.user_id)
  }

  if (targetUserIds.length === 0) return

  try {
    const { data: disabledPrefs } = await supabaseAdmin
      .from('user_preferences')
      .select('user_id')
      .in('user_id', targetUserIds)
      .eq('notify_event_changes', false)
    if (disabledPrefs?.length) {
      const disabledSet = new Set(disabledPrefs.map((p) => p.user_id))
      targetUserIds = targetUserIds.filter((id) => !disabledSet.has(id))
      if (targetUserIds.length === 0) return
    }
  } catch {
    // 알림 설정 조회 실패 시 기본값(수신 허용)으로 계속 진행한다.
  }

  const { data: subs } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .in('user_id', targetUserIds)

  if (!subs?.length) return

  const payload = JSON.stringify({
    title: buildEventNotificationTitle(action),
    body: buildEventNotificationBody(action, eventTitle, eventStartAt),
    url: '/',
  })

  await dispatchPushNotifications(subs, payload)
}

function buildEventNotificationTitle(action: EventAction): string {
  if (action === 'created') return '새 일정이 추가됐어요'
  if (action === 'updated') return '일정이 변경됐어요'
  return '일정이 삭제됐어요'
}

function buildEventNotificationBody(action: EventAction, title: string, startAt: string): string {
  if (action === 'deleted') return title
  const d = new Date(startAt)
  const dateStr = d.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    timeZone: REMINDER_TIME_ZONE,
  })
  return `${title} · ${dateStr}`
}
