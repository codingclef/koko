'use client'

import { useId, useState } from 'react'
import { useModalFocus } from '@/hooks/useModalFocus'
import { getTodayInReminderTimeZone } from '@/lib/reminders'
import { formatRecurrenceCutoffDate, type RecurrenceScope } from '@/types/recurrence'

interface Props {
  mode: 'edit' | 'delete'
  anchorOccurrenceDate?: string | null
  onSelect: (scope: RecurrenceScope) => void | Promise<void>
  onClose: () => void
}

export function RecurrenceScopeSheet({ mode, anchorOccurrenceDate, onSelect, onClose }: Props) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const titleId = useId()
  const cutoffDescriptionId = useId()
  const editCutoff = mode === 'edit' ? anchorOccurrenceDate : null
  const isPastCutoff = Boolean(editCutoff && editCutoff < getTodayInReminderTimeZone())
  const requestClose = () => { if (!pending) onClose() }
  const dialogRef = useModalFocus(requestClose)
  const options: Array<{ scope: RecurrenceScope; label: string }> = [
    { scope: 'single',    label: '이 일정만' },
    { scope: 'following', label: '이후 모든 일정' },
    { scope: 'all',       label: '모든 반복 일정' },
  ]

  const select = async (scope: RecurrenceScope) => {
    setPending(true)
    setError(false)
    try {
      await onSelect(scope)
    } catch {
      setError(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-stone-950/30" onClick={requestClose}>
      <div className="flex-1" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="mx-auto w-full max-w-lg bg-white dark:bg-stone-900 rounded-t-2xl pb-safe outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-2">
          <h3 id={titleId} className="text-base font-semibold text-stone-800 dark:text-stone-100">
            {mode === 'edit' ? '반복 일정 편집' : '반복 일정 삭제'}
          </h3>
        </div>
        {error && <p role="alert" className="px-5 text-sm text-red-700 dark:text-red-300">삭제하지 못했어요. 다시 시도해 주세요.</p>}

        <div className="divide-y divide-stone-100 dark:divide-stone-800 mx-4 mb-4 mt-2 rounded-xl overflow-hidden bg-stone-50 dark:bg-stone-800">
          {options.map(({ scope, label }) => (
            <button
              key={scope}
              type="button"
              onClick={() => void select(scope)}
              disabled={pending}
              aria-label={scope === 'following' && editCutoff ? label : undefined}
              aria-describedby={scope === 'following' && editCutoff ? cutoffDescriptionId : undefined}
              className={`w-full px-4 py-3.5 text-sm text-left font-medium ${
                mode === 'delete' && scope !== 'single'
                  ? 'text-red-700 dark:text-red-300'
                  : 'text-stone-800 dark:text-stone-100'
              }`}
            >
              {label}
              {scope === 'following' && editCutoff && (
                <span
                  id={cutoffDescriptionId}
                  className={`mt-0.5 block text-xs ${isPastCutoff
                    ? 'text-[#85500b] dark:text-[#f3cb88]'
                    : 'text-stone-600 dark:text-stone-300'}`}
                >
                  <time dateTime={editCutoff}>{formatRecurrenceCutoffDate(editCutoff)}</time> 일정부터 변경
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="mx-4 mb-4 rounded-xl overflow-hidden bg-stone-50 dark:bg-stone-800">
          <button
            type="button"
            onClick={requestClose}
            disabled={pending}
            className="w-full px-4 py-3.5 text-sm font-semibold text-stone-600 dark:text-stone-400"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  )
}
