'use client'

import type { RefObject } from 'react'
import { Bell, Trash2 } from 'lucide-react'
import { EventReminderPicker } from './EventReminderPicker'
import { formatReminderOffset } from '@/lib/event-reminder-options'
import { getReminderTriggerAt, REMINDER_DATE_FORMAT } from '@/lib/reminders'

const REMINDER_BTN_CLS = 'min-h-11 rounded-xl border border-stone-300 px-2 text-xs font-semibold text-stone-700 disabled:opacity-50 dark:border-stone-700 dark:text-stone-200 sm:px-3'

interface Props {
  sectionRef: RefObject<HTMLDivElement | null>
  isAllDay: boolean
  reminderMinutes: Set<number>
  incompatibleReminders: number[]
  reminderStartAt: string | null
  openedAt: number
  editingReminder: number | null | undefined
  reminderError: string | null
  showAlarmOffer: boolean
  alarmOfferTitleId: string
  onAddReminder: (offset: number) => void
  onOpenCustom: () => void
  onEditReminder: (offset: number) => void
  onDeleteReminder: (offset: number) => void
  onCancelEditing: () => void
  onAcceptAlarmOffer: () => void
  onDismissAlarmOffer: () => void
}

export function EventReminderSection({
  sectionRef,
  isAllDay,
  reminderMinutes,
  incompatibleReminders,
  reminderStartAt,
  openedAt,
  editingReminder,
  reminderError,
  showAlarmOffer,
  alarmOfferTitleId,
  onAddReminder,
  onOpenCustom,
  onEditReminder,
  onDeleteReminder,
  onCancelEditing,
  onAcceptAlarmOffer,
  onDismissAlarmOffer,
}: Props) {
  const reminderPresets = isAllDay ? [1440, 2880, 10080] : [10, 60, 1440]

  return (
    <div ref={sectionRef} className="grid grid-cols-[3.25rem_1fr] border-b border-stone-200/70 dark:border-stone-900 sm:grid-cols-[4.5rem_1fr]">
      <div className="flex justify-center pt-4 text-stone-600 dark:text-stone-400 sm:pt-4">
        <Bell size={22} strokeWidth={1.8} />
      </div>
      <div className="py-3 pr-4 sm:py-4 sm:pr-6">
        <div className="mb-2 flex items-center justify-between gap-3 sm:mb-3">
          <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">알람</span>
        </div>
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          {reminderPresets.map((offset) => (
            <button
              key={offset}
              type="button"
              aria-label={`${formatReminderOffset(offset)} 추가`}
              disabled={reminderMinutes.has(offset) || editingReminder !== undefined}
              onClick={() => onAddReminder(offset)}
              className={REMINDER_BTN_CLS}
            >
              {formatReminderOffset(offset)}
            </button>
          ))}
          <button
            type="button"
            aria-expanded={editingReminder === null}
            disabled={editingReminder !== undefined}
            onClick={onOpenCustom}
            className={REMINDER_BTN_CLS}
          >
            직접 설정
          </button>
        </div>
        {reminderMinutes.size > 0 && (
          <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
            {[...reminderMinutes].map((offset) => {
              const label = formatReminderOffset(offset)
              const incompatible = incompatibleReminders.includes(offset)
              const due = reminderStartAt && !incompatible
                ? new Date(getReminderTriggerAt(reminderStartAt, isAllDay, offset))
                : null
              const past = due !== null && due.getTime() < openedAt
              return (
                <li key={offset} className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label={`${label} 수정`}
                    disabled={editingReminder !== undefined}
                    onClick={() => onEditReminder(offset)}
                    className="min-h-11 flex-1 py-2 text-left text-sm font-semibold text-stone-800 dark:text-stone-100"
                  >
                    {label}
                    {incompatible ? (
                      <span className="block text-xs text-red-700 dark:text-red-300">변경 또는 삭제가 필요해요</span>
                    ) : due && (isAllDay || offset < 0 || past) && (
                      <span className="block text-xs font-normal text-stone-600 dark:text-stone-400">
                        {REMINDER_DATE_FORMAT.format(due)}{past ? ' · 이미 지난 시각' : ' 예정'}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`${label} 삭제`}
                    disabled={editingReminder !== undefined}
                    onClick={() => onDeleteReminder(offset)}
                    className="grid size-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
                  >
                    <Trash2 size={17} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {showAlarmOffer && editingReminder === undefined && (
          <div
            role="group"
            aria-labelledby={alarmOfferTitleId}
            className="mt-2 space-y-1 rounded-2xl border border-accent-300/45 bg-accent-50 p-3 dark:border-accent-700/35 dark:bg-accent-950/45"
          >
            <p id={alarmOfferTitleId} className="text-sm font-semibold text-stone-900 dark:text-stone-100">알림을 받아볼까요?</p>
            <p className="text-xs leading-snug text-stone-600 dark:text-stone-400">
              이 기기에서 일정 알림을 받으려면 알림을 허용해 주세요.<br />
              알림 설정은 나중에도 바꿀 수 있어요.
            </p>
            <div className="flex flex-wrap items-center gap-x-3">
              <button
                type="button"
                className="min-h-11 min-w-[106px] rounded-xl bg-accent-700 px-6 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:bg-accent-300 dark:text-stone-950 dark:focus-visible:outline-accent-300"
                onClick={onAcceptAlarmOffer}
              >
                알림 허용
              </button>
              <button
                type="button"
                className="min-h-11 rounded-xl px-4 text-xs font-semibold text-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:text-stone-300 dark:focus-visible:outline-accent-300"
                onClick={onDismissAlarmOffer}
              >
                나중에
              </button>
            </div>
          </div>
        )}
        {editingReminder !== undefined && (
          <EventReminderPicker
            key={`${isAllDay}:${editingReminder}`}
            allDay={isAllDay}
            offset={editingReminder}
            startAt={reminderStartAt}
            onApply={onAddReminder}
            onCancel={onCancelEditing}
          />
        )}
        {reminderError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{reminderError}</p>}
      </div>
    </div>
  )
}
