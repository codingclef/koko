'use client'

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Users } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { useFamily } from '@/hooks/useFamily'
import { ApiClientError, postJson } from '@/lib/api-client'
import { supabase } from '@/lib/supabase'
import {
  captureFamilyInviteHandoff, clearFamilyInviteHandoff, FAMILY_INVITE_CODE_MAX_LENGTH, FAMILY_INVITE_MISSING_NEXT, FAMILY_INVITE_OAUTH_NEXT, isNewFamilyInviteCode,
  newFamilyInviteInPath, readFamilyInviteHandoff, safeFamilyInviteOAuthNext, saveFamilyInviteHandoff,
} from '@/lib/family-invite-code'

type JoinAttempt = {
  actor: string
  authGeneration: number
  inviteRevision: number
  href: string
  handoff: ReturnType<typeof captureFamilyInviteHandoff>
}

function JoinInner() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { user, loading: authLoading, authGeneration, isAuthGenerationCurrent } = useAuth()
  const { loading: familyLoading } = useFamily(user, { generation: authGeneration, isCurrent: isAuthGenerationCurrent })

  const codeFromUrl = searchParams.get('code')?.toUpperCase() ?? ''
  const missingInvite = safeFamilyInviteOAuthNext(`/join?${searchParams}`) === FAMILY_INVITE_MISSING_NEXT
  const [joinCode, setJoinCode] = useState(missingInvite ? '' : codeFromUrl)
  const [inviteReady, setInviteReady] = useState(false)
  const [inviteRevision, setInviteRevision] = useState(0)
  const liveRevision = useRef(0)
  const mounted = useRef(false)
  const lastReadUrl = useRef<string | null>(null)
  const activeJoin = useRef<JoinAttempt | null>(null)
  const [pending, setPending] = useState<JoinAttempt | null>(null)
  const [joinError, setJoinError] = useState<{ authGeneration: number; inviteRevision: number; message: string } | null>(null)
  const joining = pending?.authGeneration === authGeneration && pending?.inviteRevision === inviteRevision
  const error = joinError?.authGeneration === authGeneration && joinError.inviteRevision === inviteRevision
    ? joinError.message : null

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      activeJoin.current = null
    }
  }, [])

  useEffect(() => {
    const syncInvite = () => {
      const here = new URL(window.location.href)
      if (lastReadUrl.current === here.href) return
      const revision = ++liveRevision.current
      const requestPath = here.pathname + here.search
      const misplacedInvite = safeFamilyInviteOAuthNext(requestPath) !== requestPath
      const missing = misplacedInvite || here.searchParams.get('invite') === 'missing'
      const incoming = newFamilyInviteInPath(requestPath + here.hash)
      const legacy = here.searchParams.get('code')?.toUpperCase() ?? ''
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
      } else if (!legacy) {
        handoff = readFamilyInviteHandoff()
      } else {
        clearFamilyInviteHandoff()
      }
      lastReadUrl.current = window.location.href
      queueMicrotask(() => {
        if (!mounted.current || liveRevision.current !== revision) return
        setInviteRevision(revision)
        setJoinCode(missing ? '' : handoff ?? legacy)
        setInviteReady(true)
      })
    }
    syncInvite()
    window.addEventListener('hashchange', syncInvite)
    window.addEventListener('popstate', syncInvite)
    return () => {
      window.removeEventListener('hashchange', syncInvite)
      window.removeEventListener('popstate', syncInvite)
    }
  }, [searchParams])

  useEffect(() => {
    if (inviteReady && !authLoading && !user) {
      const hasNewInvite = isNewFamilyInviteCode(joinCode) || searchParams.get('invite') === 'pending'
      const legacy = codeFromUrl && !isNewFamilyInviteCode(codeFromUrl) ? `?code=${encodeURIComponent(codeFromUrl)}` : ''
      const next = missingInvite ? FAMILY_INVITE_MISSING_NEXT : hasNewInvite ? FAMILY_INVITE_OAUTH_NEXT : '/join' + legacy
      router.replace(`/login?next=${encodeURIComponent(next)}`)
    }
  }, [user, authLoading, router, codeFromUrl, inviteReady, joinCode, missingInvite, searchParams])

  const isCurrentAttempt = (attempt: JoinAttempt) => mounted.current && activeJoin.current === attempt
    && isAuthGenerationCurrent(attempt.authGeneration) && liveRevision.current === attempt.inviteRevision
    && window.location.href === attempt.href && attempt.handoff.isCurrent()

  const handleJoin = async () => {
    const code = joinCode.trim()
    if (!code || !user || !isAuthGenerationCurrent(authGeneration) || liveRevision.current !== inviteRevision
      || lastReadUrl.current !== window.location.href) return
    if (activeJoin.current && isCurrentAttempt(activeJoin.current)) return
    const attempt: JoinAttempt = {
      actor: user.id, authGeneration, inviteRevision, href: window.location.href, handoff: captureFamilyInviteHandoff(),
    }
    activeJoin.current = attempt
    setPending(attempt)
    setJoinError(null)

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
      if (!isCurrentAttempt(attempt)) return
      if (sessionError || !session?.access_token) throw new Error('No active session')
      if (session.user.id !== attempt.actor) return
      // No session lookup after this guard: the same actor's token is fixed for this fetch.
      await postJson('/api/family/join', { inviteCode: code }, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (!isCurrentAttempt(attempt)) return
      attempt.handoff.clearIfOwned(code)
      router.replace('/reminders')
    } catch (e) {
      if (!isCurrentAttempt(attempt)) return
      const isNew = isNewFamilyInviteCode(code)
      if (isNew && e instanceof ApiClientError && (e.status === 404 || e.status === 409)) {
        attempt.handoff.clearIfOwned(code)
        setJoinCode('')
      }
      const message = e instanceof ApiClientError && e.message === 'Invalid invite code'
        ? (isNew ? '이 초대 링크는 더 이상 사용할 수 없어요. 새 링크를 받아 주세요.' : '올바르지 않은 초대 코드예요')
        : e instanceof ApiClientError && e.message === 'Already in a family'
          ? '이미 가입한 가족은 이 링크로 바뀌지 않아요.'
          : '오류가 발생했어요'
      setJoinError({ authGeneration: attempt.authGeneration, inviteRevision: attempt.inviteRevision, message })
    } finally {
      if (mounted.current && activeJoin.current === attempt) {
        activeJoin.current = null
        setPending((current) => current === attempt ? null : current)
      }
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
            onChange={(e) => {
              setInviteRevision(++liveRevision.current)
              setJoinCode(e.target.value.toUpperCase())
            }}
            placeholder="초대 코드 입력"
            aria-label="초대 코드"
            maxLength={FAMILY_INVITE_CODE_MAX_LENGTH}
            className="w-full px-4 py-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-800 dark:text-stone-100 font-mono text-sm pwa-focus-min text-center focus:outline-none focus:ring-2 focus:ring-accent-300 mb-4"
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
