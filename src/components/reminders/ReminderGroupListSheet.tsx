'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, Lock, Plus, X } from 'lucide-react'
import {
  getReminderGroupMembers,
  getReminderGroupMembersForGroups,
  REMINDER_GROUP_COLORS,
  REMINDER_GROUP_COLOR_NAMES,
  type ReminderGroup,
  type ReminderGroupMember,
  type ReminderGroupListSummary,
  type DeleteReminderGroupResult,
} from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'
import { toDisplayColor } from '@/lib/label-colors'

type View = 'list' | 'detail' | 'new'
type GroupListsState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; lists: ReminderGroupListSummary[] }

type MemberMap = Record<string, ReminderGroupMember[]>

function membershipKey(members: ReminderGroupMember[]) {
  return members.map(({ user_id, role }) => `${user_id}:${role}`).sort().join(',')
}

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
  const listsByGroup = useMemo(() => {
    const map = new Map<string, string[]>()
    if (listState.status === 'ready') {
      for (const list of listState.lists) {
        if (!list.reminder_group_id) continue
        const names = map.get(list.reminder_group_id) ?? []
        names.push(list.name)
        map.set(list.reminder_group_id, names)
      }
    }
    return map
  }, [listState])

  useEffect(() => {
    if (groups.length === 0) return
    let active = true
    getReminderGroupMembersForGroups(groups.map((group) => group.id))
      .then((members) => {
        if (!active) return
        const nextMap: MemberMap = {}
        for (const member of members) {
          if (!nextMap[member.reminder_group_id]) nextMap[member.reminder_group_id] = []
          nextMap[member.reminder_group_id].push(member)
        }
        setMemberMap(nextMap)
      })
      .catch((e) => {
        if (!active) return
        setMemberMap({})
        console.error('[ReminderGroupListSheet] load members failed:', e)
      })
    return () => { active = false }
  }, [groups])

  const getMemberName = (userId: string) =>
    familyMembers.find((member) => member.user_id === userId)?.display_name ?? '?'

  const getInitial = (userId: string) => getMemberName(userId).charAt(0).toUpperCase()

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

            {groups.map((group) => {
              const members = memberMap[group.id] ?? []
              const visibleMembers = members.slice(0, 3)
              const overflow = members.length - visibleMembers.length
              const displayColor = toDisplayColor(group.color)

              return (
                <button
                  key={group.id}
                  onClick={() => handleSelectGroup(group)}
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
                              title={getMemberName(member.user_id)}
                            >
                              {getInitial(member.user_id)}
                            </div>
                          ))}
                          {overflow > 0 && (
                            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-stone-300 text-[10px] font-bold text-stone-600 ring-2 ring-white dark:bg-stone-600 dark:text-stone-300 dark:ring-stone-950">
                              +{overflow}
                            </div>
                          )}
                        </div>
                      )}
                      {listState.status === 'ready' && (
                        <span className="text-sm font-medium tabular-nums text-stone-600 dark:text-stone-300">
                          목록 {listsByGroup.get(group.id)?.length ?? 0}개
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-lg text-stone-300 dark:text-stone-600">›</span>
                </button>
              )
            })}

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
          canDelete={selectedGroup.created_by === currentUserId || Boolean(
            selectedMembers?.some((member) => member.user_id === currentUserId && member.role === 'owner')
          )}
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

interface DetailProps {
  group: ReminderGroup | null
  memberIds: string[] | null
  memberSnapshot?: ReminderGroupMember[] | null
  onMembershipChanged?: (members: ReminderGroupMember[]) => void
  memberLoadError: boolean
  familyMembers: FamilyMember[]
  currentUserId: string
  onBack: () => void
  onCreate?: (name: string, color: string, memberIds: string[]) => Promise<void>
  onSave?: (
    reminderGroupId: string,
    name: string,
    color: string,
    memberIds: string[] | null
  ) => Promise<void>
  canDelete?: boolean
  listRefreshVersion?: number
  listStatus?: GroupListsState['status']
  listNames?: string[]
  onReadGroupLists?: () => Promise<ReminderGroupListSummary[] | null>
  onViewGroupLists?: (groupId: string) => void
  onDelete?: (reminderGroupId: string) => Promise<DeleteReminderGroupResult>
}

function ReminderGroupDetailScreen({
  group,
  memberIds,
  memberSnapshot,
  onMembershipChanged,
  memberLoadError,
  familyMembers,
  currentUserId,
  onBack,
  onCreate,
  onSave,
  onDelete,
  canDelete = false,
  listRefreshVersion,
  listStatus,
  listNames = [],
  onReadGroupLists,
  onViewGroupLists,
}: DetailProps) {
  const [name, setName] = useState(group?.name ?? '')
  const [color, setColor] = useState(group?.color ?? REMINDER_GROUP_COLORS[1])
  const selectableMembers = useMemo(
    () => familyMembers.filter((member) => member.user_id !== currentUserId),
    [familyMembers, currentUserId]
  )
  const [memberSelectionOverride, setMemberSelectionOverride] = useState<Set<string> | null>(null)
  const selectedIds = memberSelectionOverride ?? new Set(
    group ? (memberIds ?? []).filter((id) => id !== currentUserId) : selectableMembers.map((member) => member.user_id)
  )
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmVersion, setConfirmVersion] = useState<number | null>(null)
  const confirmDelete = confirmVersion !== null && confirmVersion === listRefreshVersion
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const detailActiveRef = useRef(false)
  const writePendingRef = useRef(false)
  useLayoutEffect(() => {
    detailActiveRef.current = true
    return () => { detailActiveRef.current = false }
  }, [])

  const membersStillLoading = memberIds === null && !memberLoadError
  const busy = saving || deleting
  const isSaveDisabled = membersStillLoading || busy || !name.trim()
  const membershipDirty = memberSelectionOverride !== null && memberIds !== null &&
    selectableMembers.some((member) => selectedIds.has(member.user_id) !== memberIds.includes(member.user_id))
  const dirty = Boolean(group && (name !== group.name || color !== group.color || membershipDirty))

  const toggleMember = (userId: string) => {
    const next = new Set(selectedIds)
    if (next.has(userId)) next.delete(userId)
    else next.add(userId)
    setMemberSelectionOverride(next)
  }

  const handleSave = async () => {
    if (isSaveDisabled || writePendingRef.current) return

    writePendingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      if (group) {
        let memberIdsToSave: string[] | null = null
        if (membershipDirty && memberSnapshot) {
          const current = await getReminderGroupMembers(group.id)
          if (!detailActiveRef.current) return
          if (membershipKey(current) !== membershipKey(memberSnapshot)) {
            // Preserve name/color inputs, but never submit a stale full membership replacement.
            onMembershipChanged?.(current)
            setMemberSelectionOverride(null)
            setSaveError('저장에 실패했습니다. 다시 시도해주세요.')
            return
          }
          memberIdsToSave = Array.from(selectedIds)
        }
        await onSave?.(group.id, name.trim(), color, memberIdsToSave)
      } else {
        await onCreate?.(name.trim(), color, Array.from(selectedIds))
      }
      if (detailActiveRef.current) onBack()
    } catch (e) {
      console.error('[ReminderGroupDetailScreen] save failed:', e)
      if (detailActiveRef.current) setSaveError('저장에 실패했습니다. 다시 시도해주세요.')
    } finally {
      writePendingRef.current = false
      if (detailActiveRef.current) setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!group || !onDelete || !onReadGroupLists || !canDelete || writePendingRef.current || busy ||
      listStatus !== 'ready' || listNames.length > 0) return
    setDeleteError(null)
    if (!confirmDelete) {
      setConfirmVersion(listRefreshVersion ?? null)
      return
    }

    writePendingRef.current = true
    setDeleting(true)
    setConfirmVersion(null)
    try {
      const lists = await onReadGroupLists()
      if (!detailActiveRef.current || !lists || lists.some((list) => list.reminder_group_id === group.id)) return

      const result = await onDelete(group.id)
      if (!detailActiveRef.current) return
      if (result === 'deleted') {
        onBack()
        return
      }
      const recheckedLists = await onReadGroupLists()
      if (detailActiveRef.current && !recheckedLists?.some((list) => list.reminder_group_id === group.id)) {
        setDeleteError('그룹을 삭제할 수 없어요. 그룹 상태를 다시 확인해 주세요.')
      }
    } catch (e) {
      console.error('[ReminderGroupDetailScreen] delete failed:', e)
      if (detailActiveRef.current) setDeleteError('그룹을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      writePendingRef.current = false
      if (detailActiveRef.current) setDeleting(false)
    }
  }

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden bg-stone-50 dark:bg-stone-950">
      <div className="flex shrink-0 items-center gap-1 bg-stone-50 px-4 koko-fullscreen-list-header dark:bg-stone-950">
        <button
          onClick={onBack}
          aria-label="뒤로"
          disabled={busy}
          className="-ml-2.5 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-stone-500 transition-colors hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800"
        >
          <ChevronLeft size={22} />
        </button>
        <h1 className="truncate text-xl font-bold text-stone-800 dark:text-stone-100">
          {group ? group.name : '새 그룹'}
        </h1>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-safe space-y-4">
        <div className="rounded-2xl border border-stone-100 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-400 dark:text-stone-500">
            기본 정보
          </p>

          <div className="mb-4">
            <label className="mb-1.5 block text-xs text-stone-500 dark:text-stone-400">이름</label>
            <input
              type="text"
              disabled={busy}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="그룹 이름"
              maxLength={30}
              className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm pwa-focus-min text-stone-800 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-accent-400 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
            />
          </div>

          <div>
            <label className="mb-2 block text-xs text-stone-500 dark:text-stone-400">색상</label>
            <div className="flex flex-wrap gap-1">
              {REMINDER_GROUP_COLORS.map((nextColor) => (
                <button
                  key={nextColor}
                  onClick={() => setColor(nextColor)}
                  disabled={busy}
                  aria-pressed={color === nextColor}
                  aria-label={REMINDER_GROUP_COLOR_NAMES[nextColor] ?? nextColor}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full transition-transform"
                >
                  <span
                    className="block h-8 w-8 rounded-full"
                    style={{
                      backgroundColor: toDisplayColor(nextColor),
                      transform: color === nextColor ? 'scale(1.25)' : 'scale(1)',
                      outline: color === nextColor ? `2px solid ${toDisplayColor(nextColor)}` : 'none',
                      outlineOffset: '2px',
                      transition: 'transform 150ms ease-out',
                    }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        {selectableMembers.length > 0 && (
          <div className="rounded-2xl border border-stone-100 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-stone-400 dark:text-stone-500">
              멤버
            </p>

            {membersStillLoading && (
              <div className="flex items-center gap-2 py-2">
                <div className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-accent-300 border-t-accent-500" />
                <p className="text-sm text-stone-400 dark:text-stone-500">멤버 정보를 불러오는 중...</p>
              </div>
            )}

            {memberLoadError && (
              <p className="text-sm text-stone-400 dark:text-stone-500">
                멤버 정보를 불러오지 못했어요. 이번 저장에는 멤버 변경이 반영되지 않습니다.
              </p>
            )}

            {!membersStillLoading && !memberLoadError && (
              <div className="space-y-2">
                {selectableMembers.map((member) => {
                  const selected = selectedIds.has(member.user_id)
                  return (
                    <button
                      key={member.user_id}
                      onClick={() => toggleMember(member.user_id)}
                      disabled={busy}
                      role="checkbox"
                      aria-checked={selected}
                      className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                        selected
                          ? 'border-accent-300 bg-accent-50 dark:border-accent-700 dark:bg-accent-950/30'
                          : 'border-stone-200 bg-stone-50 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:hover:bg-stone-700'
                      }`}
                    >
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                          selected
                            ? 'border-accent-400 bg-accent-400'
                            : 'border-stone-300 dark:border-stone-600'
                        }`}
                      >
                        {selected && <Check size={12} className="text-white" />}
                      </div>
                      <span className="text-sm font-medium text-stone-800 dark:text-stone-100">
                        {member.display_name}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <div>
          {saveError && <p className="mb-2 text-center text-xs text-red-400">{saveError}</p>}
          <button
            onClick={() => void handleSave()}
            disabled={isSaveDisabled}
            className="w-full rounded-2xl bg-accent-400 py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-500 disabled:opacity-40"
          >
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>

        {group && listStatus === 'ready' && listNames.length > 0 && (
          <section className="rounded-2xl border border-stone-100 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
            <h2 className="flex items-start gap-2 text-base font-semibold text-stone-800 dark:text-stone-100">
              {canDelete && <Lock aria-hidden className="mt-0.5 shrink-0 text-stone-600 dark:text-stone-300" size={17} />}
              {canDelete ? '목록이 남아 있어 삭제할 수 없어요' : '이 그룹에 포함된 목록'}
            </h2>
            <p className="mt-2 truncate text-sm font-medium tabular-nums text-stone-800 dark:text-stone-100">
              목록 {listNames.length}개 · {listNames.slice(0, 2).join(', ')}{listNames.length > 2 ? ` 외 ${listNames.length - 2}개` : ''}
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

        {group && listStatus !== 'ready' && (
          <div className="rounded-2xl border border-stone-100 p-4 text-sm text-stone-600 dark:border-stone-800 dark:text-stone-300">
            {listStatus === 'error' ? (
              <button type="button" onClick={() => { setConfirmVersion(null); void onReadGroupLists?.() }} className="min-h-11 font-semibold text-accent-700 dark:text-accent-300">
                목록 수를 확인하지 못했어요. 다시 확인
              </button>
            ) : (
              <p role="status">{deleting ? '그룹을 확인하는 중이에요.' : '목록 수를 확인하는 중이에요.'}</p>
            )}
          </div>
        )}

        {group && canDelete && listStatus === 'ready' && listNames.length === 0 && (
          <div className="rounded-2xl border border-red-100 p-4 dark:border-red-900/40">
            {deleteError && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{deleteError}</p>}
            {confirmDelete ? (
              <>
                <p className="mb-2 text-xs font-semibold text-red-700 dark:text-red-300">그룹 삭제</p>
                <h2 className="mb-3.5 text-base font-semibold text-stone-800 dark:text-stone-100">‘{group.name}’ 그룹을 삭제할까요?</h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmVersion(null)}
                    className="min-h-11 flex-1 rounded-xl bg-stone-100 px-2 text-sm font-semibold text-stone-600 transition-colors hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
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
                onClick={() => void handleDelete()}
                disabled={deleting || saving}
                className="min-h-11 w-full rounded-xl border border-red-200 px-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
              >
                {deleting ? '삭제 중...' : '그룹 삭제'}
              </button>
            )}
          </div>
        )}

      </div>
    </div>
  )
}
