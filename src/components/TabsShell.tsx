'use client'

import dynamic from 'next/dynamic'
import type { User } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { CalendarTab, type CalendarSearchJumpRequest } from '@/components/tabs/CalendarTab'
import { BottomNav } from '@/components/BottomNav'
import { GlobalSearchSheet } from '@/components/GlobalSearchSheet'
import { PhotoScope } from '@/components/photos/PhotoScope'
import type { EventSearchResult } from '@/lib/search'
import { REMINDER_TIME_ZONE } from '@/lib/reminders'
import { useAuth } from '@/hooks/useAuth'
import { useFamily } from '@/hooks/useFamily'
import { FamilyMembersProvider } from '@/hooks/useFamilyMembers'
import { useCalendars } from '@/hooks/useCalendars'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useVerticalScrollability } from '@/hooks/useVerticalScrollability'
import { OfflineModeProvider, useOfflineMode } from '@/hooks/useOfflineMode'
import { OfflineBanner } from '@/components/OfflineBanner'
import {
  clearOfflineCache,
  isAccessRevokedError,
  pruneOfflineCache,
  readOfflineBootstrap,
  registerOfflineServiceWorker,
  saveOfflineBootstrapAndPrune,
  type OfflineBootstrapSnapshot,
} from '@/lib/offline-cache'
import { type Tab, TABS } from '@/types/tabs'
import { AppSplash } from '@/components/AppSplash'
import { scheduleIdleWork } from '@/lib/idle-work'
import { loadReminderTab, loadSettingsTab } from '@/components/tab-loaders'
import { syncPushSubscriptionIfGranted } from '@/lib/push'

const IDLE_PRELOAD_TABS: Tab[] = ['reminders', 'settings']

const ReminderTab = dynamic(
  loadReminderTab,
  { loading: () => <TabChunkFallback /> }
)

const SettingsTab = dynamic(
  loadSettingsTab,
  { loading: () => <TabChunkFallback /> }
)

function TabChunkFallback() {
  return (
    <div className="flex h-full min-h-0 items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
    </div>
  )
}

export function TabsShell() {
  const router = useRouter()
  const { user, loading: authLoading, authGeneration, isAuthGenerationCurrent } = useAuth()

  useEffect(() => {
    if (!authLoading && !user) router.replace('/login')
  }, [user, authLoading, router])

  if (authLoading) return <AppSplash animateLogo />
  if (!user) return null
  // Do not let a new account render the previous account's async family or calendar state.
  return (
    <OfflineModeProvider>
      <ScopedTabsShell key={user.id} user={user} authGeneration={authGeneration} isAuthGenerationCurrent={isAuthGenerationCurrent} />
    </OfflineModeProvider>
  )
}

function ScopedTabsShell({ user, authGeneration: sessionGeneration, isAuthGenerationCurrent }: {
  user: User
  authGeneration: number
  isAuthGenerationCurrent: (generation: number) => boolean
}) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { isOffline, isNavigatorOffline, markSynced, enterOfflineFallback } = useOfflineMode()
  const [offlineBootstrapState, setOfflineBootstrapState] = useState<{
    forError: unknown
    snapshot: OfflineBootstrapSnapshot | null
  } | null>(null)
  const lastPersistedBootstrapRef = useRef<string | null>(null)
  const { familyId, setFamilyId, authGeneration, appRole, familyInviteMode, loading: familyLoading, error: familyError, reload: reloadFamily } = useFamily(user, {
    generation: sessionGeneration,
    isCurrent: isAuthGenerationCurrent,
  })
  const [joinedFamily, setJoinedFamily] = useState<{ userId: string; familyId: string; authGeneration: number } | null>(null)
  const {
    calendars,
    loading: calendarsLoading,
    initialLoading: calendarsInitializing,
    error: calendarsError,
    reload: reloadCalendars,
  } = useCalendars(familyId)
  const { preferences, updatePreferences } = useUserPreferences(user)
  const offlineBootstrap =
    familyError && !isAccessRevokedError(familyError) && offlineBootstrapState?.forError === familyError
      ? offlineBootstrapState.snapshot
      : null
  const awaitingOfflineBootstrap =
    Boolean(familyError) &&
    !isAccessRevokedError(familyError) &&
    isNavigatorOffline &&
    typeof indexedDB !== 'undefined' &&
    offlineBootstrapState?.forError !== familyError
  const usingOfflineBootstrap = Boolean(offlineBootstrap)
  const effectiveFamilyId = usingOfflineBootstrap ? offlineBootstrap!.familyId : familyId
  const effectiveAppRole = usingOfflineBootstrap ? offlineBootstrap!.appRole : appRole
  const effectiveCalendars = usingOfflineBootstrap ? offlineBootstrap!.calendars : calendars
  const shouldLoadCalendars = Boolean(familyId) && !familyError
  const joinedFromShell = joinedFamily?.userId === user?.id && joinedFamily?.familyId === familyId
    && joinedFamily?.authGeneration === authGeneration
  const isInitializing =
    !usingOfflineBootstrap &&
    (familyLoading || awaitingOfflineBootstrap || (shouldLoadCalendars && calendarsInitializing && !joinedFromShell))
  const startupError = !isInitializing && !usingOfflineBootstrap ? familyError : null

  // 인증됨 + 앱 접근권 있음 + 아직 가족 없음 → 온보딩 필요
  // familyError가 있으면 DB 장애로 판단, 온보딩으로 잘못 보내지 않는다
  const needsFamilyOnboarding =
    !usingOfflineBootstrap && !familyLoading && !familyError && familyId === null

  const tabParam = searchParams.get('tab')
  const activeTab: Tab = tabParam && TABS.includes(tabParam as Tab) ? (tabParam as Tab) : 'calendar'
  const [mountedTabs, setMountedTabs] = useState<Set<Tab>>(() => new Set(['calendar', activeTab]))
  const [showSearch, setShowSearch] = useState(false)
  const [searchJumpRequest, setSearchJumpRequest] = useState<CalendarSearchJumpRequest | null>(null)
  const remindersScrollRef = useRef<HTMLDivElement>(null)
  const settingsScrollRef = useRef<HTMLDivElement>(null)
  const shellReady = !isInitializing && !startupError && !needsFamilyOnboarding

  useVerticalScrollability(remindersScrollRef, shellReady && activeTab === 'reminders' && mountedTabs.has('reminders'))
  useVerticalScrollability(settingsScrollRef, shellReady && activeTab === 'settings' && mountedTabs.has('settings'))

  useEffect(() => {
    void registerOfflineServiceWorker()
  }, [])

  // Persist bootstrap snapshot when online, and prune previous account/family offline data.
  useEffect(() => {
    if (familyLoading || familyError) return
    if (!familyId) {
      lastPersistedBootstrapRef.current = null
      void pruneOfflineCache(user.id, null)
      return
    }
    if (calendarsInitializing || calendarsError) return
    const now = Date.now()
    const signature = `${user.id}|${familyId}|${appRole}|${calendars.map((c) => `${c.id}:${c.updated_at}`).join(',')}`
    if (lastPersistedBootstrapRef.current === signature) {
      if (isOffline) markSynced(now)
      return
    }
    lastPersistedBootstrapRef.current = signature
    markSynced(now)
    void saveOfflineBootstrapAndPrune(user.id, { familyId, appRole, calendars }, now)
  }, [appRole, calendars, calendarsError, calendarsInitializing, familyError, familyId, familyLoading, isOffline, markSynced, user.id])

  // On bootstrap failure: wipe offline cache immediately on 401/403 or missing session; otherwise try cached snapshot.
  useEffect(() => {
    if (!familyError) return
    if (isAccessRevokedError(familyError)) {
      void clearOfflineCache().catch(() => {})
      return
    }
    let cancelled = false
    void readOfflineBootstrap(user.id)
      .then((snapshot) => {
        if (cancelled) return
        setOfflineBootstrapState({ forError: familyError, snapshot })
        if (snapshot) enterOfflineFallback(snapshot.savedAt)
      })
    return () => {
      cancelled = true
    }
  }, [enterOfflineFallback, familyError, user.id])

  // Re-verify server authorization and refresh live data as soon as connectivity returns.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const revalidate = () => {
      if (navigator.onLine === false) return
      void Promise.allSettled([reloadFamily(), reloadCalendars()])
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && isOffline) {
        revalidate()
      }
    }
    window.addEventListener('online', revalidate)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener('online', revalidate)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [isOffline, reloadCalendars, reloadFamily])

  useEffect(() => {
    if (needsFamilyOnboarding) router.replace('/onboarding')
  }, [needsFamilyOnboarding, router])

  useEffect(() => {
    if (!preferences?.app_theme) return
    const current = document.documentElement.getAttribute('data-theme')
    if (current !== preferences.app_theme) {
      document.documentElement.setAttribute('data-theme', preferences.app_theme)
    }
  }, [preferences?.app_theme])

  useEffect(() => {
    let cancelled = false

    // Mount URL-selected tabs on the next tick to avoid cascading effect updates.
    queueMicrotask(() => {
      if (cancelled) return
      setMountedTabs((prev) => {
        if (prev.has(activeTab)) return prev
        const next = new Set(prev)
        next.add(activeTab)
        return next
      })
    })

    return () => {
      cancelled = true
    }
  }, [activeTab])

  useEffect(() => {
    if (isInitializing || startupError || !user || needsFamilyOnboarding) return

    // Warm the first likely tab transition without mounting it or starting its data effects.
    void loadReminderTab().catch((error) => {
      console.warn('[TabsShell] reminder tab chunk preload failed:', error)
    })

    // Existing notification permission needs no prompt; refresh and rebind after first paint.
    const cancelPushSync = scheduleIdleWork(() => {
      void syncPushSubscriptionIfGranted().catch((error) => {
        console.warn('[TabsShell] push subscription sync failed:', error)
      })
    }, 'normal')

    // Let the calendar paint first, then hidden-mount one secondary tab per idle slot.
    const cancelPreloads = IDLE_PRELOAD_TABS.map((tab) => scheduleIdleWork(() => {
      setMountedTabs((prev) => {
        if (prev.has(tab)) return prev
        const next = new Set(prev)
        next.add(tab)
        return next
      })
    }, 'low'))

    return () => {
      cancelPushSync()
      cancelPreloads.forEach((cancel) => cancel())
    }
  }, [isInitializing, needsFamilyOnboarding, startupError, user])

  const handleStartupRetry = async () => {
    await Promise.allSettled([reloadFamily(), reloadCalendars()])
  }

  if (isInitializing || startupError) {
    return (
      <>
        <AppSplash animateLogo />
        {startupError && (
          <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/40 px-6">
            <div
              role="alertdialog"
              aria-labelledby="startup-error-title"
              aria-describedby="startup-error-description"
              className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl dark:bg-stone-900"
            >
              <h2 id="startup-error-title" className="text-lg font-bold text-stone-900 dark:text-stone-100">
                앱을 시작하지 못했어요
              </h2>
              <p
                id="startup-error-description"
                className="mt-2 text-sm leading-6 text-stone-600 dark:text-stone-300"
              >
                연결을 확인하고 다시 시도해 주세요. 계속 문제가 생기면 앱을 새로고침해 주세요.
              </p>
              <div className="mt-5 flex gap-2">
                <button
                  onClick={() => void handleStartupRetry()}
                  className="flex-1 rounded-xl bg-accent-700 px-2 py-3 text-sm font-semibold text-white transition-colors dark:bg-accent-300 dark:text-stone-950"
                >
                  다시 시도
                </button>
                <button
                  onClick={() => window.location.reload()}
                  className="flex-1 rounded-xl border border-stone-200 px-2 py-3 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  앱 새로고침
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    )
  }
  if (needsFamilyOnboarding) return null

  const handleTabChange = (tab: Tab) => {
    const href = tab === 'calendar' ? '/calendar' : `/calendar?tab=${tab}`
    window.history.replaceState(null, '', href)
  }

  const handleSelectSearchEvent = (event: EventSearchResult) => {
    const parsed = new Date(event.start_at)
    if (!Number.isNaN(parsed.getTime())) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: REMINDER_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
      }).formatToParts(parsed)
      const y = Number(parts.find((p) => p.type === 'year')?.value)
      const m = Number(parts.find((p) => p.type === 'month')?.value)
      if (familyId && Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12) {
        setSearchJumpRequest((prev) => ({
          key: (prev?.key ?? 0) + 1,
          familyId,
          year: y,
          month: m - 1,
          eventId: event.id,
        }))
      }
    }
    setShowSearch(false)
    if (activeTab !== 'calendar') {
      handleTabChange('calendar')
    }
  }

  const handleSelectSearchReminder = (listId: string) => {
    setShowSearch(false)
    const params = new URLSearchParams()
    params.set('tab', 'reminders')
    params.set('list', listId)
    router.push(`/calendar?${params.toString()}`, { scroll: false })
  }

  return (
    <div
      data-testid="tabs-shell"
      className={`flex flex-col overflow-hidden${activeTab === 'settings' ? ' bg-[#f5f5f3] dark:bg-[var(--background)]' : ''}`}
      style={{
        height: 'var(--app-viewport-height)',
        boxSizing: 'border-box',
        paddingTop: 'env(safe-area-inset-top, 0px)',
      }}
    >
      <OfflineBanner />
      <div className="flex-1 min-h-0 relative">
        <PhotoScope user={user.id} family={effectiveFamilyId} tab={activeTab}>
          <FamilyMembersProvider>
            <div className={`absolute inset-0 flex flex-col min-h-0 overflow-hidden${activeTab !== 'calendar' ? ' hidden' : ''}`}>
            <CalendarTab
              key={JSON.stringify([user.id, effectiveFamilyId])}
              preferences={preferences}
              updatePreferences={updatePreferences}
              user={user}
              familyId={effectiveFamilyId}
              isInitializing={isInitializing}
              calendars={effectiveCalendars}
              calendarsLoading={usingOfflineBootstrap ? false : calendarsLoading}
              calendarsError={usingOfflineBootstrap ? null : calendarsError}
              reloadCalendars={reloadCalendars}
              onOpenSearch={() => setShowSearch(true)}
              searchJumpRequest={searchJumpRequest}
            />
          </div>
          {mountedTabs.has('reminders') && (
            <div ref={remindersScrollRef} data-testid="reminders-scroll-region" className={`absolute inset-x-0 top-[var(--ios-header-gap)] bottom-0 overflow-y-auto overscroll-y-none${activeTab !== 'reminders' ? ' hidden' : ''}`}>
              <ReminderTab
                key={effectiveFamilyId ?? 'no-family'}
                isActive={activeTab === 'reminders'}
                user={user}
                familyId={effectiveFamilyId}
                isInitializing={isInitializing}
                onOpenSearch={() => setShowSearch(true)}
              />
            </div>
          )}
          {mountedTabs.has('settings') && (
            <div ref={settingsScrollRef} data-testid="settings-scroll-region" className={`absolute inset-x-0 top-[var(--ios-header-gap)] bottom-0 overflow-y-auto overscroll-y-none${activeTab !== 'settings' ? ' hidden' : ''}`}>
              <SettingsTab
                key={effectiveFamilyId}
                onFamilyJoined={(nextFamilyId) => {
                  if (!setFamilyId(nextFamilyId)) return
                  if (nextFamilyId !== effectiveFamilyId) {
                    setJoinedFamily({ userId: user.id, familyId: nextFamilyId, authGeneration })
                  }
                  handleTabChange('reminders')
                }}
                preferences={preferences}
                updatePreferences={updatePreferences}
                user={user}
                familyId={effectiveFamilyId}
                appRole={effectiveAppRole}
                familyInviteMode={usingOfflineBootstrap ? 'hidden' : familyInviteMode}
                isInitializing={isInitializing}
              />
            </div>
          )}
          </FamilyMembersProvider>
        </PhotoScope>
      </div>
      {showSearch && familyId && (
        <GlobalSearchSheet
          familyId={familyId}
          calendars={calendars}
          onClose={() => setShowSearch(false)}
          onSelectEvent={handleSelectSearchEvent}
          onSelectReminder={handleSelectSearchReminder}
        />
      )}
      <BottomNav activeTab={activeTab} onTabChange={handleTabChange} />
    </div>
  )
}
