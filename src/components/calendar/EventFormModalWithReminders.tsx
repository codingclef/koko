'use client'

import { useEffect, useState } from 'react'
import { useModalFocus } from '@/hooks/useModalFocus'
import {
  getFollowingRecurrence,
  getReminders,
  type Calendar,
  type CalendarEvent,
} from '@/lib/calendar'
import type { RecurrenceScope } from '@/types/recurrence'
import { EventFormModal } from './calendar-overlay-loaders'
import type { CalendarEventSaveParams } from './calendar-tab-utils'

interface Props {
  event?: CalendarEvent
  duplicateSource?: CalendarEvent
  date?: Date
  recurrenceScope?: RecurrenceScope
  defaultLabelColor?: string | null
  defaultLabelColorsByCalendar?: Record<string, string | null>
  familyId?: string | null
  userId?: string | null
  onEnableEventAlarmPush: (expectedUserId: string, expectedFamilyId: string) => Promise<void>
  calendars: Calendar[]
  onClose: () => void
  onSave: (params: CalendarEventSaveParams) => Promise<void>
}

export function EventFormModalWithReminders({
  event,
  duplicateSource,
  date,
  recurrenceScope,
  defaultLabelColor,
  defaultLabelColorsByCalendar,
  familyId,
  userId,
  onEnableEventAlarmPush,
  calendars,
  onClose,
  onSave,
}: Props) {
  const reminderSourceEvent = event ?? duplicateSource
  const [reminderMinutes, setReminderMinutes] = useState<number[] | null>(reminderSourceEvent ? null : [])
  const [reminderLoadFailed, setReminderLoadFailed] = useState(false)
  const [reminderLoadAttempt, setReminderLoadAttempt] = useState(0)
  const reminderErrorDialogRef = useModalFocus(onClose, reminderLoadFailed)
  const shouldLoadRecurrence = Boolean(event?.series_id && recurrenceScope === 'following')
  const [recurrenceSource, setRecurrenceSource] = useState<Awaited<ReturnType<typeof getFollowingRecurrence>> | undefined>(
    shouldLoadRecurrence ? undefined : null
  )

  useEffect(() => {
    if (!reminderSourceEvent) return
    let active = true
    getReminders(reminderSourceEvent.id)
      .then((r) => { if (active) setReminderMinutes(r.map((x) => x.remind_minutes_before)) })
      .catch(() => { if (active) setReminderLoadFailed(true) })
    return () => { active = false }
  }, [reminderSourceEvent, reminderLoadAttempt])

  useEffect(() => {
    if (!event?.series_id || recurrenceScope !== 'following') return

    let active = true
    getFollowingRecurrence(event.series_id)
      .then((loaded) => { if (active) { if (loaded) setRecurrenceSource(loaded); else setReminderLoadFailed(true) } })
      .catch(() => { if (active) setReminderLoadFailed(true) })
    return () => { active = false }
  }, [event?.series_id, recurrenceScope, reminderLoadAttempt])

  if (reminderLoadFailed) {
    return (
      <div className="fixed inset-0 z-[70] grid place-items-center bg-stone-950/50 p-4">
        <div ref={reminderErrorDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="알람을 불러오지 못했어요" className="rounded-2xl bg-stone-50 p-5 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
          <p role="alert">기존 알람을 불러오지 못했어요.</p>
          <div className="mt-3 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="min-h-11 px-3">닫기</button>
            <button type="button" className="min-h-11 rounded-xl bg-accent-700 px-3 text-white dark:bg-accent-300 dark:text-stone-950" onClick={() => {
              setReminderLoadFailed(false)
              setReminderLoadAttempt((attempt) => attempt + 1)
            }}>다시 시도</button>
          </div>
        </div>
      </div>
    )
  }
  if (reminderMinutes === null || recurrenceSource === undefined) return null

  return (
    <EventFormModal
      initial={event}
      duplicateSource={duplicateSource}
      initialDate={date}
      initialReminderMinutes={reminderMinutes}
      initialRecurrence={recurrenceSource?.rule ?? null}
      recurrenceScope={recurrenceScope}
      defaultLabelColor={defaultLabelColor}
      defaultLabelColorsByCalendar={defaultLabelColorsByCalendar}
      familyId={familyId}
      userId={userId}
      onEnableEventAlarmPush={onEnableEventAlarmPush}
      calendars={calendars}
      onClose={onClose}
      onSave={(params) => onSave({ ...params, expectedRule: recurrenceSource?.snapshot })}
    />
  )
}
