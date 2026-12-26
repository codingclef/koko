'use client'

import { Suspense, useEffect } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { AppSplash } from '@/components/AppSplash'
import { safeNextPath } from '@/lib/auth'
import { clearFamilyInviteHandoff, FAMILY_INVITE_OAUTH_NEXT, safeFamilyInviteOAuthNext } from '@/lib/family-invite-code'

function LoginInner() {
  const { user, loading } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const requestedNext = safeNextPath(searchParams.get('next'))
  const next = safeFamilyInviteOAuthNext(requestedNext)
  const error = searchParams.get('error')

  useEffect(() => {
    if (next !== requestedNext) {
      const current = new URL(window.location.href)
      current.searchParams.set('next', next)
      window.history.replaceState(window.history.state, '', current.pathname + current.search)
    }
    if (next !== FAMILY_INVITE_OAUTH_NEXT) clearFamilyInviteHandoff()
    if (!loading && user) {
      router.replace(next)
    }
  }, [user, loading, router, next, requestedNext])

  const handleGoogleLogin = async () => {
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    })
  }

  if (loading) {
    return <AppSplash />
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-6 bg-white dark:bg-stone-950">
      <div className="w-full max-w-sm flex flex-col items-center gap-8">
        <div className="text-center">
          <div className="mb-4">
            <Image src="/logo.webp" alt="Koko" width={80} height={80} className="mx-auto" />
          </div>
          <h1 className="text-3xl font-bold text-stone-800 dark:text-stone-100">Koko</h1>
          <p className="text-stone-400 dark:text-stone-500 mt-2 text-sm">가족과 함께하는 패밀리 허브</p>
        </div>

        {error === 'unauthorized' && (
          <div className="w-full px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-sm text-center">
            이 서비스는 초대된 가족만 이용할 수 있어요
          </div>
        )}

        {error === 'auth_callback_failed' && (
          <div className="w-full px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-sm text-center">
            로그인 처리 중 문제가 발생했어요. 다시 시도해주세요.
          </div>
        )}

        <button
          onClick={handleGoogleLogin}
          className="w-full flex items-center justify-center gap-3 px-6 py-3.5 rounded-2xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-200 font-semibold text-sm hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors shadow-sm"
        >
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Google로 로그인
        </button>

        <div className="text-center text-xs leading-relaxed text-stone-500 dark:text-stone-400">
          <p>초대된 가족만 이용할 수 있어요.</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
            <Link
              href="/about"
              prefetch={false}
              className="font-semibold text-orange-600 underline underline-offset-4 hover:text-orange-700 dark:text-orange-400 dark:hover:text-orange-300"
            >
              Koko 소개 보기
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/privacy"
              prefetch={false}
              className="hover:text-stone-700 dark:hover:text-stone-200"
            >
              개인정보처리방침
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/terms"
              prefetch={false}
              className="hover:text-stone-700 dark:hover:text-stone-200"
            >
              이용약관
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<AppSplash />}>
      <LoginInner />
    </Suspense>
  )
}
