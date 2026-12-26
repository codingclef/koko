'use client'

import { ArrowRight, Lock } from 'lucide-react'
import type { ReminderGroup } from '@/lib/reminder-lists'
import {
  formatGroupListSummaryText,
  type GroupListsState,
} from '@/components/reminders/reminder-group-sheet-utils'

interface ReminderGroupDeleteSectionProps {
  group: ReminderGroup
  canDelete: boolean
  listStatus?: GroupListsState['status']
  listNames: string[]
  dirty: boolean
  saving: boolean
  deleting: boolean
  confirmDelete: boolean
  deleteError: string | null
  onViewGroupLists?: (groupId: string) => void
  onRetryReadGroupLists: () => void
  onCancelConfirmDelete: () => void
  onDelete: () => void
}

export function ReminderGroupDeleteSection({
  group,
  canDelete,
  listStatus,
  listNames,
  dirty,
  saving,
  deleting,
  confirmDelete,
  deleteError,
  onViewGroupLists,
  onRetryReadGroupLists,
  onCancelConfirmDelete,
  onDelete,
}: ReminderGroupDeleteSectionProps) {
  return (
    <>
      {listStatus === 'ready' && listNames.length > 0 && (
        <section className="rounded-2xl border border-stone-100 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
          <h2 className="flex items-start gap-2 text-base font-semibold text-stone-800 dark:text-stone-100">
            {canDelete && <Lock aria-hidden className="mt-0.5 shrink-0 text-stone-600 dark:text-stone-300" size={17} />}
            {canDelete ? '목록이 남아 있어 삭제할 수 없어요' : '이 그룹에 포함된 목록'}
          </h2>
          <p className="mt-2 truncate text-sm font-medium tabular-nums text-stone-800 dark:text-stone-100">
            {formatGroupListSummaryText(listNames)}
          </p>
          {canDelete && (
            <p className="mt-2.5 text-sm leading-relaxed text-stone-600 dark:text-stone-300">
              먼저 각 목록에서 ‘그룹’을 변경해 주세요.<br />
              옮기면 목록을 볼 수 있는 사람이 달라질 수 있어요.
            </p>
          )}
          {dirty && (
            <p className="mt-2.5 text-sm text-stone-600 dark:text-stone-300">목록을 보려면 변경사항을 먼저 저장해 주세요.</p>
          )}
          <button
            type="button"
            onClick={() => onViewGroupLists?.(group.id)}
            disabled={dirty || saving || deleting}
            className="mt-3.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-accent-300 bg-accent-50 px-2 text-sm font-semibold text-accent-700 transition-colors hover:bg-accent-100 disabled:opacity-50 dark:border-accent-700 dark:bg-accent-950/30 dark:text-accent-300"
          >
            이 그룹의 목록 보기 <ArrowRight size={16} aria-hidden />
          </button>
        </section>
      )}

      {listStatus !== 'ready' && (
        <div className="rounded-2xl border border-stone-100 p-4 text-sm text-stone-600 dark:border-stone-800 dark:text-stone-300">
          {listStatus === 'error' ? (
            <button type="button" onClick={onRetryReadGroupLists} className="min-h-11 font-semibold text-accent-700 dark:text-accent-300">
              목록 수를 확인하지 못했어요. 다시 확인
            </button>
          ) : (
            <p role="status">{deleting ? '그룹을 확인하는 중이에요.' : '목록 수를 확인하는 중이에요.'}</p>
          )}
        </div>
      )}

      {canDelete && listStatus === 'ready' && listNames.length === 0 && (
        <div className="rounded-2xl border border-red-100 p-4 dark:border-red-900/40">
          {deleteError && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{deleteError}</p>}
          {confirmDelete ? (
            <>
              <p className="mb-2 text-xs font-semibold text-red-700 dark:text-red-300">그룹 삭제</p>
              <h2 className="mb-3.5 text-base font-semibold text-stone-800 dark:text-stone-100">‘{group.name}’ 그룹을 삭제할까요?</h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onCancelConfirmDelete}
                  className="min-h-11 flex-1 rounded-xl bg-stone-100 px-2 text-sm font-semibold text-stone-600 transition-colors hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={deleting || saving}
                  className="min-h-11 flex-1 rounded-xl bg-red-700 px-2 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50"
                >
                  삭제 확인
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting || saving}
              className="min-h-11 w-full rounded-xl border border-red-200 px-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
            >
              {deleting ? '삭제 중...' : '그룹 삭제'}
            </button>
          )}
        </div>
      )}
    </>
  )
}
