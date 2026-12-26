'use client'

import {
  UsersRound, Bell, ChevronRight, CalendarDays, Palette, MoonStar, Sparkles,
} from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import packageInfo from '../../../package.json'
import styles from '@/components/tabs/SettingsTab.module.css'
import {
  Avatar,
  GroupTitle,
  LinkRow,
  PreferencesErrorAlert,
  Tile,
  type SettingsView,
} from './SettingsPrimitives'

interface Props {
  user: User | null
  profileName: string
  familyName: string | null
  membersCount: string
  holidaySummary: string
  showLunar: boolean
  savingPreferences: boolean
  preferencesError: boolean
  permissionLabel: string
  modeLabel: string
  accentTheme: { label: string; color: string }
  onNavigate: (next: SettingsView) => void
  onToggleLunar: () => void
  onOpenReleaseNotes?: () => void
}

export function SettingsMainView({
  user,
  profileName,
  familyName,
  membersCount,
  holidaySummary,
  showLunar,
  savingPreferences,
  preferencesError,
  permissionLabel,
  modeLabel,
  accentTheme,
  onNavigate,
  onToggleLunar,
  onOpenReleaseNotes,
}: Props) {
  return (
    <>
      <div className={styles.card}>
        <button type="button" data-settings-target="account" onClick={() => onNavigate('account')} className={`${styles.row} ${styles.profile}`} aria-label={`계정, ${profileName}`}>
          <Avatar name={profileName} id={user?.id} />
          <span className={styles.label}>
            <span className={`${styles.name} block truncate`}>{profileName}</span>
            {user?.email && <span className={`${styles.value} block truncate text-sm`}>{user.email}</span>}
          </span>
          <ChevronRight size={17} strokeWidth={2.35} className={styles.chevron} aria-hidden="true" />
        </button>
        <LinkRow target="family" label="가족" value={[familyName, membersCount].filter(Boolean).join(' · ')} icon={<Tile icon={UsersRound} color="#278486" />} onClick={() => onNavigate('family')} />
      </div>

      <section className="mt-7" aria-labelledby="settings-calendar">
        <GroupTitle id="settings-calendar">캘린더</GroupTitle>
        <div className={styles.card}>
          <LinkRow target="holidays" label="공휴일" value={holidaySummary || '표시 안 함'} icon={<Tile icon={CalendarDays} color="#ce614e" />} onClick={() => onNavigate('holidays')} />
          <button
            type="button" className={styles.row}
            role="switch" aria-checked={showLunar}
            aria-disabled={savingPreferences}
            onClick={() => { if (!savingPreferences) onToggleLunar() }}
          >
            <Tile icon={MoonStar} color="#6e70ad" />
            <span className={styles.label}>음력 표시</span>
            <span className={styles.toggle} aria-hidden="true" />
          </button>
        </div>
        <PreferencesErrorAlert show={preferencesError} />
      </section>

      <section className="mt-7" aria-labelledby="settings-app">
        <GroupTitle id="settings-app">앱 환경</GroupTitle>
        <div className={styles.card}>
          <LinkRow target="notification" label="알림" value={permissionLabel} icon={<Tile icon={Bell} color="#a96828" />} onClick={() => onNavigate('notification')} />
          <LinkRow target="appearance" label="화면 및 테마" value={`${modeLabel} · ${accentTheme.label}`} dot={accentTheme.color} icon={<Tile icon={Palette} color="var(--accent-700)" />} onClick={() => onNavigate('appearance')} />
          {onOpenReleaseNotes && (
            <button type="button" className={styles.row} onClick={onOpenReleaseNotes}>
              <Tile icon={Sparkles} color="#475569" />
              <span className={styles.label}>업데이트 내역</span>
              <span className={`${styles.summary} ${styles.value}`}>
                <span className="truncate">v{packageInfo.version}</span>
              </span>
              <ChevronRight size={17} strokeWidth={2.35} className={styles.chevron} aria-hidden="true" />
            </button>
          )}
        </div>
      </section>
      <p className={`${styles.value} mt-6 text-center text-xs`}>Koko {packageInfo.version}</p>
    </>
  )
}
