'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Bell, Copy, Pencil, Trash2, X, Calendar as CalendarIcon, Clock, RefreshCw } from 'lucide-react'
import { Photo } from '@/components/photos/Photo'
import { useAsyncData } from '@/hooks/useAsyncData'
import { useModalFocus } from '@/hooks/useModalFocus'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import { getRecurrenceRule, getReminders, type Calendar, type CalendarEvent, type EventReminder } from '@/lib/calendar'
import { formatReminderOffset } from '@/lib/event-reminder-options'
import { getReminderTriggerAt, REMINDER_DATE_FORMAT } from '@/lib/reminders'
import { resolveEventDisplayColor } from '@/lib/label-colors'
import { buildRecurrenceEndLabel, buildRecurrenceLabel, type RecurrenceRule } from '@/types/recurrence'

function formatDatetime(isoString: string, isAllDay: boolean): string {
  const d = new Date(isoString)
  if (isAllDay) {
    return d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
  }
  return d.toLocaleString('ko-KR', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

interface Props {
  event: CalendarEvent
  calendars: Calendar[]
  creatorName?: string | null
  onClose: () => void
  onEdit: () => void
  onDuplicate?: () => void
  onDelete: () => Promise<void | false>
}

export function EventDetailSheet({ event, calendars, creatorName, onClose, onEdit, onDuplicate, onDelete }: Props) {
  const { isOffline } = useOfflineMode()
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceRule | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const titleId = useId()
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const confirmedRef = useRef(false)
  const requestClose = () => {
    if (deleting) return
    if (confirmDelete) {
      setConfirmDelete(false)
      setDeleteError(null)
    } else {
      onClose()
    }
  }
  const dialogRef = useModalFocus(requestClose)

  useLayoutEffect(() => {
    if (confirmDelete) cancelDeleteRef.current?.focus()
    else if (confirmedRef.current) deleteButtonRef.current?.focus()
    confirmedRef.current = confirmDelete
  }, [confirmDelete])

  const cal = event.calendar_id ? calendars.find((c) => c.id === event.calendar_id) : null
  const trimmedCreatorName = creatorName?.trim() || null
  const creatorInitial = trimmedCreatorName ? Array.from(trimmedCreatorName)[0]?.toUpperCase() : null

  useEffect(() => {
    if (!event.series_id) {
      setRecurrenceRule(null)
      return
    }

    getRecurrenceRule(event.series_id)
      .then(setRecurrenceRule)
      .catch(() => setRecurrenceRule(null))
  }, [event.series_id])

  const handleDelete = async () => {
    setDeleting(true)
    setDeleteError(null)
    try {
      if (await onDelete() === false) {
        setConfirmDelete(false)
      } else {
        onClose()
      }
    } catch (e) {
      console.error('[EventDetailSheet] delete failed:', e)
      setDeleteError('삭제에 실패했습니다. 다시 시도해주세요.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end bg-stone-950/30 [&[inert]]:opacity-0" onClick={requestClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg mx-auto bg-white dark:bg-stone-900 rounded-t-2xl max-h-[70dvh] flex flex-col pb-safe outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 핸들 */}
        <div className="flex justify-center pt-3 pb-1">
          <div className="w-10 h-1 rounded-full bg-stone-200 dark:bg-stone-700" />
        </div>

        {/* 헤더 */}
        <div className="flex items-center justify-between gap-2 px-5 py-2">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {(event.label_color || cal) && (
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: resolveEventDisplayColor(event.label_color, cal?.color) }}
              />
            )}
            <h3 id={titleId} className="font-bold text-lg text-stone-800 dark:text-stone-100 line-clamp-2 break-words">
              {event.title}
            </h3>
          </div>
          <button type="button" aria-label="일정 상세 닫기" onClick={requestClose} disabled={deleting} className="grid size-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800">
            <X size={18} />
          </button>
        </div>

        {/* 내용 */}
        <div className="overflow-y-auto flex-1 px-5 pb-4 space-y-3">
          {/* 날짜/시간 */}
          <div className="flex items-start gap-3">
            <Clock size={16} className="text-stone-600 dark:text-stone-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm text-stone-700 dark:text-stone-200">
                {formatDatetime(event.start_at, event.is_all_day)}
              </p>
              {event.end_at && (
                <p className="text-sm text-stone-600 dark:text-stone-400">
                  ~ {formatDatetime(event.end_at, event.is_all_day)}
                </p>
              )}
            </div>
          </div>

          {/* 캘린더 */}
          {cal && (
            <div className="flex items-center gap-3">
              <CalendarIcon size={16} className="text-stone-600 dark:text-stone-400 shrink-0" />
              <span className="text-sm text-stone-600 dark:text-stone-300">{cal.name}</span>
            </div>
          )}

          {/* 작성자 */}
          {trimmedCreatorName && (
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full bg-stone-200 text-[11px] font-bold text-stone-700 dark:bg-stone-700 dark:text-stone-200"
              >
                {event.created_by ? (
                  <Photo tab="calendar" kind="profile" id={event.created_by}>
                    {creatorInitial}
                  </Photo>
                ) : (
                  creatorInitial
                )}
              </span>
              <span className="text-sm text-stone-600 dark:text-stone-300">
                작성자 · {trimmedCreatorName}
              </span>
            </div>
          )}

          {recurrenceRule && (
            <div className="flex items-start gap-3">
              <RefreshCw size={16} className="text-stone-600 dark:text-stone-400 mt-0.5 shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-stone-700 dark:text-stone-200">반복 일정</p>
                <p className="text-sm text-stone-600 dark:text-stone-300">{buildRecurrenceLabel(recurrenceRule)}</p>
                <p className="text-xs text-stone-600 dark:text-stone-400">
                  {buildRecurrenceEndLabel(recurrenceRule)}
                </p>
              </div>
            </div>
          )}

          {/* 메모 */}
          {event.description && (
            <div className="whitespace-pre-wrap break-words text-sm text-stone-600 dark:text-stone-300 bg-stone-50 dark:bg-stone-800 rounded-xl px-3 py-2">
              {event.description}
            </div>
          )}

          {/* 알림 */}
          <EventReminders key={event.id} event={event} />
        </div>

        {/* 편집 및 삭제 */}
        <div className="px-5 py-3 border-t border-stone-100 dark:border-stone-800">
          {deleteError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300 mb-3 text-center">{deleteError}</p>
          )}
          {confirmDelete ? (
            <div className="flex gap-2">
              <button
                ref={cancelDeleteRef}
                type="button"
                onClick={requestClose}
                disabled={deleting}
                className="min-h-11 flex-1 rounded-xl border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-sm font-medium"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting || isOffline}
                className="min-h-11 flex-1 rounded-xl bg-red-700 text-white dark:bg-red-300 dark:text-red-950 text-sm font-semibold disabled:opacity-50"
              >
                {deleting ? '삭제 중…' : '삭제 확인'}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                ref={deleteButtonRef}
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={isOffline}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:text-red-300 dark:hover:bg-red-950/50"
              >
                <Trash2 size={15} />
                일정 삭제
              </button>
              <div className="flex items-center gap-2">
                {onDuplicate && (
                  <button
                    type="button"
                    onClick={onDuplicate}
                    disabled={isOffline}
                    className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-stone-100 px-3 text-sm font-semibold text-stone-700 hover:bg-stone-200 disabled:opacity-40 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700"
                  >
                    <Copy size={15} />
                    복제
                  </button>
                )}
                <button
                  type="button"
                  onClick={onEdit}
                  disabled={isOffline}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-accent-700 px-4 text-sm font-semibold text-white hover:brightness-90 disabled:opacity-40 dark:bg-accent-300 dark:text-stone-950 dark:hover:brightness-110"
                >
                  <Pencil size={15} />
                  일정 수정
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function EventReminders({ event }: { event: CalendarEvent }) {
  const { isOffline } = useOfflineMode()
  const { value: reminders, error, loading, reload } = useAsyncData<EventReminder[]>({
    enabled: !isOffline,
    initialValue: [],
    load: () => getReminders(event.id),
  })

  if (isOffline) {
    return null
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#fff7ed] py-1 pl-3 pr-2 text-sm text-[#9a3412] dark:bg-orange-950 dark:text-orange-100">
        <span role="alert">알람을 불러오지 못했어요.</span>
        <button
          type="button"
          onClick={reload}
          disabled={loading}
          className="min-h-11 shrink-0 px-2 font-bold text-[#c2410c] disabled:opacity-60 dark:text-orange-300"
        >
          다시 시도
        </button>
      </div>
    )
  }

  if (!reminders.length) return null

  return (
    <div className="flex items-start gap-3">
      <Bell size={16} className="text-stone-600 dark:text-stone-400 mt-0.5 shrink-0" />
      <div className="flex flex-wrap gap-1.5">
        {reminders.map((r) => (
          <span
            key={r.id}
            className="text-xs bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 px-2 py-1 rounded-full"
          >
            {formatReminderOffset(r.remind_minutes_before)}
            {(event.is_all_day || r.remind_minutes_before < 0) && (
              <span className="ml-1">
                · {REMINDER_DATE_FORMAT.format(new Date(getReminderTriggerAt(event.start_at, event.is_all_day, r.remind_minutes_before)))}
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  )
}
