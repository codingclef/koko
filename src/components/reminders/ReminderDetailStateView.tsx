'use client'

import { ArrowLeft, ListChecks } from 'lucide-react'
import type { DetailStatus } from './reminder-detail-utils'

interface ReminderDetailStateViewProps {
  status: Exclude<DetailStatus, 'ready'>
  onClose: () => void
  onRetry: () => void
}

export function ReminderDetailStateView({
  status,
  onClose,
  onRetry,
}: ReminderDetailStateViewProps) {
  if (status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
      </div>
    )
  }

  if (status === 'not-found') {
    return (
      <DetailStateShell
        title="목록을 찾을 수 없어요"
        description="삭제되었거나 접근할 수 없는 리마인더예요."
        actionLabel="목록으로 돌아가기"
        onAction={onClose}
      />
    )
  }

  return (
    <DetailStateShell
      title="리마인더를 불러오지 못했어요"
      description="잠시 후 다시 시도해주세요."
      actionLabel="다시 시도"
      onAction={onRetry}
      secondaryLabel="목록으로 돌아가기"
      onSecondaryAction={onClose}
    />
  )
}

interface DetailStateShellProps {
  title: string
  description: string
  actionLabel: string
  onAction: () => void
  secondaryLabel?: string
  onSecondaryAction?: () => void
}

function DetailStateShell({
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
}: DetailStateShellProps) {
  return (
    <div className="max-w-lg mx-auto h-full min-h-0 flex flex-col bg-white dark:bg-stone-950">
      <div className="flex items-center gap-3 px-4 py-5 border-b border-stone-100 dark:border-stone-800">
        <button
          onClick={onSecondaryAction ?? onAction}
          className="p-2 rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          aria-label="목록으로 돌아가기"
        >
          <ArrowLeft size={20} />
        </button>
        <div>
          <h2 className="text-xl font-bold text-stone-800 dark:text-stone-100">리마인더</h2>
          <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">{title}</p>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center">
        <ListChecks size={48} className="mb-4 text-stone-300 dark:text-stone-600" />
        <p className="text-stone-600 dark:text-stone-300 font-medium">{title}</p>
        <p className="text-sm text-stone-600 dark:text-stone-400 mt-2">{description}</p>
        <div className="mt-6 flex gap-2">
          <button
            onClick={onAction}
            className="px-4 py-2.5 rounded-xl bg-accent-400 hover:bg-accent-500 text-white font-semibold text-sm transition-colors"
          >
            {actionLabel}
          </button>
          {secondaryLabel && onSecondaryAction && (
            <button
              onClick={onSecondaryAction}
              className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            >
              {secondaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
