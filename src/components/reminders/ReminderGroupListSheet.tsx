'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  getReminderGroupMembers,
  getReminderGroupMembersForGroups,
  type ReminderGroup,
  type ReminderGroupMember,
  type ReminderGroupListSummary,
  type DeleteReminderGroupResult,
} from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'
import {
  canDeleteReminderGroup,
  groupListNamesByGroupId,
  groupMembersByGroupId,
  type GroupListsState,
  type MemberMap,
} from '@/components/reminders/reminder-group-sheet-utils'
import { ReminderGroupListRow } from '@/components/reminders/ReminderGroupListRow'
import { ReminderGroupDetailScreen } from '@/components/reminders/ReminderGroupDetailScreen'

type View = 'list' | 'detail' | 'new'

interface Props {
  groups: ReminderGroup[]
  familyMembers: FamilyMember[]
  currentUserId: string
  listRefreshVersion: number
  onReadGroupLists: () => Promise<ReminderGroupListSummary[]>
  onViewGroupLists: (groupId: string) => void
  onClose: () => void
  onCreate: (name: string, color: string, memberIds: string[]) => Promise<void>
  onSave: (
    reminderGroupId: string,
    name: string,
    color: string,
    memberIds: string[] | null
  ) => Promise<void>
  onDelete: (reminderGroupId: string) => Promise<DeleteReminderGroupResult>
}

export function ReminderGroupListSheet({
  groups,
  familyMembers,
  currentUserId,
  listRefreshVersion,
  onReadGroupLists,
  onViewGroupLists,
  onClose,
  onCreate,
  onSave,
  onDelete,
}: Props) {
  const [memberMap, setMemberMap] = useState<MemberMap>({})
  const [view, setView] = useState<View>('list')
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const selectedGroup = groups.find((group) => group.id === selectedGroupId)
  const [selectedMembers, setSelectedMembers] = useState<ReminderGroupMember[] | null>(null)
  const memberIds = useMemo(() => selectedMembers?.map((member) => member.user_id) ?? null, [selectedMembers])
  const [memberLoadError, setMemberLoadError] = useState(false)
  const memberLoadSeqRef = useRef(0)

  const [groupRead, setGroupRead] = useState<{ version: number; state: GroupListsState }>({
    version: listRefreshVersion,
    state: { status: 'loading' },
  })
  const groupReadSeq = useRef(0)
  const readGroupLists = useCallback((): Promise<ReminderGroupListSummary[] | null> => {
    const seq = ++groupReadSeq.current
    return Promise.resolve().then(onReadGroupLists).then((lists) => {
      if (seq !== groupReadSeq.current) return null
      setGroupRead({ version: listRefreshVersion, state: { status: 'ready', lists } })
      return lists
    }, (error: unknown) => {
      if (seq === groupReadSeq.current) {
        console.error('[ReminderGroupListSheet] list read failed:', error)
        setGroupRead({ version: listRefreshVersion, state: { status: 'error' } })
      }
      return null
    })
  }, [listRefreshVersion, onReadGroupLists])

  useEffect(() => {
    void readGroupLists()
    return () => { groupReadSeq.current += 1 }
  }, [readGroupLists])

  const reloadGroupLists = () => {
    setGroupRead({ version: listRefreshVersion, state: { status: 'loading' } })
    return readGroupLists()
  }

  const listState = useMemo<GroupListsState>(() => groupRead.version === listRefreshVersion
    ? groupRead.state
    : { status: 'loading' }, [groupRead, listRefreshVersion])
  const listsByGroup = useMemo(
    () => (listState.status === 'ready' ? groupListNamesByGroupId(listState.lists) : new Map<string, string[]>()),
    [listState]
  )

  useEffect(() => {
    if (groups.length === 0) return
    let active = true
    getReminderGroupMembersForGroups(groups.map((group) => group.id))
      .then((members) => {
        if (!active) return
        setMemberMap(groupMembersByGroupId(members))
      })
      .catch((e) => {
        if (!active) return
        setMemberMap({})
        console.error('[ReminderGroupListSheet] load members failed:', e)
      })
    return () => { active = false }
  }, [groups])

  const handleSelectGroup = (group: ReminderGroup) => {
    setSelectedGroupId(group.id)
    setSelectedMembers(null)
    setMemberLoadError(false)
    setView('detail')

    const seq = ++memberLoadSeqRef.current
    getReminderGroupMembers(group.id)
      .then((members) => {
        if (seq !== memberLoadSeqRef.current) return
        setSelectedMembers(members)
      })
      .catch((e) => {
        if (seq !== memberLoadSeqRef.current) return
        console.error('[ReminderGroupListSheet] getReminderGroupMembers failed:', e)
        setMemberLoadError(true)
      })
  }

  const handleNewGroup = () => {
    memberLoadSeqRef.current += 1
    setSelectedGroupId(null)
    setSelectedMembers(null)
    setMemberLoadError(false)
    setView('new')
  }

  const handleBack = () => {
    setView('list')
    memberLoadSeqRef.current += 1
    setSelectedGroupId(null)
    setSelectedMembers(null)
    setMemberLoadError(false)
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="리마인더 그룹" className="fixed inset-0 z-[70] bg-white dark:bg-stone-950 overflow-hidden">
      {(view === 'list' || (view === 'detail' && !selectedGroup)) && (
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between px-4 koko-fullscreen-list-header">
            <h1 className="text-xl font-bold text-stone-800 dark:text-stone-100">리마인더 그룹</h1>
            <button
              onClick={onClose}
              aria-label="닫기"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:hover:bg-stone-800 dark:hover:text-stone-300"
            >
              <X size={22} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 pb-safe space-y-2">
            <p className="text-xs text-stone-400 dark:text-stone-500 mb-3">
              그룹 ({groups.length})
            </p>
            {listState.status === 'loading' && (
              <p role="status" className="text-xs text-stone-600 dark:text-stone-400">목록 수를 확인하는 중이에요.</p>
            )}
            {listState.status === 'error' && (
              <button onClick={() => void reloadGroupLists()} className="min-h-11 text-sm font-semibold text-accent-700 dark:text-accent-300">
                목록 수를 확인하지 못했어요. 다시 확인
              </button>
            )}

            {groups.map((group) => (
              <ReminderGroupListRow
                key={group.id}
                group={group}
                members={memberMap[group.id] ?? []}
                familyMembers={familyMembers}
                listCount={listState.status === 'ready' ? (listsByGroup.get(group.id)?.length ?? 0) : null}
                onSelect={handleSelectGroup}
              />
            ))}

            <button
              onClick={handleNewGroup}
              className="w-full flex items-center gap-4 rounded-2xl p-3 text-left transition-colors hover:bg-stone-50 dark:hover:bg-stone-900"
            >
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-stone-100 dark:bg-stone-800">
                <Plus size={28} className="text-stone-400 dark:text-stone-500" />
              </div>
              <p className="font-medium text-stone-400 dark:text-stone-500">새로운 그룹 만들기</p>
            </button>
          </div>
        </div>
      )}

      {view === 'detail' && selectedGroup && (
        <ReminderGroupDetailScreen
          key={selectedGroup.id}
          group={selectedGroup}
          memberIds={memberIds}
          memberSnapshot={selectedMembers}
          onMembershipChanged={setSelectedMembers}
          canDelete={canDeleteReminderGroup(selectedGroup, selectedMembers, currentUserId)}
          listRefreshVersion={listRefreshVersion}
          listStatus={listState.status}
          listNames={listsByGroup.get(selectedGroup.id) ?? []}
          onReadGroupLists={reloadGroupLists}
          onViewGroupLists={onViewGroupLists}
          memberLoadError={memberLoadError}
          familyMembers={familyMembers}
          currentUserId={currentUserId}
          onBack={handleBack}
          onSave={onSave}
          onDelete={onDelete}
        />
      )}

      {view === 'new' && (
        <ReminderGroupDetailScreen
          group={null}
          memberIds={[]}
          memberLoadError={false}
          familyMembers={familyMembers}
          currentUserId={currentUserId}
          onBack={handleBack}
          onCreate={onCreate}
        />
      )}
    </div>
  )
}
