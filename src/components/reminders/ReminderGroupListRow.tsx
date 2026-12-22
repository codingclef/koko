'use client'

import type { ReminderGroup, ReminderGroupMember } from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'
import { toDisplayColor } from '@/lib/label-colors'
import {
  getFamilyMemberDisplayName,
  getFamilyMemberInitial,
} from '@/components/reminders/reminder-group-sheet-utils'

interface ReminderGroupListRowProps {
  group: ReminderGroup
  members: ReminderGroupMember[]
  familyMembers: FamilyMember[]
  listCount: number | null
  onSelect: (group: ReminderGroup) => void
}

export function ReminderGroupListRow({
  group,
  members,
  familyMembers,
  listCount,
  onSelect,
}: ReminderGroupListRowProps) {
  const visibleMembers = members.slice(0, 3)
  const overflow = members.length - visibleMembers.length
  const displayColor = toDisplayColor(group.color)

  return (
    <button
      onClick={() => onSelect(group)}
      className="w-full flex items-center gap-4 rounded-2xl p-3 text-left transition-colors hover:bg-stone-50 dark:hover:bg-stone-900"
    >
      <div
        className="h-16 w-16 shrink-0 rounded-2xl"
        style={{ backgroundColor: displayColor }}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-stone-800 dark:text-stone-100">
          {group.name}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {members.length > 0 && (
            <div className="flex -space-x-1.5">
              {visibleMembers.map((member) => (
                <div
                  key={member.user_id}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold text-white ring-2 ring-white dark:ring-stone-950"
                  style={{ backgroundColor: displayColor }}
                  title={getFamilyMemberDisplayName(familyMembers, member.user_id)}
                >
                  {getFamilyMemberInitial(familyMembers, member.user_id)}
                </div>
              ))}
              {overflow > 0 && (
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-stone-300 text-[10px] font-bold text-stone-600 ring-2 ring-white dark:bg-stone-600 dark:text-stone-300 dark:ring-stone-950">
                  +{overflow}
                </div>
              )}
            </div>
          )}
          {listCount !== null && (
            <span className="text-sm font-medium tabular-nums text-stone-600 dark:text-stone-300">
              목록 {listCount}개
            </span>
          )}
        </div>
      </div>
      <span className="text-lg text-stone-300 dark:text-stone-600">›</span>
    </button>
  )
}
