import type { FamilyInviteMode } from '@/lib/family-invite-code'

const EXACT_CONTRACT = 'koko-family-invites-v2-20261217'

export function getFamilyInviteMode(): FamilyInviteMode {
  // Switches are read only on the server. Issuance is never implied by schema readiness.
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
