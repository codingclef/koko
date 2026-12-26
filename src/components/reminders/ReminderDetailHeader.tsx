'use client'

import type { RefObject } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import { toDisplayColor } from '@/lib/label-colors'
import type { ReminderGroup, ReminderList } from '@/lib/reminder-lists'

interface ReminderDetailHeaderProps {
  list: ReminderList | null
  groups: ReminderGroup[]
  currentGroup: ReminderGroup | null
  itemsCount: number
  uncheckedCount: number
  itemWritePending: boolean
  groupSaving: boolean
  titleRef: RefObject<HTMLHeadingElement | null>
  onClose: () => void
  onOpenClearConfirm: () => void
  onGroupChange: (nextValue: string) => void
}

export function ReminderDetailHeader({
  list,
  groups,
  currentGroup,
  itemsCount,
  uncheckedCount,
  itemWritePending,
  groupSaving,
  titleRef,
  onClose,
  onOpenClearConfirm,
  onGroupChange,
}: ReminderDetailHeaderProps) {
  const { isOffline } = useOfflineMode()
  return (
    <>
      <div className="flex items-center gap-3 px-4 py-5 border-b border-stone-100 dark:border-stone-800">
        <button
          onClick={onClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-stone-600 dark:text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
          aria-label="목록으로 돌아가기"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 ref={titleRef} tabIndex={-1} className="text-xl font-bold text-stone-800 dark:text-stone-100">
            {list?.name ?? '리마인더'}
          </h2>
          <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
            {uncheckedCount > 0
              ? `${uncheckedCount}개 남음`
              : itemsCount > 0
              ? '모두 완료 🎉'
              : '아이템을 추가해보세요'}
          </p>
        </div>
        {itemsCount > 0 && (
          <button
            type="button"
            onClick={onOpenClearConfirm}
            disabled={itemWritePending || isOffline}
            className="h-10 shrink-0 rounded-xl border border-red-200 px-3 text-sm font-semibold text-red-700 dark:text-red-400 transition-colors hover:bg-red-50 disabled:opacity-40 dark:border-red-900/60 dark:hover:bg-red-950/30"
            aria-label="아이템 비우기"
          >
            비우기
          </button>
        )}
      </div>

      {list && groups.length > 0 && (
        <div className="flex items-center gap-3 border-b border-stone-100 px-4 py-3 dark:border-stone-800">
          <div
            className="h-2.5 w-2.5 shrink-0 rounded-full bg-stone-300 dark:bg-stone-600"
            style={currentGroup ? { backgroundColor: toDisplayColor(currentGroup.color) } : undefined}
          />
          <label
            htmlFor="reminder-list-group"
            className="shrink-0 text-xs font-semibold text-stone-600 dark:text-stone-400"
          >
            그룹
          </label>
          <select
            id="reminder-list-group"
            value={list.reminder_group_id ?? ''}
            disabled={groupSaving || isOffline}
            onChange={(event) => onGroupChange(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-2 text-sm pwa-focus-min font-medium text-stone-700 outline-none transition-colors focus:ring-2 focus:ring-accent-300 disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
          >
            <option value="">가족 전체</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  )
}
