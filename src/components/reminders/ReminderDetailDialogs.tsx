'use client'

import type { RefObject } from 'react'
import { ConfirmationDialog } from '@/components/ConfirmationDialog'
import type { ReminderItem as ReminderItemType } from '@/lib/reminder-lists'

interface ReminderDetailDialogsProps {
  deleteConfirmItem: ReminderItemType | null
  clearConfirmOpen: boolean
  itemsCount: number
  itemWritePending: boolean
  titleRef: RefObject<HTMLHeadingElement | null>
  onCancelDelete: () => void
  onConfirmDelete: () => void
  onCancelClear: () => void
  onConfirmClear: () => void
}

export function ReminderDetailDialogs({
  deleteConfirmItem,
  clearConfirmOpen,
  itemsCount,
  itemWritePending,
  titleRef,
  onCancelDelete,
  onConfirmDelete,
  onCancelClear,
  onConfirmClear,
}: ReminderDetailDialogsProps) {
  return (
    <>
      {deleteConfirmItem && (
        <ConfirmationDialog
          title="아이템 삭제"
          description={<>“{deleteConfirmItem.name}”을(를) 삭제할까요?</>}
          confirmLabel="삭제"
          confirmAriaLabel="삭제 확인"
          layout="detail"
          onCancel={onCancelDelete}
          onConfirm={onConfirmDelete}
          fallbackFocus={() => titleRef.current}
        />
      )}

      {clearConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reminder-items-clear-title"
          className="fixed inset-0 z-[60] flex items-end justify-center p-4 sm:items-center"
        >
          <div className="absolute inset-0 bg-black/40" onClick={onCancelClear} />
          <div className="relative w-full rounded-2xl bg-stone-50 p-6 shadow-xl dark:bg-stone-900 sm:max-w-xs">
            <p id="reminder-items-clear-title" className="mb-1 font-semibold text-stone-800 dark:text-stone-100">
              아이템 비우기
            </p>
            <p className="mb-6 text-sm text-stone-500 dark:text-stone-400">
              이 리마인더의 아이템 {itemsCount}개를 모두 삭제할까요?
            </p>
            <div className="flex gap-3">
              <button
                onClick={onCancelClear}
                className="flex-1 rounded-xl bg-stone-100 py-2.5 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                aria-label="취소"
              >
                취소
              </button>
              <button
                onClick={onConfirmClear}
                disabled={itemWritePending}
                className="flex-1 rounded-xl bg-red-500 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-600 disabled:opacity-50"
                aria-label="아이템 비우기 확인"
              >
                비우기
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
