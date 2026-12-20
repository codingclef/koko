import type { FamilyInviteMode } from '@/lib/family-invite-code'

const EXACT_CONTRACT = 'koko-family-invites-v2-one-admin-existing-app-access-20261219'

export function getFamilyInviteMode(): FamilyInviteMode {
  // Switches are read only on the server. Issuance is never implied by schema readiness or a family outside the database pilot.
  if (process.env.KOKO_FAMILY_INVITE_SCHEMA_READY !== 'true') return 'hidden'
  return process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED === 'true' ? 'issue' : 'manage'
}

export async function hasFamilyInviteContract(): Promise<boolean> {
  if (getFamilyInviteMode() === 'hidden') return false
  try {
    const { supabaseAdmin } = await import('@/lib/supabase-admin')
    const { data, error } = await supabaseAdmin.rpc('family_invite_v2_contract')
    return !error && data === EXACT_CONTRACT
  } catch {
    return false
  }
}

/** Optional display capability; mutation and link acceptance still verify their own permissions. */
export async function getFamilyInviteModeForActor(actorId: string, familyId: string | null): Promise<FamilyInviteMode> {
  const configured = getFamilyInviteMode()
  if (configured === 'hidden' || !familyId) return 'hidden'
  try {
    const { supabaseAdmin } = await import('@/lib/supabase-admin')
    const { data, error } = await supabaseAdmin.rpc('family_invite_v2_capability', { p_actor: actorId })
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return 'hidden'
    if (data.contract !== EXACT_CONTRACT || data.family_id !== familyId) return 'hidden'
    if (data.mode === 'issue') return configured === 'issue' ? 'issue' : 'manage'
    return data.mode === 'manage' ? 'manage' : 'hidden'
  } catch {
    return 'hidden'
  }
}
