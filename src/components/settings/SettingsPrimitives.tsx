'use client'

import type { ReactNode } from 'react'
import { ChevronRight, Monitor, Sun, Moon, type LucideIcon } from 'lucide-react'
import { Photo } from '@/components/photos/Photo'
import type { FamilyMember } from '@/lib/family'
import styles from '@/components/tabs/SettingsTab.module.css'

export type SettingsView = 'main' | 'account' | 'family' | 'join' | 'holidays' | 'notification' | 'appearance'
export type FamilyMembersStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FamilyMembersState {
  familyId: string | null
  members: FamilyMember[]
  status: FamilyMembersStatus
}

export const SUPPORTED_HOLIDAY_COUNTRIES = [
  { code: 'KR', label: '한국' },
  { code: 'JP', label: '일본' },
  { code: 'US', label: '미국' },
]

export const DISPLAY_THEMES = [
  { key: 'system', label: '시스템', icon: Monitor },
  { key: 'light', label: '밝게', icon: Sun },
  { key: 'dark', label: '어둡게', icon: Moon },
] as const

export const EDIT_INPUT = 'min-h-11 min-w-0 rounded-xl border border-stone-200 bg-stone-50 px-3 text-base dark:border-stone-700 dark:bg-stone-800 focus-visible:outline-2 focus-visible:outline-accent-600'
export const EDIT_SAVE = 'min-h-11 shrink-0 rounded-xl bg-accent-700 px-3 text-sm font-semibold text-white dark:bg-accent-300 dark:text-stone-950'

export function Tile({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return <span className={styles.tile} style={{ background: color }}><Icon size={19} aria-hidden="true" /></span>
}

export function Avatar({ name, id, small = false }: { name: string; id?: string; small?: boolean }) {
  const initial = Array.from(name)[0]?.toUpperCase() ?? '?'
  return (
    <span className={`${styles.avatar} overflow-hidden ${small ? styles.avatarSmall : ''}`} aria-hidden="true">
      {id ? <Photo tab="settings" kind="profile" id={id} account={!small}>{initial}</Photo> : initial}
    </span>
  )
}

export function GroupTitle({ children, id }: { children: ReactNode; id?: string }) {
  return <h2 id={id} className={styles.groupTitle}>{children}</h2>
}

export function LinkRow({ label, icon, value, onClick, target, dot }: {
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

export function PreferencesErrorAlert({ show }: { show: boolean }) {
  if (!show) return null
  return <p className={`${styles.note} ${styles.warning}`} role="alert">설정을 저장하지 못했어요. 다시 시도해 주세요.</p>
}
