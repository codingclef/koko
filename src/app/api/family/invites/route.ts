import { NextRequest, NextResponse } from 'next/server'
import { getFamilyInviteMode, hasFamilyInviteContract } from '@/lib/family-invite-availability'

const headers = { 'Cache-Control': 'private, no-store' }

const unavailable = () => NextResponse.json({ error: 'Family invite unavailable' }, { status: 503, headers })
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function inviteError(message?: string) {
  if (message === 'forbidden') return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  if (message === 'invite_limit') return NextResponse.json({ error: 'Invite limit reached' }, { status: 409, headers })
  return NextResponse.json({ error: 'Family invite unavailable' }, { status: 500, headers })
}

export async function GET(req: NextRequest) {
  if (getFamilyInviteMode() === 'hidden') return unavailable()
  const { getAuthenticatedUserId } = await import('@/lib/api-auth')
  const userId = await getAuthenticatedUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!await hasFamilyInviteContract()) return unavailable()
  const { supabaseAdmin } = await import('@/lib/supabase-admin')
  const { data, error } = await supabaseAdmin.rpc('list_family_invites_v2', { p_actor: userId })
  if (error) return inviteError(error.message)
  return NextResponse.json({ invites: data ?? [] }, { headers })
}

export async function POST(req: NextRequest) {
  if (getFamilyInviteMode() !== 'issue') return unavailable()
  const { getAuthenticatedUserId } = await import('@/lib/api-auth')
  const userId = await getAuthenticatedUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!await hasFamilyInviteContract()) return unavailable()
  const { supabaseAdmin } = await import('@/lib/supabase-admin')
  const { data, error } = await supabaseAdmin.rpc('issue_family_invite_v2', { p_actor: userId })
  if (error || !data) return inviteError(error?.message)
  return NextResponse.json({ invite: data }, { status: 201, headers })
}

export async function DELETE(req: NextRequest) {
  if (getFamilyInviteMode() === 'hidden') return unavailable()
  const { getAuthenticatedUserId } = await import('@/lib/api-auth')
  const userId = await getAuthenticatedUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!await hasFamilyInviteContract()) return unavailable()
  const inviteId = req.nextUrl.searchParams.get('id')
  if (!inviteId || !UUID.test(inviteId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400, headers })
  const { supabaseAdmin } = await import('@/lib/supabase-admin')
  const { data, error } = await supabaseAdmin.rpc('revoke_family_invite_v2', { p_actor: userId, p_invite_id: inviteId })
  if (error) return inviteError(error.message)
  if (!data) return NextResponse.json({ error: 'Invite unavailable' }, { status: 404, headers })
  return new NextResponse(null, { status: 204, headers })
}
