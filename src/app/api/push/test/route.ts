import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser, isAppAdmin } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { dispatchPushNotifications } from '@/lib/push-utils'

export async function POST(req: NextRequest) {
  const authUser = await getAuthenticatedUser(req)
  if (!authUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: { userId?: string } = {}
  try {
    body = (await req.json()) as { userId?: string }
  } catch {
    body = {}
  }

  const targetUserId = body.userId ?? authUser.id

  if (targetUserId !== authUser.id && !(await isAppAdmin(authUser.email))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { data: subs, error } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', targetUserId)

  if (error || !subs?.length) {
    return NextResponse.json({ error: 'No subscriptions found' }, { status: 404 })
  }

  try {
    const payload = JSON.stringify({
      title: 'Koko 알림 테스트',
      body: '알림이 정상적으로 동작합니다!',
      url: '/calendar?tab=settings',
    })
    const result = await dispatchPushNotifications(subs, payload)
    return NextResponse.json(result)
  } catch (err) {
    console.error('[API /push/test] dispatchPushNotifications failed:', err)
    return NextResponse.json({ error: 'Failed to send test notification' }, { status: 500 })
  }
}
