'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Users } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { useFamily } from '@/hooks/useFamily'
import { ApiClientError, postJsonWithAuth } from '@/lib/api-client'
import {
  clearFamilyInviteHandoff, FAMILY_INVITE_CODE_MAX_LENGTH, FAMILY_INVITE_MISSING_NEXT, FAMILY_INVITE_OAUTH_NEXT, isNewFamilyInviteCode,
  newFamilyInviteInPath, readFamilyInviteHandoff, safeFamilyInviteOAuthNext, saveFamilyInviteHandoff,
} from '@/lib/family-invite-code'

function JoinInner() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const { loading: familyLoading } = useFamily(user)

  const codeFromUrl = searchParams.get('code')?.toUpperCase() ?? ''
  const missingInvite = safeFamilyInviteOAuthNext(`/join?${searchParams}`) === FAMILY_INVITE_MISSING_NEXT
  const [joinCode, setJoinCode] = useState(missingInvite ? '' : codeFromUrl)
  const [inviteReady, setInviteReady] = useState(false)
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const here = new URL(window.location.href)
    const requestPath = here.pathname + here.search
    const misplacedInvite = safeFamilyInviteOAuthNext(requestPath) !== requestPath
    const missing = misplacedInvite || here.searchParams.get('invite') === 'missing'
    const incoming = newFamilyInviteInPath(requestPath + here.hash)
    let handoff = null
    if (missing) {
      clearFamilyInviteHandoff()
      if (misplacedInvite) window.history.replaceState(window.history.state, '', FAMILY_INVITE_MISSING_NEXT)
    } else if (incoming) {
      handoff = incoming.code
      saveFamilyInviteHandoff(handoff)
      here.searchParams.delete('code')
      here.hash = ''
      window.history.replaceState(window.history.state, '', here.pathname + here.search)
    } else if (!codeFromUrl) {
      handoff = readFamilyInviteHandoff()
    } else {
      clearFamilyInviteHandoff()
    }
    queueMicrotask(() => {
      if (missing) setJoinCode('')
      else if (handoff) setJoinCode(handoff)
      setInviteReady(true)
    })
  }, [codeFromUrl])

  useEffect(() => {
    if (inviteReady && !authLoading && !user) {
      const hasNewInvite = isNewFamilyInviteCode(joinCode) || searchParams.get('invite') === 'pending'
      const legacy = codeFromUrl && !isNewFamilyInviteCode(codeFromUrl) ? `?code=${encodeURIComponent(codeFromUrl)}` : ''
      const next = missingInvite ? FAMILY_INVITE_MISSING_NEXT : hasNewInvite ? FAMILY_INVITE_OAUTH_NEXT : '/join' + legacy
      router.replace(`/login?next=${encodeURIComponent(next)}`)
    }
  }, [user, authLoading, router, codeFromUrl, inviteReady, joinCode, missingInvite, searchParams])

  const handleJoin = async () => {
    if (!joinCode.trim() || !user) return
    setJoining(true)
    setError(null)

    try {
      await postJsonWithAuth('/api/family/join', { inviteCode: joinCode.trim() })
      clearFamilyInviteHandoff()
      router.replace('/reminders')
    } catch (e) {
      if (isNewFamilyInviteCode(joinCode.trim()) && e instanceof ApiClientError && (e.status === 404 || e.status === 409)) {
        clearFamilyInviteHandoff()
        setJoinCode('')
      }
      setError(
        e instanceof ApiClientError && e.message === 'Invalid invite code'
          ? (isNewFamilyInviteCode(joinCode.trim()) ? '이 초대 링크는 더 이상 사용할 수 없어요. 새 링크를 받아 주세요.' : '올바르지 않은 초대 코드예요')
          : e instanceof ApiClientError && e.message === 'Already in a family'
            ? '이미 가입한 가족은 이 링크로 바뀌지 않아요.'
            : '오류가 발생했어요'
      )
    } finally {
      setJoining(false)
    }
  }

  if (!inviteReady || authLoading || familyLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
      </div>
    )
  }

  return (
    <div className="max-w-lg mx-auto px-4 min-h-screen flex flex-col items-center justify-center">
      <div className="w-full">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-accent-50 dark:bg-accent-950/40 mb-4">
            <Users size={32} className="text-accent-400" />
          </div>
          <h1 className="text-2xl font-bold text-stone-800 dark:text-stone-100">가족에 합류하기</h1>
          <p className="text-sm text-stone-400 dark:text-stone-500 mt-2">초대 코드를 확인하고 합류하세요</p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-stone-900 border border-stone-100 dark:border-stone-800 p-6">
          <label className="text-xs font-semibold text-stone-400 dark:text-stone-500 uppercase tracking-wide mb-3 block">
            초대 코드
          </label>
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="초대 코드 입력"
            aria-label="초대 코드"
            maxLength={FAMILY_INVITE_CODE_MAX_LENGTH}
            className="w-full px-4 py-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-800 dark:text-stone-100 font-mono text-sm text-center focus:outline-none focus:ring-2 focus:ring-accent-300 mb-4"
          />
          {error && <p className="text-xs text-red-400 mb-3">{error}</p>}
          {!error && !joinCode && missingInvite && (
            <p className="text-xs text-stone-600 dark:text-stone-400 mb-3">초대 링크를 다시 열거나 코드를 붙여 넣어 주세요.</p>
          )}
          <button
            onClick={handleJoin}
            disabled={joining || joinCode.length < 6}
            className="w-full py-3 rounded-xl bg-accent-400 hover:bg-accent-500 disabled:opacity-50 text-white font-bold text-base transition-colors shadow-sm"
          >
            {joining ? '합류 중...' : '가족에 합류하기'}
          </button>
          <p className="text-xs text-stone-400 dark:text-stone-500 text-center mt-3">
            {isNewFamilyInviteCode(joinCode.trim())
              ? '이 링크는 한 번만 사용할 수 있어요. 이미 가입한 가족은 바뀌지 않아요.'
              : '합류하면 현재 내 가족에서 나가고 새 가족으로 이동합니다'}
          </p>
        </div>
      </div>
    </div>
  )
}

export default function JoinPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
      </div>
    }>
      <JoinInner />
    </Suspense>
  )
}
