'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import { ChevronLeft } from 'lucide-react'
import { ConfirmationDialog } from '@/components/ConfirmationDialog'
import { setDeviceLogoutPending } from '@/lib/device-logout-state'
import {
  getFamilyInfo,
  getFamilyMembers,
  getMyFamilyMember,
} from '@/lib/family'
import { useFamilyMembers } from '@/hooks/useFamilyMembers'
import { APP_THEMES, DEFAULT_THEME } from '@/lib/preferences'
import type { UserPreferences } from '@/lib/preferences'
import type { AuthState } from '@/types/tabs'
import type { FamilyInviteMode } from '@/lib/family-invite-code'
import styles from './SettingsTab.module.css'
import {
  DISPLAY_THEMES,
  SUPPORTED_HOLIDAY_COUNTRIES,
  type SettingsView,
} from '@/components/settings/SettingsPrimitives'
import { SettingsMainView } from '@/components/settings/SettingsMainView'
import { SettingsAccountView } from '@/components/settings/SettingsAccountView'
import { SettingsFamilyView } from '@/components/settings/SettingsFamilyView'
import { SettingsJoinView } from '@/components/settings/SettingsJoinView'
import { SettingsHolidaysView } from '@/components/settings/SettingsHolidaysView'
import { SettingsNotificationView } from '@/components/settings/SettingsNotificationView'
import { SettingsAppearanceView } from '@/components/settings/SettingsAppearanceView'
import { ReleaseNotesSheet } from '@/components/settings/ReleaseNotesSheet'

interface Props extends AuthState {
  onFamilyJoined: (familyId: string) => void
  preferences: UserPreferences | null
  updatePreferences: (updates: Partial<Omit<UserPreferences, 'user_id' | 'created_at' | 'updated_at'>>) => Promise<void>
  appRole: 'admin' | 'member'
  familyInviteMode?: FamilyInviteMode
}

export function SettingsTab({ onFamilyJoined, preferences, updatePreferences, user, familyId, appRole, isInitializing, familyInviteMode = 'hidden' }: Props) {
  const { theme = 'system', setTheme } = useTheme()

  const [view, setView] = useState<SettingsView>('main')
  const panelRef = useRef<HTMLDivElement>(null)
  const from = useRef<SettingsView | null>(null)
  const scrollByView = useRef<Partial<Record<SettingsView, number>>>({})
  const [savingPreferences, setSavingPreferences] = useState(false)
  const [preferencesError, setPreferencesError] = useState(false)

  // The tab stays mounted. Restore the list offset and initiating row on Back.
  const navigate = (next: SettingsView) => {
    from.current = view
    const scrollRegion = panelRef.current?.closest('[data-testid="settings-scroll-region"]')
    scrollByView.current[view] = scrollRegion?.scrollTop ?? 0
    if (next !== 'main' && !(next === 'family' && view === 'join')) scrollByView.current[next] = 0
    setView(next)
  }

  useLayoutEffect(() => {
    if (!from.current) return
    const panel = panelRef.current
    const scrollRegion = panel?.closest('[data-testid="settings-scroll-region"]')
    if (scrollRegion) scrollRegion.scrollTop = scrollByView.current[view] ?? 0
    const focusKey = panel?.querySelector<HTMLElement>(`[data-settings-target="${from.current}"]`)
      ?? panel?.querySelector<HTMLElement>('[data-settings-back]')
    focusKey?.focus({ preventScroll: true })
    from.current = null
  }, [view])

  const savePreferences = async (updates: Parameters<Props['updatePreferences']>[0]) => {
    setSavingPreferences(true)
    setPreferencesError(false)
    try {
      await updatePreferences(updates)
    } catch {
      setPreferencesError(true)
    } finally {
      setSavingPreferences(false)
    }
  }

  const [inviteCode, setInviteCode] = useState<string | null>(null)
  const [familyName, setFamilyName] = useState<string | null>(null)
  const [myDisplayName, setMyDisplayName] = useState<string | null>(null)
  const logFamilyMembersError = useRef((error: unknown) => {
    console.error('[SettingsTab] getFamilyMembers failed:', error)
  }).current
  const {
    state: familyMembersState,
    loadFamilyMembers,
    updateMemberDisplayName,
  } = useFamilyMembers(familyId, {
    fetcher: getFamilyMembers,
    autoLoad: true,
    onError: logFamilyMembersError,
  })

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false)
  const [showReleaseNotes, setShowReleaseNotes] = useState(false)
  const closeLogout = () => setShowLogoutConfirm(false)
  const logoutButtonRef = useRef<HTMLButtonElement>(null)

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => (typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported')
  )

  useEffect(() => {
    const updatePermission = () => setNotifPermission('Notification' in window ? Notification.permission : 'unsupported')
    window.addEventListener('focus', updatePermission)
    return () => window.removeEventListener('focus', updatePermission)
  }, [])

  useEffect(() => {
    if (!familyId) return
    getFamilyInfo(familyId)
      .then((info) => {
        setInviteCode(info?.invite_code ?? null)
        setFamilyName(info?.name ?? null)
      })
      .catch((e) => console.error('[SettingsTab] getFamilyInfo failed:', e))
  }, [familyId])

  useEffect(() => {
    if (!user) return
    getMyFamilyMember(user.id)
      .then((m) => setMyDisplayName(m?.display_name ?? null))
      .catch((e) => console.error('[SettingsTab] getMyFamilyMember failed:', e))
  }, [user])

  const handleDisplayNameSaved = (trimmedName: string) => {
    setMyDisplayName(trimmedName)
    if (!user) return
    updateMemberDisplayName(user.id, trimmedName)
  }

  const handleLogout = () => {
    setShowLogoutConfirm(false)
    setDeviceLogoutPending(true)
  }

  if (isInitializing) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
      </div>
    )
  }

  const profileName = myDisplayName?.trim() || user?.email?.split('@')[0] || 'Koko 사용자'
  const holidays = preferences?.holiday_countries ?? []
  const holidaySummary = SUPPORTED_HOLIDAY_COUNTRIES.filter(({ code }) => holidays.includes(code)).map(({ label }) => label).join(' · ')
  const showLunar = preferences?.show_lunar ?? false
  const notifyEventChanges = preferences?.notify_event_changes ?? true
  const notifyDailyDigest = preferences?.notify_daily_digest ?? true
  const accentTheme = APP_THEMES.find(({ key }) => key === (preferences?.app_theme ?? DEFAULT_THEME)) ?? APP_THEMES[0]
  const mode = DISPLAY_THEMES.find(({ key }) => key === theme) ?? DISPLAY_THEMES[0]
  const permissionLabel = {
    granted: '허용됨', default: '설정 안 됨', denied: '차단됨', unsupported: '지원 안 됨',
  }[notifPermission]
  const members = familyMembersState.familyId === familyId ? familyMembersState : null
  const membersCount = members?.status === 'ready' ? `${members.members.length}명` : ''
  const title = { main: '설정', account: '계정', family: '가족', join: '다른 가족에 합류', holidays: '공휴일', notification: '알림', appearance: '화면 및 테마' }[view]

  return (
    <div
      ref={panelRef}
      data-testid={view === 'main' ? 'settings-main-container' : 'settings-subview-container'}
      className={`${styles.settings} min-h-full px-4 max-[345px]:px-3 pt-2 pb-11`}
    >
      <div className="mx-auto max-w-lg">
        {view === 'main' ? (
          <h1 className={`${styles.title} koko-home-header-clearance`}>설정</h1>
        ) : (
          <header className="relative mb-6 grid min-h-11 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center">
            <button
              type="button"
              data-settings-back
              aria-label={view === 'join' ? '가족으로 돌아가기' : '설정으로 돌아가기'}
              onClick={() => navigate(view === 'join' ? 'family' : 'main')}
              className={`${styles.accent} -ml-2 flex min-h-11 min-w-11 w-max max-w-full items-center gap-0.5 rounded-xl pr-1`}
            >
              <ChevronLeft size={24} aria-hidden="true" />{view === 'join' ? '가족' : '설정'}
            </button>
            <h1 className="text-center text-lg font-bold">{title}</h1>
          </header>
        )}

        <div key={view} className={view === 'main' ? undefined : styles.enter}>
          {view === 'main' && (
            <SettingsMainView
              user={user}
              profileName={profileName}
              familyName={familyName}
              membersCount={membersCount}
              holidaySummary={holidaySummary}
              showLunar={showLunar}
              savingPreferences={savingPreferences}
              preferencesError={preferencesError}
              permissionLabel={permissionLabel}
              modeLabel={mode.label}
              accentTheme={accentTheme}
              onNavigate={navigate}
              onToggleLunar={() => void savePreferences({ show_lunar: !showLunar })}
              onOpenReleaseNotes={() => setShowReleaseNotes(true)}
            />
          )}

          {view === 'account' && (
            <SettingsAccountView
              user={user}
              profileName={profileName}
              myDisplayName={myDisplayName}
              logoutButtonRef={logoutButtonRef}
              onDisplayNameSaved={handleDisplayNameSaved}
              onRequestLogout={() => setShowLogoutConfirm(true)}
            />
          )}

          {view === 'family' && (
            <SettingsFamilyView
              user={user}
              familyId={familyId}
              familyName={familyName}
              inviteCode={inviteCode}
              members={members}
              membersCount={membersCount}
              appRole={appRole}
              familyInviteMode={familyInviteMode}
              onFamilyNameSaved={setFamilyName}
              onReloadMembers={() => void loadFamilyMembers({ force: true }).catch(() => {})}
              onNavigateJoin={() => navigate('join')}
            />
          )}

          {view === 'join' && (
            <SettingsJoinView
              user={user}
              onFamilyJoined={onFamilyJoined}
            />
          )}

          {view === 'holidays' && (
            <SettingsHolidaysView
              holidays={holidays}
              savingPreferences={savingPreferences}
              preferencesError={preferencesError}
              onSaveHolidayCountries={(countries) => void savePreferences({ holiday_countries: countries })}
            />
          )}

          {view === 'notification' && (
            <SettingsNotificationView
              user={user}
              notifPermission={notifPermission}
              permissionLabel={permissionLabel}
              onPermissionChange={setNotifPermission}
              notifyEventChanges={notifyEventChanges}
              notifyDailyDigest={notifyDailyDigest}
              savingPreferences={savingPreferences}
              preferencesError={preferencesError}
              onSaveNotificationPreferences={(updates) => void savePreferences(updates)}
            />
          )}

          {view === 'appearance' && (
            <SettingsAppearanceView
              modeKey={mode.key}
              accentThemeKey={accentTheme.key}
              savingPreferences={savingPreferences}
              preferencesError={preferencesError}
              onSelectDisplayTheme={setTheme}
              onSelectAccentTheme={(key) => void savePreferences({ app_theme: key })}
            />
          )}
        </div>
      </div>
      {view === 'main' && showReleaseNotes && (
        <ReleaseNotesSheet onClose={() => setShowReleaseNotes(false)} />
      )}
      {view === 'account' && showLogoutConfirm && (
        <ConfirmationDialog
          title="로그아웃"
          description="이 기기에서 로그아웃할까요? 다른 기기의 로그인과 알림은 그대로 유지돼요."
          confirmLabel="로그아웃"
          layout="tab"
          onCancel={closeLogout}
          onConfirm={handleLogout}
          trigger={() => logoutButtonRef.current}
          restoreAfterConfirm={false}
        />
      )}
    </div>
  )
}
