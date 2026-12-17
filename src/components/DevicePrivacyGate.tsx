'use client'

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { isDeviceLogoutPending, setDeviceLogoutPending, subscribeDeviceLogout } from '@/lib/device-logout-state'

const serverSnapshot = () => false

export function DevicePrivacyGate({ children }: { children: ReactNode }) {
  const pending = useSyncExternalStore(subscribeDeviceLogout, isDeviceLogoutPending, serverSnapshot)
  const [failed, setFailed] = useState(false)
  const [complete, setComplete] = useState(false)

  const retry = useCallback(async () => {
    setFailed(false)
    try {
      const { finishDeviceLogout } = await import('@/lib/device-logout')
      await finishDeviceLogout()
      setComplete(true)
      // A full navigation also discards all transient, account-scoped state.
      window.location.replace('/login')
      setDeviceLogoutPending(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    if (!pending) return
    const handle = setTimeout(() => { void retry() }, 0)
    return () => clearTimeout(handle)
  }, [pending, retry])

  if (!pending && !complete) return children

  return (
    <main className="min-h-dvh grid place-items-center bg-stone-50 p-5 dark:bg-stone-950">
      <section className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 text-stone-900 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-50" aria-labelledby="logout-progress-title">
        <p id="logout-progress-title" className="text-lg font-semibold">로그아웃</p>
        {failed ? (
          <>
            <div className="mt-5" role="alert">
              <p className="flex items-center gap-2 text-base font-semibold"><CircleAlert size={18} className="shrink-0 text-red-600 dark:text-red-300" aria-hidden="true" />로그아웃을 완료하지 못했어요</p>
              <p className="mt-3 text-sm text-stone-600 dark:text-stone-400">연결을 확인하고 다시 시도해 주세요. 완료될 때까지 이 기기의 앱 내용을 가려 둘게요.</p>
            </div>
            <button type="button" className="mt-5 min-h-11 w-full rounded-xl bg-accent-700 px-4 font-semibold text-white dark:bg-accent-300 dark:text-stone-950" onClick={() => void retry()}>다시 시도</button>
          </>
        ) : <p className="mt-3 text-sm text-stone-600 dark:text-stone-400" role="status">이 기기에서 로그아웃하는 중이에요.</p>}
      </section>
    </main>
  )
}
