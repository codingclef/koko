import type {
  ReminderGroup,
  ReminderGroupListSummary,
  ReminderGroupMember,
} from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'

export type GroupListsState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; lists: ReminderGroupListSummary[] }

export type MemberMap = Record<string, ReminderGroupMember[]>

export function membershipKey(members: ReminderGroupMember[]): string {
  return members.map(({ user_id, role }) => `${user_id}:${role}`).sort().join(',')
}

export function groupMembersByGroupId(members: ReminderGroupMember[]): MemberMap {
  const nextMap: MemberMap = {}
  for (const member of members) {
    if (!nextMap[member.reminder_group_id]) nextMap[member.reminder_group_id] = []
    nextMap[member.reminder_group_id].push(member)
  }
  return nextMap
}

export function groupListNamesByGroupId(
  lists: ReminderGroupListSummary[]
): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const list of lists) {
    if (!list.reminder_group_id) continue
    const names = map.get(list.reminder_group_id) ?? []
    names.push(list.name)
    map.set(list.reminder_group_id, names)
  }
  return map
}

export function getFamilyMemberDisplayName(
  familyMembers: FamilyMember[],
  userId: string
): string {
  return familyMembers.find((member) => member.user_id === userId)?.display_name ?? '?'
}

export function getFamilyMemberInitial(
  familyMembers: FamilyMember[],
  userId: string
): string {
  return getFamilyMemberDisplayName(familyMembers, userId).charAt(0).toUpperCase()
}

export function canDeleteReminderGroup(
  group: ReminderGroup,
  selectedMembers: ReminderGroupMember[] | null,
  currentUserId: string
): boolean {
  return (
    group.created_by === currentUserId ||
    Boolean(
      selectedMembers?.some(
        (member) => member.user_id === currentUserId && member.role === 'owner'
      )
    )
  )
}

export function isMembershipDirty(
  memberSelectionOverride: Set<string> | null,
  memberIds: string[] | null,
  selectableMembers: FamilyMember[],
  selectedIds: Set<string>
): boolean {
  return (
    memberSelectionOverride !== null &&
    memberIds !== null &&
    selectableMembers.some(
      (member) => selectedIds.has(member.user_id) !== memberIds.includes(member.user_id)
    )
  )
}

export function formatGroupListSummaryText(listNames: string[]): string {
  const preview = listNames.slice(0, 2).join(', ')
  const suffix = listNames.length > 2 ? ` 외 ${listNames.length - 2}개` : ''
  return `목록 ${listNames.length}개 · ${preview}${suffix}`
}
