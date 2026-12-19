'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { postJsonWithAuth } from '@/lib/api-client'
import { useAsyncData } from '@/hooks/useAsyncData'
import type { FamilyInviteMode } from '@/lib/family-invite-code'

interface FamilyData {
  familyId: string | null
  appRole: 'admin' | 'member'
  familyInviteMode?: FamilyInviteMode
}

type FamilySnapshot = FamilyData & { proof?: { actor: string; authGeneration: number; revision: number } }
type Scope = { actor: string | undefined; sessionGeneration: number; authGeneration: number; revision: number; joinedFamily: string | null }
type AuthGuard = { generation: number; isCurrent: (generation: number) => boolean }

export function useFamily(user: User | null, authGuard?: AuthGuard) {
  const actor = user?.id
  const sessionGeneration = authGuard?.generation ?? 0
  const [scope, setScope] = useState<Scope>({ actor, sessionGeneration, authGeneration: 0, revision: 0, joinedFamily: null })
  // Drop an old account's successful local join before a new session can use it.
  const current = scope.actor === actor && scope.sessionGeneration === sessionGeneration
    ? scope : { actor, sessionGeneration, authGeneration: scope.authGeneration + 1, revision: 0, joinedFamily: null }
  if (current !== scope) setScope(current)
  const { authGeneration, revision, joinedFamily } = current
  const committedAuth = useRef<{ actor: string; authGeneration: number } | null>(null)
  useLayoutEffect(() => {
    if (!actor) return
    const auth = { actor, authGeneration }
    committedAuth.current = auth
    return () => {
      if (committedAuth.current === auth) committedAuth.current = null
    }
  }, [actor, authGeneration])

  const { value, loading, error, reload } = useAsyncData<FamilySnapshot>({
    enabled: Boolean(actor),
    initialValue: { familyId: null, appRole: 'member' },
    reloadKey: actor ? `${actor}:${authGeneration}:${revision}` : undefined,
    load: async () => {
      const data = await postJsonWithAuth<FamilyData>('/api/family/me')
      return { ...data, proof: actor ? { actor, authGeneration, revision } : undefined }
    },
    onSuccess: (next) => {
      if (!joinedFamily || next.familyId !== joinedFamily || !next.proof || next.proof.actor !== actor
        || next.proof.authGeneration !== authGeneration || next.proof.revision !== revision) return
      setScope((latest) => latest.actor === actor && latest.authGeneration === authGeneration
        && latest.revision === revision && latest.joinedFamily === joinedFamily
        ? { ...latest, joinedFamily: null }
        : latest)
    },
    onError: (e) => console.error('[useFamily] unexpected error:', e),
  })

  const proof = value.proof
  const currentActor = Boolean(actor && proof?.actor === actor && proof.authGeneration === authGeneration)
  const currentRead = currentActor && proof?.revision === revision
  // The successful join response establishes a family, but only a fresh matching
  // family bootstrap may reveal its invite controls.
  const familyId = joinedFamily ?? (currentRead ? value.familyId : null)
  return {
    familyId,
    appRole: currentActor ? value.appRole : 'member',
    familyInviteMode: !loading && currentRead && value.familyId === familyId ? value.familyInviteMode ?? 'hidden' : 'hidden',
    authGeneration,
    setFamilyId: (nextFamily: string): boolean => {
      const auth = committedAuth.current
      // Async join work can outlive its account or a logout followed by the same ID.
      if (!actor || !auth || auth.actor !== actor || auth.authGeneration !== authGeneration
        || (authGuard && !authGuard.isCurrent(sessionGeneration))) return false
      if (nextFamily !== familyId) {
        setScope((latest) => latest.actor === actor && latest.authGeneration === authGeneration
          ? { ...latest, revision: latest.revision + 1, joinedFamily: nextFamily }
          : latest)
      }
      return true
    },
    // An optional recheck must not interrupt navigation after a confirmed join.
    loading: !actor || (!joinedFamily && (loading || (Boolean(proof) && !currentActor))),
    error: actor && !joinedFamily ? error : null,
    reload,
  }
}
