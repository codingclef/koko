'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus, ListChecks, AlertTriangle, ListFilter } from 'lucide-react'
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
import { getFamilyMembers, type FamilyMember } from '@/lib/calendar'
import { ReminderListCard } from '@/components/reminders/ReminderListCard'
import { ReminderDetailView, type ReminderPreviewRead } from '@/components/reminders/ReminderDetailView'
import { CreateReminderListModal } from '@/components/reminders/CreateReminderListModal'
import { ReminderGroupListSheet } from '@/components/reminders/ReminderGroupListSheet'
import { DeletionStatus, type DeletionStatusHandle } from '@/components/reminders/DeletionStatus'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import type { DeleteReminderGroupResult, ReminderListWithPreview, ListType, ReminderItem, ReminderGroup } from '@/lib/reminder-lists'
import { toDisplayColor } from '@/lib/label-colors'

type Props = AuthState & { isActive?: boolean }
type ReminderGroupFilter = 'all' | 'family' | string
type OrderStatus = 'partial' | 'unknown' | null
type ListReorder = {
  phase: 'writing' | 'committing' | 'reconciling' | 'unknown'
  refreshQueued: boolean
  readId: number
  readDeadline: number | null
  needsReadRetry: boolean
  writeDeadline: number
  writePending: boolean
  writeTimer?: ReturnType<typeof setTimeout>
}

const REORDER_READ_TIMEOUT = Symbol('reorder-read-timeout')
const REORDER_READ_CANCELLED = Symbol('reorder-read-cancelled')
const REORDER_READ_DEADLINE_MS = 8_000
const REORDER_WRITE_WARNING_MS = 10_000

function boundedReorderRead(
  familyId: string,
  remaining: number,
) {
  const controller = new AbortController()
  let stop!: (reason: symbol) => void
  const limit = new Promise<never>((_resolve, reject) => { stop = reject })
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancelWith = (reason: symbol) => {
    clearTimeout(timer)
    stop(reason)
    controller.abort()
  }
  if (remaining <= 0) {
    cancelWith(REORDER_READ_TIMEOUT)
    return { result: limit, cancel: () => undefined }
  }
  timer = setTimeout(() => cancelWith(REORDER_READ_TIMEOUT), remaining)
  const result = Promise.race([
    limit,
    Promise.resolve().then(() => getReminderListsWithPreviews(familyId, controller.signal)),
  ]).finally(() => clearTimeout(timer))
  return { result, cancel: () => cancelWith(REORDER_READ_CANCELLED) }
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

function ScopedReminderTab({ user, familyId, isActive = true }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Keep-alive tabs retain list state. A new account/family episode must read it again.
  const [lists, updateLists] = useState<ReminderListWithPreview[]>([])
  const [fetchError, setFetchError] = useState(false)
  const [listsLoaded, setListsLoaded] = useState(false)
  const [groups, setGroups] = useState<ReminderGroup[]>([])
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([])
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [showGroupList, setShowGroupList] = useState(false)
  const deletionStatusRef = useRef<DeletionStatusHandle>(null)
  const [activeGroupId, setActiveGroupId] = useState<ReminderGroupFilter>('all')
  const [listRefreshVersion, setListRefreshVersion] = useState(0)
  const [itemRefreshVersion, setItemRefreshVersion] = useState(0)
  const listRequestsRef = useRef({ latest: 0, applied: 0, firstValid: 1, active: false, required: 0 })
  const listReorderRef = useRef<ListReorder | null>(null)
  const listVisibleRef = useRef(isActive)
  const [reorderCommit, setReorderCommit] = useState<{ reorder: ListReorder; readId?: number } | null>(null)
  const reorderReadRef = useRef<{ cancel: () => void } | null>(null)
  const [reorderReadTimedOut, setReorderReadTimedOut] = useState(false)
  const [orderStatus, setOrderStatus] = useState<OrderStatus>(null)
  const cancelReorderRead = useCallback(() => {
    const pending = reorderReadRef.current
    reorderReadRef.current = null
    pending?.cancel()
  }, [])
  const clearReorderWriteTimer = useCallback((reorder: ListReorder) => {
    clearTimeout(reorder.writeTimer)
    reorder.writeTimer = undefined
  }, [])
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

  const readLists = useCallback((supersedeReorderRead = false) => {
    const requests = listRequestsRef.current
    if (!familyId || !requests.active) return
    const reorder = listReorderRef.current
    if (reorder?.phase === 'writing' || reorder?.phase === 'committing') {
      reorder.refreshQueued = true
      return
    }
    if (reorder && (!listVisibleRef.current || reorder.needsReadRetry)) return
    if (reorder && reorderReadRef.current && !supersedeReorderRead) return

    const requestId = ++requests.latest
    if (requests.required !== 0) requests.required = requestId
    if (reorder) reorder.readId = requestId
    const currentForReorder = () => {
      const current = listReorderRef.current
      return !current || (
        current === reorder && (current.phase === 'reconciling' || current.phase === 'unknown') &&
        current.readId === requestId && listVisibleRef.current
      )
    }
    const previewOrder = nextPreviewReadOrder()
    let bounded: ReturnType<typeof boundedReorderRead> | undefined
    if (reorder) {
      cancelReorderRead()
      const now = performance.now()
      reorder.readDeadline ??= now + REORDER_READ_DEADLINE_MS
      bounded = boundedReorderRead(familyId, reorder.readDeadline - now)
      reorderReadRef.current = bounded
    }
    const result = bounded ? bounded.result : getReminderListsWithPreviews(familyId)
    result.then((nextLists) => {
        if (!requests.active || !currentForReorder() ||
          requestId < Math.max(requests.firstValid, requests.required) || requestId <= requests.applied) return
        requests.applied = requestId
        if (requestId === requests.required) {
          // A reorder response is staged; only the matching visible React commit clears freshness.
          if (!reorder) requests.required = 0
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
        if (reorder) setReorderCommit({ reorder, readId: requestId })
      })
      .catch((e) => {
        if (e === REORDER_READ_CANCELLED || !requests.active || !currentForReorder() ||
          requestId < requests.firstValid || requestId !== requests.latest) return
        if (reorder) {
          reorder.needsReadRetry = true
          reorder.readId = 0
          requests.firstValid = Math.max(requests.firstValid, requestId + 1)
          requests.required = Math.max(requests.required, requestId + 1)
          setReorderReadTimedOut(e === REORDER_READ_TIMEOUT)
          setListsLoaded(false)
          setFetchError(true)
        }
        if (e !== REORDER_READ_TIMEOUT) console.error('[ReminderTab] getReminderListsWithPreviews failed:', e)
        if (!reorder && (requests.required !== 0 || requests.applied < requests.firstValid)) setFetchError(true)
      })
      .finally(() => {
        if (bounded && reorderReadRef.current === bounded) reorderReadRef.current = null
      })
  }, [cancelReorderRead, familyId, nextPreviewReadOrder])

  const refresh = useCallback((requireFresh = false, retryOrderRead = false) => {
    const requests = listRequestsRef.current
    if (!familyId || !requests.active) return
    const reorder = listReorderRef.current
    if (reorder && retryOrderRead) {
      if (!listVisibleRef.current || reorderReadRef.current) return
      if (reorder.needsReadRetry) {
        reorder.needsReadRetry = false
        reorder.readDeadline = null
        setReorderReadTimedOut(false)
      }
    }
    if (reorder?.needsReadRetry) return
    if (reorderReadRef.current && !requireFresh) return
    if (requireFresh || requests.required !== 0) {
      // A new authorization boundary must never fall back to a previous request or snapshot.
      requests.required = requests.latest + 1
      setListsLoaded(false)
      setFetchError(false)
      appliedPreviewsRef.current.clear()
    }
    readLists(requireFresh)
  }, [familyId, readLists])

  const markOrderUnknown = useCallback((reorder: ListReorder) => {
    if (listReorderRef.current !== reorder) return
    cancelReorderRead()
    reorder.phase = 'unknown'
    reorder.readId = 0
    reorder.readDeadline = null
    reorder.needsReadRetry = true
    const requests = listRequestsRef.current
    requests.required = requests.latest + 1
    requests.firstValid = Math.max(requests.firstValid, requests.required)
    setOrderStatus('unknown')
    setReorderReadTimedOut(false)
    setListsLoaded(false)
    setFetchError(true)
  }, [cancelReorderRead])

  const armOrderWriteWarning = useCallback((reorder: ListReorder) => {
    clearReorderWriteTimer(reorder)
    if (!reorder.writePending || reorder.phase !== 'writing' || !listVisibleRef.current) return
    const warn = () => {
      if (listReorderRef.current === reorder && reorder.writePending && listVisibleRef.current) {
        // This is a UI threshold, not a PATCH cancellation or permission to reorder again.
        markOrderUnknown(reorder)
      }
    }
    const remaining = reorder.writeDeadline - performance.now()
    if (remaining <= 0) warn()
    else reorder.writeTimer = setTimeout(warn, remaining)
  }, [clearReorderWriteTimer, markOrderUnknown])

  const scopeActiveRef = useRef(false)
  useLayoutEffect(() => {
    scopeActiveRef.current = true
    return () => {
      scopeActiveRef.current = false
      const reorder = listReorderRef.current
      if (reorder) clearReorderWriteTimer(reorder)
      listReorderRef.current = null
      cancelReorderRead()
    }
  }, [cancelReorderRead, clearReorderWriteTimer])
  useLayoutEffect(() => {
    const syncVisibility = () => {
      const visible = isActive && document.visibilityState !== 'hidden'
      if (visible === listVisibleRef.current) return
      listVisibleRef.current = visible
      const reorder = listReorderRef.current
      if (!reorder) return
      if (!visible) {
        reorder.refreshQueued = true
        if (reorder.readId !== 0) {
          const requests = listRequestsRef.current
          reorder.readId = 0
          requests.required = requests.latest + 1
          requests.firstValid = Math.max(requests.firstValid, requests.required)
          setListsLoaded(false)
        }
        reorder.readDeadline = null
        clearReorderWriteTimer(reorder)
        cancelReorderRead()
        if (reorder.phase === 'committing') reorder.phase = 'reconciling'
      } else if (reorder.phase === 'reconciling' || reorder.phase === 'unknown') {
        refresh()
      } else if (reorder.phase === 'writing') {
        armOrderWriteWarning(reorder)
      }
    }
    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    return () => document.removeEventListener('visibilitychange', syncVisibility)
  }, [armOrderWriteWarning, cancelReorderRead, clearReorderWriteTimer, isActive, refresh])

  useLayoutEffect(() => {
    const current = listReorderRef.current
    if (!reorderCommit || current !== reorderCommit.reorder || !listVisibleRef.current) return
    if (current.phase === 'committing' && reorderCommit.readId === undefined) {
      if (current.refreshQueued) {
        current.phase = 'reconciling'
        refresh()
      } else {
        listReorderRef.current = null
      }
    } else if (current.readId !== 0 && current.readId === reorderCommit.readId) {
      const requests = listRequestsRef.current
      if (requests.required === current.readId) requests.required = 0
      current.readId = 0
      current.readDeadline = null
      // A read shows a server snapshot but cannot settle the outcome of a dropped PATCH.
      if (current.phase === 'reconciling') listReorderRef.current = null
    }
  }, [refresh, reorderCommit])
  const groupRequestRef = useRef(0)
  const refreshGroups = useCallback(() => {
    if (!familyId) return Promise.resolve()
    const request = ++groupRequestRef.current
    return Promise.allSettled([getReminderGroups(familyId), getFamilyMembers(familyId)])
      .then(([groupsResult, membersResult]) => {
        if (request !== groupRequestRef.current) return
        if (groupsResult.status === 'fulfilled') {
          setGroups(groupsResult.value)
        } else {
          setGroups([])
          console.error('[ReminderTab] getReminderGroups failed:', groupsResult.reason)
        }

        if (membersResult.status === 'fulfilled') {
          setFamilyMembers(membersResult.value)
        } else {
          setFamilyMembers([])
          console.error('[ReminderTab] getFamilyMembers failed:', membersResult.reason)
        }
      })
  }, [familyId])

  const refreshReminderData = useCallback(() => {
    setListRefreshVersion((version) => version + 1)
    refresh(showGroupList || activeGroupId !== 'all')
    void refreshGroups()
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
    if (!familyId || !user) return false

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
    if (!familyId) return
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

  const handleRename = async (listId: string, name: string) => {
    setMutationError(null)
    const previousLists = lists
    updateLists((prev) => prev.map((l) => l.id === listId ? { ...l, name } : l))

    try {
      await renameReminderList(listId, name)
      broadcast()
    } catch (e) {
      console.error('[ReminderTab] renameReminderList failed:', e)
      updateLists(previousLists)
      setMutationError('목록 이름을 저장하지 못했어요')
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
    if (!familyId || !user || !scopeActiveRef.current) return 'unavailable'
    setMutationError(null)
    const result = await deleteReminderGroup(familyId, reminderGroupId)
    if (result === 'deleted' && scopeActiveRef.current) {
      await refreshGroups()
      if (scopeActiveRef.current) broadcast()
    }
    return result
  }

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id || !scopeActiveRef.current ||
      !listVisibleRef.current || listReorderRef.current) return

    const oldIndex = visibleLists.findIndex((l) => l.id === active.id)
    const newIndex = visibleLists.findIndex((l) => l.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return

    const requests = listRequestsRef.current
    const reorder: ListReorder = {
      phase: 'writing',
      refreshQueued: requests.latest > requests.applied,
      readId: 0,
      readDeadline: null,
      needsReadRetry: false,
      writeDeadline: performance.now() + REORDER_WRITE_WARNING_MS,
      writePending: true,
    }
    listReorderRef.current = reorder
    requests.firstValid = requests.latest + 1
    armOrderWriteWarning(reorder)

    setOrderStatus(null)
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

    let failed = false
    let failure: unknown
    try {
      await reorderReminderLists(reordered.map(({ id, sort_order }) => ({ id, sort_order })))
    } catch (e) {
      failed = true
      failure = e
    } finally {
      reorder.writePending = false
      clearReorderWriteTimer(reorder)
    }

    if (!scopeActiveRef.current || listReorderRef.current !== reorder) return
    if (failed && failure instanceof Error && failure.name === 'ReminderReorderOutcomeUnknown') {
      if (reorder.phase !== 'unknown') markOrderUnknown(reorder)
      return
    }

    // If the writes later give a definite response, discard any earlier GET-only snapshot.
    const previouslyUnknown = reorder.phase === 'unknown'
    if (previouslyUnknown) {
      cancelReorderRead()
      reorder.readId = 0
      reorder.readDeadline = null
      reorder.needsReadRetry = false
      setReorderReadTimedOut(false)
    }
    if (failed) {
      console.error('[ReminderTab] reorderReminderLists failed:', failure)
      setOrderStatus('partial')
      reorder.phase = 'reconciling'
      refresh(true)
      return
    }

    if (previouslyUnknown || reorder.refreshQueued) {
      if (previouslyUnknown) setOrderStatus(null)
      reorder.phase = 'reconciling'
      refresh(previouslyUnknown)
    } else {
      reorder.phase = 'committing'
      setReorderCommit({ reorder })
    }
    broadcast()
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

  return (
    <div data-testid="reminder-tab-container" className="min-h-full px-4 pt-2 pb-24">
      <div inert={showGroupList}>
        <ReminderListView
          loading={loading}
          lists={listsLoaded ? lists : []}
          visibleLists={visibleLists}
          fetchError={fetchError}
          mutationError={mutationError}
          orderStatus={orderStatus}
          reorderReadTimedOut={reorderReadTimedOut}
          groups={groups}
          groupMap={groupMap}
          groupCount={groups.length}
          activeGroupId={activeGroupId}
          sensors={sensors}
          onGroupManageClick={() => setShowGroupList(true)}
          onGroupFilterChange={(groupId) => {
            setActiveGroupId(groupId)
            // Refresh non-default filters; selecting another filter cannot bypass a failed read.
            if (groupId !== 'all' || listRequestsRef.current.required !== 0) refresh(true)
          }}
          onRetry={() => refresh(true, true)}
          onCreateClick={() => setShowModal(true)}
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
  lists: ReminderListWithPreview[]
  visibleLists: ReminderListWithPreview[]
  fetchError: boolean
  mutationError: string | null
  orderStatus: OrderStatus
  reorderReadTimedOut: boolean
  groups: ReminderGroup[]
  groupMap: Map<string, ReminderGroup>
  groupCount: number
  activeGroupId: ReminderGroupFilter
  sensors: ReturnType<typeof useSensors>
  onGroupManageClick: () => void
  onRetry: () => void
  onGroupFilterChange: (groupId: ReminderGroupFilter) => void
  onCreateClick: () => void
  onDelete: (listId: string) => void
  onRename: (listId: string, name: string) => void
  onDragEnd: (event: DragEndEvent) => void
  onOpen: (listId: string) => void
}

function ReminderListView({
  loading,
  lists,
  visibleLists,
  fetchError,
  mutationError,
  orderStatus,
  reorderReadTimedOut,
  groups,
  groupMap,
  groupCount,
  activeGroupId,
  sensors,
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
  const orderResultUnknown = orderStatus === 'unknown'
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
          <button
            onClick={onGroupManageClick}
            className="w-11 h-11 flex items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-900 dark:hover:text-stone-200 koko-home-header-clearance"
            aria-label="리마인더 그룹 관리"
          >
            <ListFilter size={19} />
            {groupCount > 0 && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent-400" />
            )}
          </button>
          <button
            onClick={onCreateClick}
            disabled={loading}
            className="w-11 h-11 flex items-center justify-center rounded-full bg-accent-700 text-white transition-colors dark:bg-accent-300 dark:text-stone-950 koko-home-header-clearance"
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

      {orderStatus && (
        <div data-testid="reminder-order-status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200">
          <div role="status">
            <p>
              {orderResultUnknown ? '목록 순서가 저장됐는지 아직 확인할 수 없어요' : '목록 순서를 모두 저장하지 못했어요'}
            </p>
            {orderResultUnknown && (
              <p className="mt-1">저장된 순서는 다시 확인할 수 있지만, 이 화면에서 순서를 다시 바꿀 수는 없어요.</p>
            )}
          </div>
          {orderResultUnknown && !fetchError && (
            <button type="button" onClick={onRetry} disabled={loading} className="min-h-11 text-left font-semibold underline disabled:no-underline">
              {loading ? '저장된 순서 확인 중' : '저장된 순서 다시 확인'}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-24" role="status" aria-label="리마인더 불러오는 중">
          <div className="w-8 h-8 rounded-full border-2 border-accent-300 border-t-accent-500 animate-spin" />
        </div>
      ) : fetchError ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <AlertTriangle size={40} className="text-stone-300 dark:text-stone-600 mb-4" />
          <p className="text-stone-800 dark:text-stone-100 font-medium">
            {reorderReadTimedOut ? '저장된 순서를 확인하는 데 시간이 오래 걸렸어요' : '목록을 불러오지 못했어요'}
          </p>
          <button type="button" onClick={onRetry} className="mt-1 min-h-11 px-3 text-sm font-semibold text-accent-700 dark:text-accent-300">
            {reorderReadTimedOut || orderResultUnknown ? '저장된 순서 확인' : '다시 시도'}
          </button>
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
        <DndContext sensors={orderResultUnknown ? [] : sensors} onDragEnd={onDragEnd}>
          <SortableContext items={visibleLists.map((list) => list.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {visibleLists.map((list) => (
                <ReminderListCard
                  key={list.id}
                  list={list}
                  group={list.reminder_group_id ? groupMap.get(list.reminder_group_id) : null}
                  previewItems={list.previewItems}
                  dragDisabled={orderResultUnknown}
                  onDelete={onDelete}
                  onRename={onRename}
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
