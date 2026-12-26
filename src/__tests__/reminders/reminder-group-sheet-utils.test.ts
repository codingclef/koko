import {
  canDeleteReminderGroup,
  formatGroupListSummaryText,
  getFamilyMemberDisplayName,
  getFamilyMemberInitial,
  groupListNamesByGroupId,
  groupMembersByGroupId,
  isMembershipDirty,
  membershipKey,
} from '@/components/reminders/reminder-group-sheet-utils'
import type { FamilyMember } from '@/lib/calendar'
import type {
  ReminderGroup,
  ReminderGroupListSummary,
  ReminderGroupMember,
} from '@/lib/reminder-lists'

const baseGroup: ReminderGroup = {
  id: 'group-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '집',
  color: '#3b82f6',
  sort_order: 0,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const familyMembers: FamilyMember[] = [
  {
    id: 'm-1',
    family_id: 'fam-1',
    user_id: 'user-1',
    display_name: '나',
    role: 'admin',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'm-2',
    family_id: 'fam-1',
    user_id: 'user-2',
    display_name: 'alice',
    role: 'member',
    created_at: '2026-01-01T00:00:00Z',
  },
]

const members: ReminderGroupMember[] = [
  {
    reminder_group_id: 'group-1',
    user_id: 'user-2',
    role: 'member',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    reminder_group_id: 'group-1',
    user_id: 'user-1',
    role: 'owner',
    created_at: '2026-01-01T00:00:00Z',
  },
]

describe('reminder-group-sheet-utils', () => {
  it('membershipKey는 순서와 무관하게 동일한 키를 생성한다', () => {
    expect(membershipKey(members)).toBe(membershipKey([...members].reverse()))
    expect(membershipKey(members)).toBe('user-1:owner,user-2:member')
  })

  it('groupMembersByGroupId는 그룹 ID별로 멤버를 묶는다', () => {
    const grouped = groupMembersByGroupId([
      ...members,
      {
        reminder_group_id: 'group-2',
        user_id: 'user-1',
        role: 'owner',
        created_at: '2026-01-01T00:00:00Z',
      },
    ])
    expect(grouped['group-1']).toHaveLength(2)
    expect(grouped['group-2']).toHaveLength(1)
  })

  it('groupListNamesByGroupId는 reminder_group_id가 있는 목록만 그룹별로 모은다', () => {
    const summaries: ReminderGroupListSummary[] = [
      { id: 'l-1', reminder_group_id: 'group-1', name: '장보기' },
      { id: 'l-2', reminder_group_id: null, name: '미분류' },
      { id: 'l-3', reminder_group_id: 'group-1', name: '청소' },
    ]
    const map = groupListNamesByGroupId(summaries)
    expect(map.get('group-1')).toEqual(['장보기', '청소'])
    expect(map.size).toBe(1)
  })

  it('가족 멤버 이름과 이니셜을 반환하고 없으면 ?를 반환한다', () => {
    expect(getFamilyMemberDisplayName(familyMembers, 'user-2')).toBe('alice')
    expect(getFamilyMemberInitial(familyMembers, 'user-2')).toBe('A')
    expect(getFamilyMemberDisplayName(familyMembers, 'missing')).toBe('?')
    expect(getFamilyMemberInitial(familyMembers, 'missing')).toBe('?')
  })

  it('canDeleteReminderGroup은 생성자 또는 owner 역할일 때만 true를 반환한다', () => {
    expect(canDeleteReminderGroup(baseGroup, null, 'user-1')).toBe(true)
    expect(canDeleteReminderGroup(baseGroup, members, 'user-2')).toBe(false)
    const promoted: ReminderGroupMember[] = [
      { ...members[0], role: 'owner' },
    ]
    expect(canDeleteReminderGroup(baseGroup, promoted, 'user-2')).toBe(true)
  })

  it('isMembershipDirty는 실제 선택 변경 여부를 판별한다', () => {
    const selectable = [familyMembers[1]]
    expect(isMembershipDirty(null, ['user-1', 'user-2'], selectable, new Set(['user-2']))).toBe(false)
    expect(isMembershipDirty(new Set(['user-2']), ['user-1', 'user-2'], selectable, new Set(['user-2']))).toBe(false)
    expect(isMembershipDirty(new Set(), ['user-1', 'user-2'], selectable, new Set())).toBe(true)
    expect(isMembershipDirty(new Set(), null, selectable, new Set())).toBe(false)
  })

  it('formatGroupListSummaryText는 2개까지 나열하고 초과 시 외 N개를 붙인다', () => {
    expect(formatGroupListSummaryText(['장보기'])).toBe('목록 1개 · 장보기')
    expect(formatGroupListSummaryText(['장보기', '청소'])).toBe('목록 2개 · 장보기, 청소')
    expect(formatGroupListSummaryText(['장보기', '청소', '빨래'])).toBe('목록 3개 · 장보기, 청소 외 1개')
  })
})
