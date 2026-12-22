'use client'

import { Check } from 'lucide-react'
import styles from '@/components/tabs/SettingsTab.module.css'
import { GroupTitle, PreferencesErrorAlert, SUPPORTED_HOLIDAY_COUNTRIES } from './SettingsPrimitives'

interface Props {
  holidays: string[]
  savingPreferences: boolean
  preferencesError: boolean
  onSaveHolidayCountries: (countries: string[]) => void
}

export function SettingsHolidaysView({
  holidays,
  savingPreferences,
  preferencesError,
  onSaveHolidayCountries,
}: Props) {
  return (
    <>
      <GroupTitle>국가 선택</GroupTitle>
      <div className={styles.card}>
        {SUPPORTED_HOLIDAY_COUNTRIES.map(({ code, label }) => {
          const selected = holidays.includes(code)
          return (
            <button
              type="button"
              key={code}
              className={`${styles.row} ${styles.flush}`}
              aria-pressed={selected}
              aria-disabled={savingPreferences}
              onClick={() => {
                if (!savingPreferences) {
                  onSaveHolidayCountries(selected ? holidays.filter((country) => country !== code) : [...holidays, code])
                }
              }}
            >
              <span className={styles.label}>{label}</span>
              {selected && <Check size={20} strokeWidth={2.5} className={styles.accent} aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      <p className={styles.note}>선택한 국가의 공휴일을 캘린더에 표시해요.</p>
      <PreferencesErrorAlert show={preferencesError} />
    </>
  )
}
