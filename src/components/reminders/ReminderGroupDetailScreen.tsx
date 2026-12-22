'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft } from 'lucide-react'
import {
  getReminderGroupMembers,
  REMINDER_GROUP_COLORS,
  REMINDER_GROUP_COLOR_NAMES,
  type ReminderGroup,
  type ReminderGroupMember,
  type ReminderGroupListSummary,
  type DeleteReminderGroupResult,
} from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'
import { toDisplayColor } from '@/lib/label-colors'
import {
  isMembershipDirty,
  membershipKey,
  type GroupListsState,
} from '@/components/reminders/reminder-group-sheet-utils'
import { ReminderGroupDeleteSection } from '@/components/reminders/ReminderGroupDeleteSection'

export interface ReminderGroupDetailScreenProps {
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

export function ReminderGroupDetailScreen({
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
}: ReminderGroupDetailScreenProps) {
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
  const membershipDirty = isMembershipDirty(
    memberSelectionOverride,
    memberIds,
    selectableMembers,
    selectedIds
  )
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

        {group && (
          <ReminderGroupDeleteSection
            group={group}
            canDelete={canDelete}
            listStatus={listStatus}
            listNames={listNames}
            dirty={dirty}
            saving={saving}
            deleting={deleting}
            confirmDelete={confirmDelete}
            deleteError={deleteError}
            onViewGroupLists={onViewGroupLists}
            onRetryReadGroupLists={() => {
              setConfirmVersion(null)
              void onReadGroupLists?.()
            }}
            onCancelConfirmDelete={() => setConfirmVersion(null)}
            onDelete={() => void handleDelete()}
          />
        )}
      </div>
    </div>
  )
}
