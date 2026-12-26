'use client'

import { Check } from 'lucide-react'
import { APP_THEMES, type AppTheme } from '@/lib/preferences'
import styles from '@/components/tabs/SettingsTab.module.css'
import { DISPLAY_THEMES, GroupTitle, PreferencesErrorAlert } from './SettingsPrimitives'

interface Props {
  modeKey: string
  accentThemeKey: string
  savingPreferences: boolean
  preferencesError: boolean
  onSelectDisplayTheme: (key: string) => void
  onSelectAccentTheme: (key: AppTheme) => void
}

export function SettingsAppearanceView({
  modeKey,
  accentThemeKey,
  savingPreferences,
  preferencesError,
  onSelectDisplayTheme,
  onSelectAccentTheme,
}: Props) {
  return (
    <>
      <GroupTitle id="settings-display">화면 모드</GroupTitle>
      <div role="group" aria-labelledby="settings-display" className={styles.segments}>
        {DISPLAY_THEMES.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" aria-pressed={modeKey === key} onClick={() => onSelectDisplayTheme(key)}>
            <Icon size={17} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <div className="mt-7">
        <GroupTitle id="settings-accent">테마 색상</GroupTitle>
        <div role="group" aria-labelledby="settings-accent" className={styles.card}>
          {APP_THEMES.map(({ key, label, color }) => (
            <button
              key={key}
              type="button"
              className={styles.row}
              aria-pressed={accentThemeKey === key}
              aria-disabled={savingPreferences}
              onClick={() => { if (!savingPreferences && accentThemeKey !== key) onSelectAccentTheme(key) }}
            >
              <span className="mx-0.5 size-6 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
              <span className={styles.label}>{label}</span>
              {accentThemeKey === key && <Check size={20} strokeWidth={2.5} className={styles.accent} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <PreferencesErrorAlert show={preferencesError} />
      </div>
    </>
  )
}
