'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus, ListChecks, AlertTriangle, ListFilter, Search } from 'lucide-react'
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy } from '@dnd-kit/sortable'
import type { AuthState } from '@/types/tabs'
import {
  getReminderGroups,
  createReminderGroup,
  updateReminderGroup,
  deleteReminderGroup,
  getReminderGroupListSummaries,
  getReminderListsWithPreviews,
  getReminderItems,
  createReminderList,
  deleteReminderList,
  renameReminderList,
  reorderReminderLists,
} from '@/lib/reminder-lists'
import { getFamilyMembers } from '@/lib/calendar'
import { useFamilyMembers } from '@/hooks/useFamilyMembers'
import { ReminderListCard, createReminderRenameDraftStore, type ReminderRenameDraftStore } from '@/components/reminders/ReminderListCard'
import { ReminderDetailView, type ReminderPreviewRead } from '@/components/reminders/ReminderDetailView'
import { CreateReminderListModal } from '@/components/reminders/CreateReminderListModal'
import { ReminderGroupListSheet } from '@/components/reminders/ReminderGroupListSheet'
import { DeletionStatus, type DeletionStatusHandle } from '@/components/reminders/DeletionStatus'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import {
  clearOfflineCache,
  readOfflineReminderLists,
  writeOfflineReminderLists,
} from '@/lib/offline-cache'
import type { DeleteReminderGroupResult, ReminderListWithPreview, ListType, ReminderItem, ReminderGroup } from '@/lib/reminder-lists'
import { toDisplayColor } from '@/lib/label-colors'

type Props = AuthState & { isActive?: boolean; onOpenSearch?: () => void }
type ReminderGroupFilter = 'all' | 'family' | string

function isReminderReadAccessError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  if ('status' in error && (error.status === 401 || error.status === 403)) return true
  return 'code' in error && (
    error.code === '42501' || error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303'
  )
}

function matchesReminderGroupFilter(
  list: ReminderListWithPreview,
  activeGroupId: ReminderGroupFilter
): boolean {
  if (activeGroupId === 'all') return true
  if (activeGroupId === 'family') return list.reminder_group_id === null
  return list.reminder_group_id === activeGroupId
}

export function ReminderTab(props: Props) {
  const scope = props.user && props.familyId ? JSON.stringify([props.user.id, props.familyId]) : null
  return <ScopedReminderTab key={scope ?? 'unscoped'} {...props} />
}

function ScopedReminderTab({ user, familyId, isActive = true, onOpenSearch }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { isOffline, markSynced, enterOfflineFallback } = useOfflineMode()
  const wasOfflineRef = useRef(isOffline)
  // Keep-alive tabs retain list state. A new account/family episode must read it again.
  const [lists, updateLists] = useState<ReminderListWithPreview[]>([])
  const [fetchError, setFetchError] = useState(false)
  const [listsLoaded, setListsLoaded] = useState(false)
  const [groups, setGroups] = useState<ReminderGroup[]>([])
  const groupsRef = useRef(groups)
  const listsRef = useRef(lists)
  const listsLoadedRef = useRef(listsLoaded)
  useEffect(() => {
    groupsRef.current = groups
  }, [groups])
  useEffect(() => {
    listsRef.current = lists
    listsLoadedRef.current = listsLoaded
  }, [lists, listsLoaded])
  const logFamilyMembersError = useCallback((error: unknown) => {
    console.error('[ReminderTab] getFamilyMembers failed:', error)
  }, [])
  const {
    members: familyMembers,
    loadFamilyMembers,
  } = useFamilyMembers(familyId, {
    fetcher: getFamilyMembers,
    onError: logFamilyMembersError,
  })
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [showGroupList, setShowGroupList] = useState(false)
  const deletionStatusRef = useRef<DeletionStatusHandle>(null)
  const [activeGroupId, setActiveGroupId] = useState<ReminderGroupFilter>('all')
  const [listRefreshVersion, setListRefreshVersion] = useState(0)
  const [itemRefreshVersion, setItemRefreshVersion] = useState(0)
  const [renameDrafts] = useState(createReminderRenameDraftStore)
  const listRequestsRef = useRef({
    latest: 0, applied: 0, firstValid: 1, renameReadFloor: 1, deniedThrough: 0, accessGeneration: 0,
    active: false, required: 0,
  })
  const previewEpochsRef = useRef(new Map<string, number>())
  const appliedPreviewsRef = useRef(new Map<string, {
    order: number
    items: ReminderListWithPreview['previewItems']
  }>())
  const previewReadOrderRef = useRef(0)
  const appliedListPreviewOrderRef = useRef(0)
  const nextPreviewReadOrder = useCallback(() => ++previewReadOrderRef.current, [])

  const activeListId = useMemo(() => {
    const raw = searchParams.get('list')?.trim()
    return raw ? raw : null
  }, [searchParams])
  const activeListIdRef = useRef(activeListId)

  const loading = Boolean(familyId) && !listsLoaded && !fetchError
  const groupMap = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
  const visibleLists = useMemo(() => {
    return listsLoaded ? lists.filter((list) => matchesReminderGroupFilter(list, activeGroupId)) : []
  }, [activeGroupId, lists, listsLoaded])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } })
  )

  const readLists = useCallback(() => {
    const requests = listRequestsRef.current
    if (!familyId || !requests.active) return
    const requestId = ++requests.latest
    if (requests.required !== 0) requests.required = requestId
    const previewOrder = nextPreviewReadOrder()
    getReminderListsWithPreviews(familyId)
      .then((nextLists) => {
        if (requestId < Math.max(requests.firstValid, requests.required, requests.renameReadFloor) || requestId <= requests.applied) return
        requests.applied = requestId
        renameDrafts.retain(new Set(nextLists.map((list) => list.id)))
        if (requestId === requests.required) {
          requests.required = 0
          // Do not merge any detail preview that predates the newly authorized list response.
          appliedListPreviewOrderRef.current = nextPreviewReadOrder()
          updateLists(nextLists)
        } else {
          appliedListPreviewOrderRef.current = previewOrder
          const newerPreviews = new Map<string, ReminderListWithPreview['previewItems']>()
          for (const [listId, preview] of appliedPreviewsRef.current) {
            if (preview.order > previewOrder) newerPreviews.set(listId, preview.items)
            else appliedPreviewsRef.current.delete(listId)
          }
          updateLists(nextLists.map((list) => {
            const previewItems = newerPreviews.get(list.id)
            return previewItems ? { ...list, previewItems } : list
          }))
        }
        setFetchError(false)
        setListsLoaded(true)
        if (user?.id) {
          const now = Date.now()
          markSynced(now)
          void writeOfflineReminderLists(user.id, familyId, { lists: nextLists, groups: groupsRef.current }, now)
        }
      })
      .catch((e) => {
        if (!requests.active || requestId < requests.firstValid) return
        if (isReminderReadAccessError(e)) {
          // A later request being started is not proof of renewed permission.
          // A newer accepted read is proof; repeats from the prior refused window are redundant.
          if (requestId <= Math.max(requests.applied, requests.deniedThrough)) return
          requests.deniedThrough = requests.latest
          requests.accessGeneration += 1
          requests.required = requests.latest + 1
          renameDrafts.clear()
          appliedPreviewsRef.current.clear()
          setListsLoaded(false)
          setFetchError(true)
          void clearOfflineCache().catch(() => {})
          return
        }
        if (requestId < requests.renameReadFloor || requestId <= requests.deniedThrough || requestId !== requests.latest) return
        if (user?.id) {
          void readOfflineReminderLists(user.id, familyId).then((snapshot) => {
            if (!requests.active || requestId < requests.firstValid || requestId !== requests.latest) return
            if (snapshot) {
              requests.applied = requestId
              requests.required = 0
              updateLists(snapshot.lists)
              setGroups(snapshot.groups)
              setFetchError(false)
              setListsLoaded(true)
              enterOfflineFallback(snapshot.savedAt)
              return
            }
            console.error('[ReminderTab] getReminderListsWithPreviews failed:', e)
            if (requests.required !== 0 || requests.applied < requests.firstValid) setFetchError(true)
          })
          return
        }
        console.error('[ReminderTab] getReminderListsWithPreviews failed:', e)
        if (requests.required !== 0 || requests.applied < requests.firstValid) setFetchError(true)
      })
  }, [enterOfflineFallback, familyId, markSynced, nextPreviewReadOrder, renameDrafts, user])

  const refresh = useCallback((requireFresh = false) => {
    const requests = listRequestsRef.current
    if (!familyId || !requests.active) return
    if (requireFresh || requests.required !== 0) {
      // A new authorization boundary must never fall back to a previous request or snapshot.
      requests.required = requests.latest + 1
      setListsLoaded(false)
      setFetchError(false)
      appliedPreviewsRef.current.clear()
    }
    readLists()
  }, [familyId, readLists])

  const scopeActiveRef = useRef(false)
  useLayoutEffect(() => {
    scopeActiveRef.current = true
    return () => {
      scopeActiveRef.current = false
      renameDrafts.clear()
    }
  }, [renameDrafts])
  const groupRequestRef = useRef(0)
  const refreshGroups = useCallback((forceMembers = false) => {
    if (!familyId) return Promise.resolve()
    const request = ++groupRequestRef.current
    return Promise.allSettled([
      getReminderGroups(familyId),
      loadFamilyMembers({ force: forceMembers, silent: true }),
    ])
      .then(([groupsResult]) => {
        if (request !== groupRequestRef.current) return
        if (groupsResult.status === 'fulfilled') {
          setGroups(groupsResult.value)
          if (user?.id && listsLoadedRef.current) {
            void writeOfflineReminderLists(user.id, familyId, {
              lists: listsRef.current,
              groups: groupsResult.value,
            })
          }
        } else {
          if (isReminderReadAccessError(groupsResult.reason)) {
            setGroups([])
          }
          console.error('[ReminderTab] getReminderGroups failed:', groupsResult.reason)
        }
      })
  }, [familyId, loadFamilyMembers, user])

  const refreshReminderData = useCallback(() => {
    setListRefreshVersion((version) => version + 1)
    refresh(showGroupList || activeGroupId !== 'all')
    void refreshGroups(true)
  }, [activeGroupId, refresh, refreshGroups, showGroupList])

  const broadcast = useRealtimeSync(
    familyId ? `family_lists_${familyId}` : null,
    refreshReminderData
  )

  useEffect(() => {
    const requests = listRequestsRef.current
    const previewEpochs = previewEpochsRef.current
    const appliedPreviews = appliedPreviewsRef.current
    requests.active = true
    readLists()
    return () => {
      requests.active = false
      requests.required = 0
      requests.firstValid = requests.latest + 1
      previewEpochs.clear()
      appliedPreviews.clear()
    }
  }, [readLists])

  useEffect(() => {
    void refreshGroups()
    return () => { groupRequestRef.current += 1 }
  }, [refreshGroups])

  const handleCreate = async (
    name: string,
    type: ListType,
    reminderGroupId: string | null
  ): Promise<boolean> => {
    if (!familyId || !user || isOffline) return false

    setMutationError(null)
    const optimisticList: ReminderListWithPreview = {
      id: crypto.randomUUID(),
      family_id: familyId,
      created_by: user.id,
      name,
      reminder_group_id: reminderGroupId,
      type,
      sort_order: 0,
      created_at: new Date().toISOString(),
      previewItems: [],
    }
    updateLists((prev) => [optimisticList, ...prev])

    try {
      const realList = await createReminderList(familyId, user.id, name, type, reminderGroupId)
      updateLists((prev) => prev.map((l) => l.id === optimisticList.id ? { ...realList, previewItems: [] } : l))
      setShowModal(false)
      broadcast()
      return true
    } catch (e) {
      console.error('[ReminderTab] createReminderList failed:', e)
      updateLists((prev) => prev.filter((l) => l.id !== optimisticList.id))
      setMutationError('목록을 저장하지 못했어요')
      return false
    }
  }

  const handleDelete = async (listId: string) => {
    if (!familyId || isOffline) return
    const currentStatus = deletionStatusRef.current
    setMutationError(null)
    const previousLists = lists
    updateLists((prev) => prev.filter((l) => l.id !== listId))

    try {
      const deleted = await deleteReminderList(familyId, listId)
      if (!scopeActiveRef.current) return
      if (!deleted) {
        // Zero matches are not a deletion, and old rows may no longer be readable.
        refresh(true)
        return
      }
      broadcast()
      if (currentStatus === deletionStatusRef.current) currentStatus?.announce('목록을 삭제했어요')
    } catch (e) {
      console.error('[ReminderTab] deleteReminderList failed:', e)
      updateLists(previousLists)
      setMutationError('목록을 삭제하지 못했어요')
    }
  }

  const handleRename = async (listId: string, name: string): Promise<boolean> => {
    const requests = listRequestsRef.current
    if (!familyId || !scopeActiveRef.current || requests.required !== 0 || isOffline) return false
    const accessGeneration = requests.accessGeneration
    setMutationError(null)

    try {
      const confirmed = await renameReminderList(familyId, listId, name)
      if (!confirmed || !scopeActiveRef.current || requests.accessGeneration !== accessGeneration) return false
      // A GET started before this acknowledgement can still contain the old name.
      // Keep this separate from the mandatory authorization/initial snapshot floor.
      requests.renameReadFloor = requests.latest + 1
      updateLists((prev) => prev.map((l) => l.id === listId ? { ...l, name } : l))
      refresh()
      broadcast()
      return true
    } catch {
      // Source of failure is not necessarily before the write. Preserve the editor; no automatic replay.
      return false
    }
  }

  const handleListGroupChange = useCallback((listId: string, reminderGroupId: string | null) => {
    updateLists((prev) => {
      if (!prev.some((list) => list.id === listId)) return prev
      return prev.map((list) => list.id === listId ? { ...list, reminder_group_id: reminderGroupId } : list)
    })
  }, [updateLists])

  const handleGroupCreate = async (
    name: string,
    color: string,
    memberIds: string[]
  ): Promise<void> => {
    if (!familyId || !user) return
    setMutationError(null)
    await createReminderGroup(familyId, user.id, name, color, memberIds)
    await refreshGroups()
    broadcast()
  }

  const handleGroupSave = async (
    reminderGroupId: string,
    name: string,
    color: string,
    memberIds: string[] | null
  ): Promise<void> => {
    if (!user || !scopeActiveRef.current) return
    setMutationError(null)
    await updateReminderGroup(reminderGroupId, user.id, { name, color }, memberIds)
    if (!scopeActiveRef.current) return
    await refreshGroups()
    if (scopeActiveRef.current) broadcast()
  }

  const readGroupLists = useCallback(() => {
    if (!familyId || !user?.id) return Promise.reject(new Error('No active reminder scope'))
    return getReminderGroupListSummaries(familyId)
  }, [familyId, user?.id])

  const handleGroupDelete = async (reminderGroupId: string): Promise<DeleteReminderGroupResult> => {
    if (!familyId || !user || !scopeActiveRef.current || isOffline) return 'unavailable'
    setMutationError(null)
    const result = await deleteReminderGroup(familyId, reminderGroupId)
    if (result === 'deleted' && scopeActiveRef.current) {
      await refreshGroups()
      if (scopeActiveRef.current) broadcast()
    }
    return result
  }

  const handleDragEnd = async (event: DragEndEvent) => {
    if (isOffline) return
    const { active, over } = event
    if (!over || active.id === over.id) return

    setMutationError(null)
    const oldIndex = visibleLists.findIndex((l) => l.id === active.id)
    const newIndex = visibleLists.findIndex((l) => l.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return

    const reorderedVisibleLists = arrayMove(visibleLists, oldIndex, newIndex)
    let visibleIndex = 0
    const reordered = lists
      .map((list) => {
        if (!matchesReminderGroupFilter(list, activeGroupId)) {
          return list
        }
        const nextVisibleList = reorderedVisibleLists[visibleIndex]
        visibleIndex += 1
        return nextVisibleList
      })
      .map((l, i) => ({ ...l, sort_order: i }))
    updateLists(reordered)

    try {
      await reorderReminderLists(reordered.map(({ id, sort_order }) => ({ id, sort_order })))
      broadcast()
    } catch (e) {
      console.error('[ReminderTab] reorderReminderLists failed:', e)
      updateLists(lists)
      setMutationError('목록 순서를 저장하지 못했어요')
    }
  }

  const buildReminderHref = useCallback((listId?: string | null) => {
    const params = new URLSearchParams()
    params.set('tab', 'reminders')
    if (listId) {
      params.set('list', listId)
    }
    return `/calendar?${params.toString()}`
  }, [])

  const openReminderDetail = useCallback(
    (listId: string) => {
      router.push(buildReminderHref(listId), { scroll: false })
    },
    [buildReminderHref, router]
  )

  const closeReminderDetail = useCallback(() => {
    router.replace(buildReminderHref(), { scroll: false })
  }, [buildReminderHref, router])

  const handlePreviewItemsChange = useCallback((listId: string, items: ReminderItem[], order = nextPreviewReadOrder()) => {
    if (listRequestsRef.current.required !== 0 || order <= appliedListPreviewOrderRef.current || order <= (appliedPreviewsRef.current.get(listId)?.order ?? 0)) return
    const previewItems = items
      .map(({ id, name, is_checked, sort_order }) => ({ id, name, is_checked, sort_order }))
      .sort((a, b) => a.sort_order - b.sort_order)
    appliedPreviewsRef.current.set(listId, { order, items: previewItems })
    updateLists((prev) => {
      if (!prev.some((list) => list.id === listId)) return prev
      return prev.map((list) => list.id === listId ? { ...list, previewItems } : list)
    })
  }, [nextPreviewReadOrder, updateLists])

  const refreshClosedPreview = useCallback((listId: string, pendingRead?: ReminderPreviewRead) => {
    const requests = listRequestsRef.current
    if (!requests.active || requests.required !== 0) return
    if (!pendingRead && activeListIdRef.current === listId) {
      setItemRefreshVersion((version) => version + 1)
      return
    }
    const firstValid = requests.firstValid
    const epochs = previewEpochsRef.current
    const epoch = epochs.get(listId)
    const read = pendingRead ?? { order: nextPreviewReadOrder(), items: getReminderItems(listId) }
    read.items
      .then((items) => {
        if (!requests.active || requests.firstValid !== firstValid || epochs.get(listId) !== epoch) return
        handlePreviewItemsChange(listId, items, read.order)
      })
      .catch((error) => console.error('[ReminderTab] getReminderItems failed:', error))
  }, [handlePreviewItemsChange, nextPreviewReadOrder])

  useEffect(() => {
    activeListIdRef.current = activeListId
    if (activeListId) {
      const epochs = previewEpochsRef.current
      epochs.set(activeListId, (epochs.get(activeListId) ?? 0) + 1)
    }
  }, [activeListId])

  useEffect(() => {
    const wasOffline = wasOfflineRef.current
    wasOfflineRef.current = isOffline
    if (!wasOffline || isOffline || !familyId) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      refresh(true)
      void refreshGroups(true)
    })
    return () => {
      cancelled = true
    }
  }, [familyId, isOffline, refresh, refreshGroups])

  return (
    <div data-testid="reminder-tab-container" className="min-h-full px-4 pt-2 pb-24">
      <div inert={showGroupList}>
        <ReminderListView
          loading={loading}
          isOffline={isOffline}
          lists={listsLoaded ? lists : []}
          visibleLists={visibleLists}
          fetchError={fetchError}
          mutationError={mutationError}
          renameDrafts={renameDrafts}
          groups={groups}
          groupMap={groupMap}
          groupCount={groups.length}
          activeGroupId={activeGroupId}
          sensors={sensors}
          onOpenSearch={onOpenSearch}
          onGroupManageClick={() => { if (!isOffline) setShowGroupList(true) }}
          onGroupFilterChange={(groupId) => {
            setActiveGroupId(groupId)
            // Refresh non-default filters; selecting another filter cannot bypass a failed read.
            if (!isOffline && (groupId !== 'all' || listRequestsRef.current.required !== 0)) refresh(true)
          }}
          onRetry={() => refresh(true)}
          onCreateClick={() => { if (!isOffline) setShowModal(true) }}
          onDelete={handleDelete}
          onRename={handleRename}
          onDragEnd={handleDragEnd}
          onOpen={openReminderDetail}
        />
      </div>

      {isActive && !activeListId && !showGroupList && !showModal && (
        <DeletionStatus ref={deletionStatusRef} position="tab" />
      )}

      {showModal && (
        <CreateReminderListModal groups={groups} onClose={() => setShowModal(false)} onCreate={handleCreate} />
      )}

      {showGroupList && user && familyId && (
        <ReminderGroupListSheet
          groups={groups}
          familyMembers={familyMembers}
          currentUserId={user.id}
          listRefreshVersion={listRefreshVersion}
          onReadGroupLists={readGroupLists}
          onViewGroupLists={(groupId) => {
            if (!groupMap.has(groupId)) return
            setActiveGroupId(groupId)
            setShowGroupList(false)
            refresh(true)
          }}
          onClose={() => setShowGroupList(false)}
          onCreate={handleGroupCreate}
          onSave={handleGroupSave}
          onDelete={handleGroupDelete}
        />
      )}

      {user && activeListId && (
        <ReminderDetailView
          key={activeListId}
          listId={activeListId}
          familyId={familyId}
          isActive={isActive}
          user={user}
          groups={groups}
          onClose={closeReminderDetail}
          listRefreshVersion={listRefreshVersion}
          itemRefreshVersion={itemRefreshVersion}
          onListSaved={broadcast}
          nextPreviewReadOrder={nextPreviewReadOrder}
          onItemsSettledAfterClose={refreshClosedPreview}
          onListGroupChange={handleListGroupChange}
          onPreviewItemsChange={handlePreviewItemsChange}
        />
      )}
    </div>
  )
}

interface ReminderListViewProps {
  loading: boolean
  isOffline?: boolean
  lists: ReminderListWithPreview[]
  visibleLists: ReminderListWithPreview[]
  fetchError: boolean
  mutationError: string | null
  renameDrafts: ReminderRenameDraftStore
  groups: ReminderGroup[]
  groupMap: Map<string, ReminderGroup>
  groupCount: number
  activeGroupId: ReminderGroupFilter
  sensors: ReturnType<typeof useSensors>
  onOpenSearch?: () => void
  onGroupManageClick: () => void
  onRetry: () => void
  onGroupFilterChange: (groupId: ReminderGroupFilter) => void
  onCreateClick: () => void
  onDelete: (listId: string) => void
  onRename: (listId: string, name: string) => Promise<boolean>
  onDragEnd: (event: DragEndEvent) => void
  onOpen: (listId: string) => void
}

function ReminderListView({
  loading,
  isOffline = false,
  lists,
  visibleLists,
  fetchError,
  mutationError,
  renameDrafts,
  groups,
  groupMap,
  groupCount,
  activeGroupId,
  sensors,
  onOpenSearch,
  onGroupManageClick,
  onRetry,
  onGroupFilterChange,
  onCreateClick,
  onDelete,
  onRename,
  onDragEnd,
  onOpen,
}: ReminderListViewProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  return (
    <>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold text-stone-800 dark:text-stone-100 koko-home-header-clearance">리마인더</h1>
          {(loading || lists.length > 0) && (
            <p className="mt-0.5 text-sm text-stone-600 dark:text-stone-400">
              {loading ? '목록을 불러오는 중이에요' : `${lists.length}개의 목록`}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              disabled={isOffline}
              className="w-11 h-11 flex items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-800 disabled:opacity-40 dark:text-stone-400 dark:hover:bg-stone-900 dark:hover:text-stone-200 koko-home-header-clearance"
              aria-label="검색"
            >
              <Search size={19} aria-hidden="true" />
            </button>
          )}
          <button
            onClick={onGroupManageClick}
            disabled={isOffline}
            className="w-11 h-11 flex items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-800 disabled:opacity-40 dark:text-stone-400 dark:hover:bg-stone-900 dark:hover:text-stone-200 koko-home-header-clearance"
            aria-label="리마인더 그룹 관리"
          >
            <ListFilter size={19} />
            {groupCount > 0 && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent-400" />
            )}
          </button>
          <button
            onClick={onCreateClick}
            disabled={loading || isOffline}
            className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-700 text-white transition-colors disabled:opacity-40 dark:bg-accent-300 dark:text-stone-950 koko-home-header-clearance"
            aria-label="새 리마인더 추가"
          >
            <Plus size={20} />
          </button>
        </div>
      </div>

      {groups.length > 0 && (
        <div className="mb-5 -mx-1 overflow-x-auto px-1 pb-1">
          <div className="flex min-w-max gap-2">
            <button
              type="button"
              aria-pressed={activeGroupId === 'all'}
              onClick={() => onGroupFilterChange('all')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeGroupId === 'all'
                  ? 'border-accent-600 bg-accent-50 text-accent-700 dark:border-accent-400 dark:bg-accent-950/60 dark:text-accent-300'
                  : 'border-stone-200 text-stone-500 hover:border-stone-300 dark:border-stone-700 dark:text-stone-400'
              }`}
            >
              전체
            </button>
            <button
              type="button"
              aria-pressed={activeGroupId === 'family'}
              onClick={() => onGroupFilterChange('family')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeGroupId === 'family'
                  ? 'border-accent-600 bg-accent-50 text-accent-700 dark:border-accent-400 dark:bg-accent-950/60 dark:text-accent-300'
                  : 'border-stone-200 text-stone-500 hover:border-stone-300 dark:border-stone-700 dark:text-stone-400'
              }`}
            >
              가족 전체
            </button>
            {groups.map((group) => {
              const selected = activeGroupId === group.id
              const displayColor = toDisplayColor(group.color)
              return (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onGroupFilterChange(group.id)}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    selected
                      ? 'border-accent-600 bg-accent-50 text-accent-700 dark:border-accent-400 dark:bg-accent-950/60 dark:text-accent-300'
                      : 'border-stone-200 text-stone-500 hover:border-stone-300 dark:border-stone-700 dark:text-stone-400'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: displayColor }}
                  />
                  {group.name}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {mutationError && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-500 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
          {mutationError}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-24" role="status" aria-label="리마인더 불러오는 중">
          <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
        </div>
      ) : fetchError ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <AlertTriangle size={40} className="text-stone-300 dark:text-stone-600 mb-4" />
          <p className="text-stone-800 dark:text-stone-100 font-medium">목록을 불러오지 못했어요</p>
          <button type="button" onClick={onRetry} className="mt-1 min-h-11 px-3 text-sm font-semibold text-accent-700 dark:text-accent-300">다시 시도</button>
        </div>
      ) : lists.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <ListChecks size={40} className="text-stone-300 dark:text-stone-600 mb-4" />
          <p className="text-stone-800 dark:text-stone-100 font-medium">아직 리마인더가 없어요</p>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">오른쪽 위 + 버튼으로 목록을 만들어보세요.</p>
        </div>
      ) : visibleLists.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <ListChecks size={40} className="text-stone-300 dark:text-stone-600 mb-4" />
          <p className="text-stone-800 dark:text-stone-100 font-medium">이 그룹에는 리마인더가 없어요</p>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">새 리마인더를 추가해보세요</p>
        </div>
      ) : (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <SortableContext items={visibleLists.map((list) => list.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {visibleLists.map((list) => (
                <ReminderListCard
                  key={list.id}
                  list={list}
                  group={list.reminder_group_id ? groupMap.get(list.reminder_group_id) : null}
                  previewItems={list.previewItems}
                  onDelete={onDelete}
                  onRename={onRename}
                  renameDrafts={renameDrafts}
                  onOpen={onOpen}
                  fallbackFocus={() => headingRef.current}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </>
  )
}
