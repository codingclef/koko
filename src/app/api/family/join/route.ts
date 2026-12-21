import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSessionUser, getAuthenticatedUserId } from '@/lib/api-auth'
import { isNewFamilyInviteCode } from '@/lib/family-invite-code'
import { getFamilyInviteMode, hasFamilyInviteContract } from '@/lib/family-invite-availability'
import { supabaseAdmin } from '@/lib/supabase-admin'

const MAX_JOIN_BODY_BYTES = 4 * 1024
type JoinPayload = { inviteCode?: unknown; displayName?: unknown } | null

async function readJoinBody(req: NextRequest): Promise<{ payload: JoinPayload } | { status: 400 | 413 }> {
  const declaredLength = Number(req.headers.get('content-length') ?? 0)
  if (declaredLength > MAX_JOIN_BODY_BYTES) return { status: 413 }
  if (!req.body || req.bodyUsed || req.body.locked) return { status: 400 }

  const reader = req.body.getReader()
  try {
    const body = new Uint8Array(MAX_JOIN_BODY_BYTES)
    let length = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        return { payload: JSON.parse(new TextDecoder().decode(body.subarray(0, length))) as JoinPayload }
      }
      if (value.length > body.length - length) {
        void reader.cancel().catch(() => undefined)
        return { status: 413 }
      }
      body.set(value, length)
      length += value.length
    }
  } catch {
    return { status: 400 }
  } finally {
    reader.releaseLock()
  }
}

export async function POST(req: NextRequest) {
  // Both branches still validate the actual session before any join; this
  // cheap guard keeps requests without a credential from being parsed at all.
  const authorization = req.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ') || !authorization.slice(7).trim()) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = await readJoinBody(req)
  if ('status' in body) {
    return NextResponse.json({ error: body.status === 413 ? 'Request too large' : 'Invalid request' }, { status: body.status })
  }
  const rawCode = body.payload?.inviteCode
  const displayName = typeof body.payload?.displayName === 'string' ? body.payload.displayName : undefined
  if (typeof rawCode === 'string' && rawCode.trim().length === 26 && isNewFamilyInviteCode(rawCode.trim())) {
    const headers = { 'Cache-Control': 'private, no-store' }
    const unavailable = () => NextResponse.json({ error: 'Family invite unavailable' }, { status: 503, headers })
    if (getFamilyInviteMode() === 'hidden') return unavailable()
    const user = await getAuthenticatedSessionUser(req)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
    // This pilot admits only preapproved regular app members; SQL independently checks their current access and family.
    if (user.appRole !== 'member') return NextResponse.json({ error: 'Family invite unavailable' }, { status: 403, headers })
    if (!await hasFamilyInviteContract()) return unavailable()
    const { data: familyId, error } = await supabaseAdmin.rpc('accept_family_invite_v2', {
      p_actor: user.id,
      p_code: rawCode.trim().toUpperCase(),
      p_display_name: displayName?.trim().slice(0, 80) || null,
    })
    if (error?.message === 'invalid_invite') return NextResponse.json({ error: 'Invalid invite code' }, { status: 404, headers })
    if (error?.message === 'already_in_family') return NextResponse.json({ error: 'Already in a family' }, { status: 409, headers })
    if (error || !familyId) return NextResponse.json({ error: 'Failed to join family' }, { status: 500, headers })
    return NextResponse.json({ familyId }, { headers })
  }

  const userId = await getAuthenticatedUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const inviteCode = rawCode
  if (typeof inviteCode !== 'string' || !inviteCode) {
    return NextResponse.json({ error: 'inviteCode is required' }, { status: 400 })
  }

  const { data: familyId, error } = await supabaseAdmin.rpc('join_family_by_invite_code', {
    p_user_id: userId,
    p_invite_code: inviteCode,
    p_display_name: displayName?.trim() || null,
  })

  if (error) {
    console.error('[API /family/join] join_family_by_invite_code error:', error)
    return NextResponse.json({ error: 'Failed to join family' }, { status: 500 })
  }

  if (!familyId) {
    return NextResponse.json({ error: 'Invalid invite code' }, { status: 404 })
  }

  return NextResponse.json({ familyId })
}
