'use client'

import { Photo, PhotoEditor } from '@/components/photos/Photo'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTheme } from 'next-themes'
import {
  LogOut, Share2, Check, UsersRound, Pencil, X,
  Bell, BellOff, ChevronLeft, ChevronRight, UserPlus,
  CalendarDays, Palette, RefreshCw, Monitor, Sun, Moon, MoonStar,
  type LucideIcon,
} from 'lucide-react'
import { ConfirmationDialog } from '@/components/ConfirmationDialog'
import { setDeviceLogoutPending } from '@/lib/device-logout-state'
import {
  getFamilyInfo,
  getFamilyMembers,
  getMyFamilyMember,
  updateMyDisplayName,
  updateFamilyName,
  type FamilyMember,
} from '@/lib/family'
import {
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
  type PushConnectionStatus,
} from '@/lib/push'
import { ApiClientError, postJsonWithAuth } from '@/lib/api-client'
import { APP_THEMES, DEFAULT_THEME } from '@/lib/preferences'
import type { UserPreferences } from '@/lib/preferences'
import type { AuthState } from '@/types/tabs'
import packageInfo from '../../../package.json'
import styles from './SettingsTab.module.css'
import { FamilyInvitePanel } from './FamilyInvitePanel'
import { FAMILY_INVITE_CODE_MAX_LENGTH, isNewFamilyInviteCode, type FamilyInviteMode } from '@/lib/family-invite-code'

type SettingsView = 'main' | 'account' | 'family' | 'join' | 'holidays' | 'notification' | 'appearance'
type FamilyMembersStatus = 'idle' | 'loading' | 'ready' | 'error'
type NotificationConnectionState = PushConnectionStatus | 'checking' | 'error'

interface FamilyMembersState {
  familyId: string | null
  members: FamilyMember[]
  status: FamilyMembersStatus
}

const SUPPORTED_HOLIDAY_COUNTRIES = [
  { code: 'KR', label: '한국' },
  { code: 'JP', label: '일본' },
  { code: 'US', label: '미국' },
]

const DISPLAY_THEMES = [
  { key: 'system', label: '시스템', icon: Monitor },
  { key: 'light', label: '밝게', icon: Sun },
  { key: 'dark', label: '어둡게', icon: Moon },
] as const

interface Props extends AuthState {
  onFamilyJoined: (familyId: string) => void
  preferences: UserPreferences | null
  updatePreferences: (updates: Partial<Omit<UserPreferences, 'user_id' | 'created_at' | 'updated_at'>>) => Promise<void>
  appRole: 'admin' | 'member'
  familyInviteMode?: FamilyInviteMode
}

const EDIT_INPUT = 'min-h-11 min-w-0 rounded-xl border border-stone-200 bg-stone-50 px-3 text-base dark:border-stone-700 dark:bg-stone-800 focus-visible:outline-2 focus-visible:outline-accent-600'
const EDIT_SAVE = 'min-h-11 shrink-0 rounded-xl bg-accent-700 px-3 text-sm font-semibold text-white dark:bg-accent-300 dark:text-stone-950'

function Tile({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return <span className={styles.tile} style={{ background: color }}><Icon size={19} aria-hidden="true" /></span>
}

function Avatar({ name, id, small = false }: { name: string; id?: string; small?: boolean }) {
  const initial = Array.from(name)[0]?.toUpperCase() ?? '?'
  return (
    <span className={`${styles.avatar} overflow-hidden ${small ? styles.avatarSmall : ''}`} aria-hidden="true">
      {id ? <Photo tab="settings" kind="profile" id={id} account={!small}>{initial}</Photo> : initial}
    </span>
  )
}

function GroupTitle({ children, id }: { children: ReactNode; id?: string }) {
  return <h2 id={id} className={styles.groupTitle}>{children}</h2>
}

function LinkRow({ label, icon, value, onClick, target, dot }: {
  label: string
  icon: ReactNode
  value?: string
  onClick: () => void
  target: SettingsView
  dot?: string
}) {
  return (
    <button type="button" className={styles.row} data-settings-target={target} onClick={onClick}>
      {icon}
      <span className={styles.label}>{label}</span>
      {value && (
        <span className={`${styles.summary} ${styles.value}`}>
          {dot && <span className="size-3 shrink-0 rounded-full" style={{ background: dot }} aria-hidden="true" />}
          <span className="truncate" title={value}>{value}</span>
        </span>
      )}
      <ChevronRight size={17} strokeWidth={2.35} className={styles.chevron} aria-hidden="true" />
    </button>
  )
}

export function SettingsTab({ onFamilyJoined, preferences, updatePreferences, user, familyId, appRole, isInitializing, familyInviteMode = 'hidden' }: Props) {
  const { theme = 'system', setTheme } = useTheme()

  const [view, setView] = useState<SettingsView>('main')
  const panelRef = useRef<HTMLDivElement>(null)
  const from = useRef<SettingsView | null>(null)
  const scrollByView = useRef<Partial<Record<SettingsView, number>>>({})
  const [savingPreferences, setSavingPreferences] = useState(false)
  const [preferencesError, setPreferencesError] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [familyNameError, setFamilyNameError] = useState(false)
  const [inviteError, setInviteError] = useState<'family' | 'admin' | null>(null)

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
  const [copied, setCopied] = useState(false)
  const [familyMembersReloadKey, setFamilyMembersReloadKey] = useState(0)
  const [familyMembersState, setFamilyMembersState] = useState<FamilyMembersState>({
    familyId: null,
    members: [],
    status: 'idle',
  })

  // 가족 이름 편집
  const [editingFamilyName, setEditingFamilyName] = useState(false)
  const [familyNameInput, setFamilyNameInput] = useState('')
  const [savingFamilyName, setSavingFamilyName] = useState(false)

  // 합류 폼
  const [joinCode, setJoinCode] = useState('')
  const [joinDisplayName, setJoinDisplayName] = useState('')
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  // 내 이름 편집
  const [myDisplayName, setMyDisplayName] = useState<string | null>(null)
  const [editingName, setEditingName] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [savingName, setSavingName] = useState(false)

  // 앱 초대 (admin only)
  const [appInviteCode, setAppInviteCode] = useState<string | null>(null)
  const [appInviteExpiry, setAppInviteExpiry] = useState<string | null>(null)
  const [appInviteCopied, setAppInviteCopied] = useState(false)
  const [creatingAppInvite, setCreatingAppInvite] = useState(false)

  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false)

  const closeLogout = () => setShowLogoutConfirm(false)
  const logoutButtonRef = useRef<HTMLButtonElement>(null)

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => (typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported')
  )
  const [enablingNotif, setEnablingNotif] = useState(false)
  const [repairingNotif, setRepairingNotif] = useState(false)
  const [notifConnection, setNotifConnection] = useState<NotificationConnectionState>(
    notifPermission === 'unsupported' ? 'unsupported' : 'checking'
  )

  useEffect(() => {
    const updatePermission = () => setNotifPermission('Notification' in window ? Notification.permission : 'unsupported')
    window.addEventListener('focus', updatePermission)
    return () => window.removeEventListener('focus', updatePermission)
  }, [])

  useEffect(() => {
    if (view !== 'notification' || notifPermission !== 'granted') return

    let cancelled = false
    setNotifConnection('checking')
    syncPushSubscriptionIfGranted()
      .then((status) => {
        if (!cancelled) setNotifConnection(status)
      })
      .catch((error) => {
        if (cancelled) return
        console.error('[SettingsTab] push subscription sync failed:', error)
        setNotifConnection('error')
      })

    return () => {
      cancelled = true
    }
  }, [notifPermission, view])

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
    if (!familyId) return

    const requestFamilyId = familyId
    let cancelled = false
    setFamilyMembersState({ familyId: requestFamilyId, members: [], status: 'loading' })

    getFamilyMembers(requestFamilyId)
      .then((members) => {
        if (cancelled) return
        setFamilyMembersState({ familyId: requestFamilyId, members, status: 'ready' })
      })
      .catch((error) => {
        if (cancelled) return
        console.error('[SettingsTab] getFamilyMembers failed:', error)
        setFamilyMembersState({ familyId: requestFamilyId, members: [], status: 'error' })
      })

    return () => {
      cancelled = true
    }
  }, [familyId, familyMembersReloadKey])

  useEffect(() => {
    if (!user) return
    getMyFamilyMember(user.id)
      .then((m) => setMyDisplayName(m?.display_name ?? null))
      .catch((e) => console.error('[SettingsTab] getMyFamilyMember failed:', e))
  }, [user])

  const handleEnableNotifications = async () => {
    if (!user) return
    setEnablingNotif(true)
    try {
      const status = await registerPushSubscription(user.id)
      setNotifPermission(Notification.permission)
      setNotifConnection(status)
    } catch (error) {
      console.error('[SettingsTab] registerPushSubscription failed:', error)
      setNotifConnection('error')
    } finally {
      setEnablingNotif(false)
    }
  }

  const handleRepairNotifications = async () => {
    if (!user) return
    setRepairingNotif(true)
    setNotifConnection('checking')
    try {
      const status = await repairPushSubscription(user.id)
      setNotifConnection(status)
    } catch (error) {
      console.error('[SettingsTab] repairPushSubscription failed:', error)
      setNotifConnection('error')
    } finally {
      setRepairingNotif(false)
    }
  }

  const handleStartEditFamilyName = () => {
    setFamilyNameError(false)
    setFamilyNameInput(familyName ?? '')
    setEditingFamilyName(true)
  }

  const handleSaveFamilyName = async () => {
    if (!familyId || !familyNameInput.trim()) return
    setFamilyNameError(false)
    setSavingFamilyName(true)
    try {
      await updateFamilyName(familyId, familyNameInput.trim())
      setFamilyName(familyNameInput.trim())
      setEditingFamilyName(false)
    } catch (e) {
      console.error('[SettingsTab] updateFamilyName failed:', e)
      setFamilyNameError(true)
    } finally {
      setSavingFamilyName(false)
    }
  }

  const handleCreateAppInvite = async () => {
    setInviteError(null)
    setCreatingAppInvite(true)
    try {
      const { invite } = await postJsonWithAuth<{ invite: { code: string; expires_at: string } }>(
        '/api/app-invite'
      )
      setAppInviteCode(invite.code)
      setAppInviteExpiry(invite.expires_at)
    } catch (e) {
      console.error('[SettingsTab] createAppInvite failed:', e)
      setInviteError('admin')
    } finally {
      setCreatingAppInvite(false)
    }
  }

  const handleShareInvite = async (type: 'family' | 'admin') => {
    const isAdmin = type === 'admin'
    const code = isAdmin ? appInviteCode : inviteCode
    if (!code) return
    const url = new URL(isAdmin ? '/join-app' : '/join', window.location.origin)
    url.searchParams.set('code', code)
    const shareData = {
      title: isAdmin ? 'Koko 앱 초대' : 'Koko 가족 초대',
      text: isAdmin ? 'Koko 앱에 초대합니다. 링크를 눌러 시작하세요!' : 'Koko 앱에서 우리 가족에 합류하세요!',
      url: url.href,
    }
    setInviteError(null)
    try {
      if (navigator.share) {
        await navigator.share(shareData)
      } else {
        await navigator.clipboard.writeText(url.href)
        const setFeedback = isAdmin ? setAppInviteCopied : setCopied
        setFeedback(true)
        setTimeout(() => setFeedback(false), 2000)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setInviteError(type)
    }
  }

  const handleJoin = async () => {
    if (!joinCode.trim() || !user) return
    setJoining(true)
    setJoinError(null)
    try {
      const { familyId } = await postJsonWithAuth<{ familyId: string }>('/api/family/join', {
        inviteCode: joinCode.trim(),
        displayName: joinDisplayName.trim() || undefined,
      })
      onFamilyJoined(familyId)
    } catch (e) {
      setJoinError(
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

  const handleStartEditName = () => {
    setNameError(false)
    setNameInput(myDisplayName ?? '')
    setEditingName(true)
  }

  const handleSaveName = async () => {
    if (!user || !nameInput.trim()) return
    setNameError(false)
    setSavingName(true)
    try {
      await updateMyDisplayName(user.id, nameInput.trim())
      setMyDisplayName(nameInput.trim())
      setFamilyMembersState((state) => ({
        ...state,
        members: state.members.map((member) => member.user_id === user.id
          ? { ...member, display_name: nameInput.trim() }
          : member),
      }))
      setEditingName(false)
    } catch (e) {
      console.error('[SettingsTab] updateMyDisplayName failed:', e)
      setNameError(true)
    } finally {
      setSavingName(false)
    }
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
  const accentTheme = APP_THEMES.find(({ key }) => key === (preferences?.app_theme ?? DEFAULT_THEME)) ?? APP_THEMES[0]
  const mode = DISPLAY_THEMES.find(({ key }) => key === theme) ?? DISPLAY_THEMES[0]
  const permissionLabel = {
    granted: '허용됨', default: '설정 안 됨', denied: '차단됨', unsupported: '지원 안 됨',
  }[notifPermission]
  const connectionLabel = {
    connected: '연결됨',
    checking: '확인 중',
    error: '확인 실패',
    'permission-required': '연결 필요',
    blocked: '연결 필요',
    unsupported: '연결 필요',
  }[notifConnection]
  const members = familyMembersState.familyId === familyId ? familyMembersState : null
  const membersCount = members?.status === 'ready' ? `${members.members.length}명` : ''
  const prefsAlert = preferencesError && <p className={`${styles.note} ${styles.warning}`} role="alert">설정을 저장하지 못했어요. 다시 시도해 주세요.</p>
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
            <>
              <div className={styles.card}>
                <button type="button" data-settings-target="account" onClick={() => navigate('account')} className={`${styles.row} ${styles.profile}`} aria-label={`계정, ${profileName}`}>
                  <Avatar name={profileName} id={user?.id} />
                  <span className={styles.label}>
                    <span className={`${styles.name} block truncate`}>{profileName}</span>
                    {user?.email && <span className={`${styles.value} block truncate text-sm`}>{user.email}</span>}
                  </span>
                  <ChevronRight size={17} strokeWidth={2.35} className={styles.chevron} aria-hidden="true" />
                </button>
                <LinkRow target="family" label="가족" value={[familyName, membersCount].filter(Boolean).join(' · ')} icon={<Tile icon={UsersRound} color="#278486" />} onClick={() => navigate('family')} />
              </div>

              <section className="mt-7" aria-labelledby="settings-calendar">
                <GroupTitle id="settings-calendar">캘린더</GroupTitle>
                <div className={styles.card}>
                  <LinkRow target="holidays" label="공휴일" value={holidaySummary || '표시 안 함'} icon={<Tile icon={CalendarDays} color="#ce614e" />} onClick={() => navigate('holidays')} />
                  <button
                    type="button" className={styles.row}
                    role="switch" aria-checked={showLunar}
                    aria-disabled={savingPreferences}
                    onClick={() => { if (!savingPreferences) void savePreferences({ show_lunar: !showLunar }) }}
                  >
                    <Tile icon={MoonStar} color="#6e70ad" />
                    <span className={styles.label}>음력 표시</span>
                    <span className={styles.toggle} aria-hidden="true" />
                  </button>
                </div>
                {prefsAlert}
              </section>

              <section className="mt-7" aria-labelledby="settings-app">
                <GroupTitle id="settings-app">앱 환경</GroupTitle>
                <div className={styles.card}>
                  <LinkRow target="notification" label="알림" value={permissionLabel} icon={<Tile icon={Bell} color="#a96828" />} onClick={() => navigate('notification')} />
                  <LinkRow target="appearance" label="화면 및 테마" value={`${mode.label} · ${accentTheme.label}`} dot={accentTheme.color} icon={<Tile icon={Palette} color="var(--accent-700)" />} onClick={() => navigate('appearance')} />
                </div>
              </section>
              <p className={`${styles.value} mt-6 text-center text-xs`}>Koko {packageInfo.version}</p>
            </>
          )}

          {view === 'account' && (
            <>
              {user && <PhotoEditor tab="settings" kind="profile" id={user.id} fallback={Array.from(profileName)[0]?.toUpperCase()} />}
              <GroupTitle>내 정보</GroupTitle>
              <div className={styles.card}>
                {myDisplayName !== null && (editingName ? (
                  <form className={styles.row} onSubmit={(event) => { event.preventDefault(); void handleSaveName() }}>
                    <input
                      aria-label="이름" autoFocus value={nameInput}
                      onChange={(event) => setNameInput(event.target.value)}
                      placeholder="이름 입력" maxLength={20} className={`${EDIT_INPUT} flex-1`}
                    />
                    <button className={EDIT_SAVE} disabled={savingName || !nameInput.trim()}>저장</button>
                    <button type="button" aria-label="이름 편집 취소" onClick={() => { setNameError(false); setEditingName(false) }} className="grid min-h-11 min-w-11 place-items-center rounded-xl"><X size={17} aria-hidden="true" /></button>
                  </form>
                ) : (
                  <button type="button" className={styles.row} onClick={handleStartEditName}>
                    <span className={styles.label}>이름</span>
                    <span className={`${styles.value} max-w-1/2 truncate`}>{myDisplayName}</span>
                    <Pencil size={16} className={`${styles.accent} shrink-0`} aria-hidden="true" />
                  </button>
                ))}
                <div className={`${styles.row} ${styles.flush}`}>
                  <span className={styles.label}>이메일</span>
                  <span className={`${styles.value} min-w-0 max-w-[72%] [overflow-wrap:anywhere] text-right`}>{user?.email}</span>
                </div>
              </div>
              {nameError && <p className={`${styles.note} ${styles.warning}`} role="alert">이름을 저장하지 못했어요.</p>}
              <div className={`${styles.card} mt-6`}>
                <button type="button" ref={logoutButtonRef} className={`${styles.row} ${styles.warning} font-semibold`} onClick={() => setShowLogoutConfirm(true)}>
                  <LogOut size={19} aria-hidden="true" />로그아웃
                </button>
              </div>
            </>
          )}

          {view === 'family' && (
            <>
              <div className={styles.card}>
                {editingFamilyName ? (
                  <form className={styles.row} onSubmit={(event) => { event.preventDefault(); void handleSaveFamilyName() }}>
                    <input
                      aria-label="가족 이름" autoFocus value={familyNameInput}
                      onChange={(event) => setFamilyNameInput(event.target.value)}
                      placeholder="가족 이름 입력" maxLength={30} className={`${EDIT_INPUT} flex-1`}
                    />
                    <button className={EDIT_SAVE} disabled={savingFamilyName || !familyNameInput.trim()}>저장</button>
                    <button type="button" aria-label="가족 이름 편집 취소" onClick={() => { setFamilyNameError(false); setEditingFamilyName(false) }} className="grid min-h-11 min-w-11 place-items-center rounded-xl"><X size={17} aria-hidden="true" /></button>
                  </form>
                ) : (
                  <button type="button" className={styles.row} onClick={handleStartEditFamilyName}>
                    <span className={styles.label}>가족 이름</span>
                    <span className={`${styles.value} max-w-1/2 truncate`}>{familyName ?? '—'}</span>
                    <Pencil size={16} className={`${styles.accent} shrink-0`} aria-hidden="true" />
                  </button>
                )}
              </div>
              {familyNameError && <p className={`${styles.note} ${styles.warning}`} role="alert">가족 이름을 저장하지 못했어요.</p>}
              <section className="mt-7" data-testid="family-members-section" aria-labelledby="family-members-title">
                <GroupTitle id="family-members-title">
                  <span>가족 구성원</span>{membersCount && <span>{membersCount}</span>}
                </GroupTitle>
                <div className={styles.card}>
                  {(!members || members.status === 'idle' || members.status === 'loading') && (
                    <p className={styles.row} role="status">가족 구성원을 불러오는 중이에요</p>
                  )}
                  {members?.status === 'error' && (
                    <div className={styles.row} role="status">
                      <p className={`${styles.label} text-sm`}>구성원을 불러오지 못했어요</p>
                      <button type="button" onClick={() => setFamilyMembersReloadKey((key) => key + 1)} className={`${styles.accent} min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold`}>다시 시도</button>
                    </div>
                  )}
                  {members?.status === 'ready' && (members.members.length ? (
                    <ul>
                      {members.members.map((member) => {
                        const name = member.display_name.trim() || '이름 없음'
                        return (
                          <li key={member.id} className={styles.row}>
                            <Avatar name={name} id={member.user_id} small />
                            <span className={`${styles.label} truncate`}>{name}</span>
                            {member.user_id === user?.id && <span className={styles.value}>나</span>}
                          </li>
                        )
                      })}
                    </ul>
                  ) : <p className={styles.row}>표시할 구성원이 없어요</p>)}
                </div>
              </section>

              {familyInviteMode !== 'hidden' && (
                <FamilyInvitePanel
                  key={`${user?.id ?? ''}:${familyId ?? ''}:${familyInviteMode}`}
                  canIssue={familyInviteMode === 'issue'}
                />
              )}

              <section className="mt-7" aria-labelledby="family-invite-title">
                <GroupTitle id="family-invite-title">{familyInviteMode === 'hidden' ? '우리 가족에 초대' : '기존 가족 초대'}</GroupTitle>
                <div className={styles.card}>
                  <button type="button" className={styles.row} disabled={!inviteCode} onClick={() => void handleShareInvite('family')}>
                    <span className={`${styles.label} min-w-0 break-all font-mono text-sm tracking-widest`}>{inviteCode ?? '—'}</span>
                    <span className={`${styles.accent} flex shrink-0 items-center gap-1.5 font-semibold`}>
                      {copied ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
                      {copied ? '복사됨' : '초대하기'}
                    </span>
                  </button>
                </div>
                <p className={styles.note}>초대 코드를 받은 사람은 이 가족에 합류할 수 있어요.</p>
                {inviteError === 'family' && <p className={`${styles.note} ${styles.warning}`} role="alert">초대 링크를 공유하지 못했어요.</p>}
              </section>

              {appRole === 'admin' && (
                <section className="mt-7" aria-labelledby="app-invite-title">
                  <GroupTitle id="app-invite-title">앱 초대 <span>관리자</span></GroupTitle>
                  <div className={styles.card}>
                    {appInviteCode ? (
                      <>
                        <button type="button" className={styles.row} onClick={() => void handleShareInvite('admin')}>
                          <span className="min-w-0 flex-1 break-all font-mono text-sm font-semibold tracking-widest">{appInviteCode}</span>
                          <span className={`${styles.accent} shrink-0 font-semibold`}>{appInviteCopied ? '복사됨' : '공유'}</span>
                        </button>
                        <button type="button" className={`${styles.row} ${styles.flush} ${styles.accent} font-semibold`} onClick={() => { setAppInviteCode(null); setAppInviteExpiry(null); setInviteError(null) }}>새 초대 코드 만들기</button>
                      </>
                    ) : (
                      <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={handleCreateAppInvite} disabled={creatingAppInvite}>
                        <UserPlus size={18} aria-hidden="true" />{creatingAppInvite ? '생성 중...' : '초대 코드 만들기'}
                      </button>
                    )}
                  </div>
                  <p className={styles.note}>새 가족을 만들어 앱을 시작하도록 초대합니다. 링크는 1회용이며 7일간 유효합니다.</p>
                  {appInviteExpiry && <p className={styles.note}>만료: {new Date(appInviteExpiry).toLocaleDateString('ko-KR')}</p>}
                  {inviteError === 'admin' && <p className={`${styles.note} ${styles.warning}`} role="alert">앱 초대 링크를 준비하지 못했어요.</p>}
                </section>
              )}

              <div className={`${styles.card} mt-6`}>
                <LinkRow target="join" label="다른 가족에 합류" icon={<UserPlus size={19} aria-hidden="true" />} onClick={() => navigate('join')} />
              </div>
              <p className={styles.note}>합류하면 현재 가족에서 나가게 돼요.</p>
            </>
          )}

          {view === 'join' && (
            <>
              <GroupTitle>초대 정보</GroupTitle>
              <form className={styles.card} onSubmit={(event) => { event.preventDefault(); void handleJoin() }}>
                <label className={styles.row}>
                  <span className="shrink-0 text-sm font-medium">초대 코드</span>
                  <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} aria-label="초대 코드" placeholder="코드를 입력하세요" maxLength={FAMILY_INVITE_CODE_MAX_LENGTH} autoCapitalize="characters" autoComplete="off" spellCheck={false} className={`${EDIT_INPUT} flex-1 font-mono`} />
                </label>
                <label className={`${styles.row} ${styles.flush}`}>
                  <span className="shrink-0 text-sm font-medium">내 이름</span>
                  <input value={joinDisplayName} onChange={(e) => setJoinDisplayName(e.target.value)} aria-label="내 이름" placeholder="이름을 입력하세요" maxLength={20} className={`${EDIT_INPUT} flex-1`} />
                </label>
                <div className={`${styles.row} ${styles.flush} justify-end`}>
                  <button className={EDIT_SAVE} disabled={joining || joinCode.trim().length < 6}>{joining ? '합류 중...' : '합류'}</button>
                </div>
              </form>
              <p className={styles.note}>합류하면 현재 가족에서 나가게 돼요.</p>
              {joinError && <p className={`${styles.note} ${styles.warning}`} role="alert">{joinError}</p>}
            </>
          )}

          {view === 'holidays' && (
            <>
              <GroupTitle>국가 선택</GroupTitle>
              <div className={styles.card}>
                {SUPPORTED_HOLIDAY_COUNTRIES.map(({ code, label }) => {
                  const selected = holidays.includes(code)
                  return (
                    <button type="button" key={code} className={`${styles.row} ${styles.flush}`} aria-pressed={selected} aria-disabled={savingPreferences}
                      onClick={() => { if (!savingPreferences) void savePreferences({ holiday_countries: selected ? holidays.filter((country) => country !== code) : [...holidays, code] }) }}>
                      <span className={styles.label}>{label}</span>
                      {selected && <Check size={20} strokeWidth={2.5} className={styles.accent} aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
              <p className={styles.note}>선택한 국가의 공휴일을 캘린더에 표시해요.</p>
              {prefsAlert}
            </>
          )}

          {view === 'notification' && (
            <>
              <GroupTitle>이 기기</GroupTitle>
              <div className={styles.card}>
                <div className={styles.row}>
                  {notifPermission === 'denied' || notifPermission === 'unsupported' ? <BellOff size={19} className={styles.accent} aria-hidden="true" /> : <Bell size={19} className={styles.accent} aria-hidden="true" />}
                  <span className={styles.label}>알림 권한</span>
                  <span className={styles.value}>{permissionLabel}</span>
                </div>
                {notifPermission === 'granted' && (
                  <div className={styles.row}>
                    {notifConnection === 'connected' ? <Check size={19} className={styles.accent} aria-hidden="true" /> : <BellOff size={19} className={styles.accent} aria-hidden="true" />}
                    <span className={styles.label}>알림 연결</span>
                    <span className={styles.value} role="status">{connectionLabel}</span>
                  </div>
                )}
              </div>
              {notifPermission === 'denied' && <p className={styles.note}>알림이 차단되어 있어요. 기기 또는 브라우저 설정에서 알림 권한을 변경해 주세요.</p>}
              {notifPermission === 'unsupported' && <p className={styles.note}>현재 환경에서는 알림을 지원하지 않아요.</p>}
              {notifPermission === 'granted' && (
                <>
                  <div className={`${styles.card} mt-6`}>
                    <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={() => void handleRepairNotifications()} disabled={repairingNotif || notifConnection === 'checking'}>
                      <RefreshCw size={19} aria-hidden="true" />{repairingNotif ? '다시 연결 중...' : '알림 다시 연결'}
                    </button>
                  </div>
                  <p className={styles.note}>알림이 오지 않는다면 이 기기의 연결을 다시 설정해 보세요.</p>
                </>
              )}
              {notifPermission === 'default' && (
                <div className={`${styles.card} mt-6`}>
                  <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={handleEnableNotifications} disabled={enablingNotif}>
                    <Bell size={19} aria-hidden="true" />{enablingNotif ? '설정 중...' : '알림 허용하기'}
                  </button>
                </div>
              )}
              {notifConnection === 'error' && <p className={`${styles.note} ${styles.warning}`} role="alert">알림 연결을 확인하지 못했어요.</p>}
            </>
          )}

          {view === 'appearance' && (
            <>
              <GroupTitle id="settings-display">화면 모드</GroupTitle>
              <div role="group" aria-labelledby="settings-display" className={styles.segments}>
                {DISPLAY_THEMES.map(({ key, label, icon: Icon }) => (
                  <button key={key} type="button" aria-pressed={mode.key === key} onClick={() => setTheme(key)}>
                    <Icon size={17} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
              <div className="mt-7">
                <GroupTitle id="settings-accent">테마 색상</GroupTitle>
                <div role="group" aria-labelledby="settings-accent" className={styles.card}>
                  {APP_THEMES.map(({ key, label, color }) => (
                    <button key={key} type="button" className={styles.row} aria-pressed={accentTheme.key === key} aria-disabled={savingPreferences}
                      onClick={() => { if (!savingPreferences && accentTheme.key !== key) void savePreferences({ app_theme: key }) }}>
                      <span className="mx-0.5 size-6 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                      <span className={styles.label}>{label}</span>
                      {accentTheme.key === key && <Check size={20} strokeWidth={2.5} className={styles.accent} aria-hidden="true" />}
                    </button>
                  ))}
                </div>
                {prefsAlert}
              </div>
            </>
          )}
        </div>
      </div>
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
