'use client'

import type { RefObject } from 'react'
import { RecurrencePickerSheet } from './RecurrencePickerSheet'
import { RecurrenceCustomModal } from './RecurrenceCustomModal'
import type { RecurrenceRule } from '@/types/recurrence'

interface Props {
  recurrenceModal: 'picker' | 'custom' | null
  recurrenceRef: RefObject<HTMLDivElement | null>
  recurrence: RecurrenceRule | null
  customRule: RecurrenceRule | null
  startDate: string
  allowRecurrenceNone: boolean
  onSelectRecurrence: (rule: RecurrenceRule | null) => void
  onCustomizeRecurrence: () => void
  onCloseRecurrence: () => void
  onSaveCustomRecurrence: (rule: RecurrenceRule) => void
  onBackCustomRecurrence: () => void
  showConversionConfirm: boolean
  conversionRef: RefObject<HTMLDivElement | null>
  saving: boolean
  onCancelConversion: () => void
  onConfirmConversion: () => void
  showDiscardConfirm: boolean
  discardRef: RefObject<HTMLDivElement | null>
  isEdit: boolean
  onCancelDiscard: () => void
  onConfirmDiscard: () => void
}

export function EventFormDialogs({
  recurrenceModal,
  recurrenceRef,
  recurrence,
  customRule,
  startDate,
  allowRecurrenceNone,
  onSelectRecurrence,
  onCustomizeRecurrence,
  onCloseRecurrence,
  onSaveCustomRecurrence,
  onBackCustomRecurrence,
  showConversionConfirm,
  conversionRef,
  saving,
  onCancelConversion,
  onConfirmConversion,
  showDiscardConfirm,
  discardRef,
  isEdit,
  onCancelDiscard,
  onConfirmDiscard,
}: Props) {
  return (
    <>
      {recurrenceModal && (
        <div
          ref={recurrenceRef}
          role="dialog"
          aria-modal="true"
          aria-label={recurrenceModal === 'picker' ? '반복 선택' : '반복 사용자화'}
          tabIndex={-1}
        >
          {recurrenceModal === 'picker' ? (
            <RecurrencePickerSheet
              value={recurrence}
              customRule={customRule}
              onSelect={onSelectRecurrence}
              onCustomize={onCustomizeRecurrence}
              onClose={onCloseRecurrence}
              allowNone={allowRecurrenceNone}
            />
          ) : (
            <RecurrenceCustomModal
              initial={customRule ?? recurrence}
              startDate={startDate}
              onSave={onSaveCustomRecurrence}
              onBack={onBackCustomRecurrence}
            />
          )}
        </div>
      )}

      {showConversionConfirm && (
        <div
          ref={conversionRef}
          tabIndex={-1}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 px-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recurrence-conversion-title"
          data-testid="recurrence-conversion-confirm"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl dark:bg-stone-900">
            <h2 id="recurrence-conversion-title" className="text-lg font-bold text-stone-900 dark:text-stone-100">
              반복 일정으로 전환할까요?
            </h2>
            <p className="mt-2 text-sm leading-6 text-stone-600 dark:text-stone-400">
              현재 일정이 반복 일정의 첫 일정이 됩니다. 반복 해제는 아직 지원하지 않아요.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                data-autofocus
                onClick={onCancelConversion}
                disabled={saving}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-stone-500 transition-colors hover:bg-stone-100 disabled:opacity-50 dark:text-stone-400 dark:hover:bg-stone-800"
              >
                취소
              </button>
              <button
                type="button"
                onClick={onConfirmConversion}
                disabled={saving}
                className="min-h-11 rounded-xl bg-accent-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-accent-300 dark:text-stone-950"
              >
                반복으로 전환
              </button>
            </div>
          </div>
        </div>
      )}

      {showDiscardConfirm && (
        <div
          ref={discardRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="event-discard-title"
          aria-describedby="event-discard-description"
          tabIndex={-1}
          className="fixed inset-0 z-[100] grid place-items-center bg-stone-950/35 px-5 dark:bg-black/60"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl dark:bg-stone-900">
            <h2 id="event-discard-title" className="text-lg font-bold text-stone-900 dark:text-stone-100">
              {isEdit ? '수정 사항을 버릴까요?' : '작성을 취소할까요?'}
            </h2>
            <p id="event-discard-description" className="mt-2 text-sm text-stone-600 dark:text-stone-300">
              {isEdit ? '변경한 내용은 저장되지 않아요.' : '입력한 내용은 저장되지 않아요.'}
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={onConfirmDiscard}
                className="min-h-11 rounded-xl text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                {isEdit ? '수정 취소' : '작성 취소'}
              </button>
              <button
                type="button"
                data-autofocus
                onClick={onCancelDiscard}
                className="min-h-11 rounded-xl bg-accent-700 text-sm font-semibold text-white dark:bg-accent-300 dark:text-stone-950"
              >
                {isEdit ? '계속 수정' : '계속 작성'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
