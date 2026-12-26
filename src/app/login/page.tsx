'use client'

import { Suspense, useEffect } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Lock } from 'lucide-react'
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

  const hasError = error === 'unauthorized' || error === 'auth_callback_failed'

  return (
    <div className="relative flex min-h-[var(--app-viewport-height)] flex-col overflow-hidden bg-[var(--background)] px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-[270px] w-[440px] -translate-x-1/2 dark:hidden"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(249, 115, 22, 0.09) 0%, rgba(249, 115, 22, 0.02) 54%, transparent 76%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 left-1/2 hidden h-[300px] w-[460px] -translate-x-1/2 dark:block"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(251, 146, 60, 0.16) 0%, rgba(249, 115, 22, 0.045) 52%, transparent 76%)',
        }}
      />

      <div className="flex-1" aria-hidden="true" />

      <main className="relative z-10 mx-auto w-full max-w-[340px]">
        <div className="inline-flex items-center gap-2">
          <Image
            src="/logo.webp"
            alt="Koko"
            width={32}
            height={32}
            priority
            className="-ml-[3px] h-8 w-8 shrink-0 object-contain"
          />
          <span className="text-[17px] font-bold leading-none tracking-[-0.02em] text-stone-800 dark:text-stone-50">
            Koko
          </span>
        </div>

        <h1 className="mt-5 text-[26px] font-bold leading-[1.32] tracking-[-0.03em] text-stone-900 dark:text-stone-50">
          우리 가족의 하루를
          <br />
          한곳에 담아두세요
        </h1>

        <p className="mt-3 text-[14px] leading-[1.65] text-stone-600 dark:text-stone-300">
          일정과 리마인더를 가족과 실시간으로 나누는 공간이에요. Google 계정으로 바로 시작할 수 있어요.
        </p>

        {error === 'unauthorized' && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-red-200/80 bg-red-50/90 px-4 py-3 text-center text-[13px] leading-relaxed text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            이 서비스는 초대된 가족만 이용할 수 있어요
          </div>
        )}

        {error === 'auth_callback_failed' && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-red-200/80 bg-red-50/90 px-4 py-3 text-center text-[13px] leading-relaxed text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            로그인 처리 중 문제가 발생했어요. 다시 시도해주세요.
          </div>
        )}

        <div className={hasError ? 'mt-4' : 'mt-8'}>
          <button
            type="button"
            onClick={handleGoogleLogin}
            className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-[15px] border border-stone-200 bg-white px-5 text-[15px] font-semibold tracking-[-0.01em] text-stone-900 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_6px_18px_rgba(28,25,23,0.04)] transition-all hover:border-stone-300 hover:bg-stone-50 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400/60 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-50 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_8px_22px_rgba(0,0,0,0.38)] dark:hover:border-stone-600 dark:hover:bg-stone-700/80"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            Google로 로그인
          </button>

          <p className="mt-3.5 flex items-center justify-center gap-1.5 text-center text-[12.5px] font-medium leading-relaxed text-stone-600 dark:text-stone-300">
            <Lock size={13} className="shrink-0 opacity-75" aria-hidden="true" />
            <span>초대받은 가족만 사용할 수 있는 비공개 공간이에요.</span>
          </p>
        </div>
      </main>

      <div className="flex-[1.3]" aria-hidden="true" />

      <footer className="relative z-10 mx-auto w-full max-w-[340px] pt-4 text-center">
        <nav aria-label="서비스 및 법적 안내" className="flex flex-wrap items-center justify-center gap-2 text-[11.5px] text-stone-500 dark:text-stone-400">
          <Link
            href="/about"
            prefetch={false}
            className="font-semibold text-orange-600 underline decoration-orange-500/50 underline-offset-4 transition-colors hover:text-orange-700 dark:text-orange-400 dark:hover:text-orange-300"
          >
            Koko 소개 보기
          </Link>
          <span aria-hidden="true" className="text-stone-400 dark:text-stone-500">·</span>
          <Link
            href="/privacy"
            className="underline decoration-stone-400/50 underline-offset-4 transition-colors hover:text-stone-700 dark:hover:text-stone-100"
          >
            개인정보처리방침
          </Link>
          <span aria-hidden="true" className="text-stone-400 dark:text-stone-500">·</span>
          <Link
            href="/terms"
            className="underline decoration-stone-400/50 underline-offset-4 transition-colors hover:text-stone-700 dark:hover:text-stone-100"
          >
            이용약관
          </Link>
        </nav>
      </footer>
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
