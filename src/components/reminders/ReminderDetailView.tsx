'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DeletionStatus, type DeletionStatusHandle } from '@/components/reminders/DeletionStatus'
import { Plus } from 'lucide-react'
import type { DragEndEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import {
  getReminderList,
  getReminderItems,
  addReminderItem,
  checkReminderItem,
  deleteReminderItem,
  deleteReminderItemWithResult,
  clearReminderItems,
  renameReminderItem,
  reorderReminderItems,
  updateReminderListGroup,
} from '@/lib/reminder-lists'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import {
  clearOfflineCache,
  isAccessRevokedError,
  readOfflineReminderDetail,
  writeOfflineReminderDetail,
} from '@/lib/offline-cache'
import type { ReminderItem as ReminderItemType, ReminderList, ReminderGroup } from '@/lib/reminder-lists'
import type { User } from '@supabase/supabase-js'
import {
  compareItems,
  restoreRemovedItems,
  withInsertedReminderItem,
  type AddSession,
  type DetailItem,
  type DetailStatus,
  type ReminderPreviewRead,
} from './reminder-detail-utils'
import { ReminderDetailStateView } from './ReminderDetailStateView'
import { ReminderDetailHeader } from './ReminderDetailHeader'
import { ReminderDetailItemList } from './ReminderDetailItemList'
import { ReminderDetailDialogs } from './ReminderDetailDialogs'

export type { ReminderPreviewRead }

const UNDO_SNACKBAR_DURATION_MS = 4000

interface UndoCheckTarget {
  token: symbol
  itemId: string
  name: string
  afterItemId?: string
  undoState: { undone: boolean }
}

interface Props {
  listId: string
  familyId?: string | null
  isActive?: boolean
  user: User
  groups?: ReminderGroup[]
  onClose: () => void
  listRefreshVersion?: number
  itemRefreshVersion?: number
  onListSaved?: () => void
  nextPreviewReadOrder?: () => number
  onItemsSettledAfterClose?: (listId: string, pendingRead?: ReminderPreviewRead) => void
  onListGroupChange?: (listId: string, reminderGroupId: string | null) => void
  onPreviewItemsChange: (listId: string, items: ReminderItemType[], order?: number) => void
}

export function ReminderDetailView({
  listId,
  familyId = null,
  isActive = true,
  user,
  groups = [],
  onClose,
  listRefreshVersion = 0,
  itemRefreshVersion = 0,
  onListSaved,
  nextPreviewReadOrder,
  onItemsSettledAfterClose,
  onListGroupChange,
  onPreviewItemsChange,
}: Props) {
  const { isOffline, markSynced, enterOfflineFallback } = useOfflineMode()
  const wasOfflineRef = useRef(isOffline)
  const [list, setList] = useState<ReminderList | null>(null)
  const [{ items, order: itemsReadOrder }, setItemSnapshot] = useState<{ items: DetailItem[]; order?: number }>({ items: [] })
  const [status, setStatus] = useState<DetailStatus>('loading')
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [groupSaving, setGroupSaving] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [addSession, setAddSession] = useState<AddSession>(null)
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<ReminderItemType | null>(null)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [clearingItems, setClearingItems] = useState(false)
  const [itemWritePending, setItemWritePending] = useState(false)
  const [undoCheckTarget, setUndoCheckTarget] = useState<UndoCheckTarget | null>(null)
  const addInputRef = useRef<HTMLInputElement>(null)
  const addWriteRef = useRef(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const deletionStatusRef = useRef<DeletionStatusHandle>(null)
  const mountedRef = useRef(false)
  const itemSyncRef = useRef({
    latest: 0,
    applied: 0,
    firstValid: 1,
    pending: new Map<number, ReminderPreviewRead>(),
    writes: 0,
    refreshQueued: false,
  })
  const groupSavingRef = useRef(false)
  const listRequestsRef = useRef({ latest: 0, applied: 0, firstValid: 1 })
  const lastListRefreshVersionRef = useRef(listRefreshVersion)
  const lastItemRefreshVersionRef = useRef(itemRefreshVersion)

  useEffect(() => {
    if (status !== 'ready' && status !== 'not-found') return
    if (status === 'ready' && itemWritePending) return
    const previewItems = status === 'ready' ? items : []
    if (itemsReadOrder === undefined) onPreviewItemsChange(listId, previewItems)
    else onPreviewItemsChange(listId, previewItems, itemsReadOrder)
  }, [itemWritePending, items, itemsReadOrder, listId, onPreviewItemsChange, status])

  const setItems = useCallback((update: React.SetStateAction<DetailItem[]>) => {
    setItemSnapshot((previous) => ({
      items: typeof update === 'function' ? update(previous.items) : update,
    }))
  }, [])

  const closeAddSessionIfDraftEmpty = useCallback(() => {
    const input = addInputRef.current
    if (input?.closest('[data-preserve-session]')) return
    if (input?.value.trim()) return
    setAddSession(null)
  }, [])

  const refreshItems = useCallback(() => {
    if (!mountedRef.current) return
    const sync = itemSyncRef.current
    // 정합성 조회는 로컬 저장과 겹치지 않게 합친다.
    if (sync.writes > 0) {
      sync.refreshQueued = true
      return
    }

    const requestId = ++sync.latest
    const order = nextPreviewReadOrder?.() ?? requestId
    const read = { items: getReminderItems(listId), order }
    sync.pending.set(requestId, read)
    read.items
      .then((nextItems) => {
        if (requestId < sync.firstValid || requestId <= sync.applied) return
        sync.applied = requestId
        setItemSnapshot({ items: nextItems, order: nextPreviewReadOrder ? order : undefined })
      })
      .catch((e) => console.error('[ReminderDetailView] getReminderItems failed:', e))
      .finally(() => {
        sync.pending.delete(requestId)
      })
  }, [listId, nextPreviewReadOrder])

  const beginItemWrite = useCallback(() => {
    const sync = itemSyncRef.current
    if (sync.pending.size > 0 || sync.writes > 0) sync.refreshQueued = true
    sync.firstValid = sync.latest + 1
    sync.pending.clear()
    sync.writes += 1
    setItemWritePending(true)
  }, [])

  const finishItemWrite = useCallback(() => {
    const sync = itemSyncRef.current
    sync.writes -= 1
    if (sync.writes > 0) return
    if (!mountedRef.current) {
      onItemsSettledAfterClose?.(listId)
      return
    }
    setItemWritePending(false)
    if (sync.refreshQueued) {
      sync.refreshQueued = false
      refreshItems()
    }
  }, [listId, onItemsSettledAfterClose, refreshItems])

  const refreshList = useCallback(() => {
    if (!mountedRef.current || groupSavingRef.current) return
    const requests = listRequestsRef.current
    const requestId = ++requests.latest
    const order = nextPreviewReadOrder?.()
    getReminderList(listId)
      .then((nextList) => {
        if (requestId < requests.firstValid || requestId <= requests.applied) return
        requests.applied = requestId
        if (nextList) {
          setList(nextList)
          onListGroupChange?.(listId, nextList.reminder_group_id)
        } else {
          setList(null)
          const sync = itemSyncRef.current
          sync.firstValid = sync.latest + 1
          sync.pending.clear()
          setItemSnapshot({ items: [], order })
          setStatus('not-found')
        }
      })
      .catch((e) => console.error('[ReminderDetailView] getReminderList failed:', e))
  }, [listId, nextPreviewReadOrder, onListGroupChange])

  const broadcast = useRealtimeSync(status === 'ready' ? `list_items_${listId}` : null, refreshItems)

  useEffect(() => {
    if (status !== 'ready' || lastListRefreshVersionRef.current === listRefreshVersion) return
    lastListRefreshVersionRef.current = listRefreshVersion
    refreshList()
  }, [listRefreshVersion, refreshList, status])

  useEffect(() => {
    if (status !== 'ready' || lastItemRefreshVersionRef.current === itemRefreshVersion) return
    lastItemRefreshVersionRef.current = itemRefreshVersion
    refreshItems()
  }, [itemRefreshVersion, refreshItems, status])

  useEffect(() => {
    mountedRef.current = true
    const sync = itemSyncRef.current
    const listRequests = listRequestsRef.current
    return () => {
      mountedRef.current = false
      for (const [requestId, read] of sync.pending) {
        if (requestId > sync.applied) onItemsSettledAfterClose?.(listId, read)
      }
      sync.firstValid = sync.latest + 1
      sync.pending.clear()
      listRequests.firstValid = listRequests.latest + 1
    }
  }, [listId, onItemsSettledAfterClose])

  const fetchDetailData = useCallback(async () => {
    const reminderList = await getReminderList(listId)
    if (!reminderList) {
      return { type: 'not-found' as const }
    }

    const order = nextPreviewReadOrder?.()
    const fetchedItems = await getReminderItems(listId)
    return {
      type: 'ready' as const,
      reminderList,
      fetchedItems,
      order,
    }
  }, [listId, nextPreviewReadOrder])

  const applyLoadResult = useCallback(
    (
      result:
        | { type: 'not-found' }
        | { type: 'ready'; reminderList: ReminderList; fetchedItems: ReminderItemType[]; order?: number }
    ) => {
      if (result.type === 'not-found') {
        setList(null)
        setItemSnapshot({ items: [] })
        setStatus('not-found')
        return
      }

      setList(result.reminderList)
      setItemSnapshot({ items: result.fetchedItems, order: result.order })
      setStatus('ready')
      const resolvedFamilyId = familyId ?? result.reminderList.family_id
      if (resolvedFamilyId) {
        const now = Date.now()
        markSynced(now)
        void writeOfflineReminderDetail(
          user.id,
          resolvedFamilyId,
          listId,
          { list: result.reminderList, items: result.fetchedItems },
          now
        )
      }
    },
    [familyId, listId, markSynced, user.id]
  )

  useEffect(() => {
    let cancelled = false

    void fetchDetailData()
      .then((result) => {
        if (cancelled) return
        applyLoadResult(result)
      })
      .catch(async (e) => {
        if (cancelled) return
        if (isAccessRevokedError(e)) {
          void clearOfflineCache().catch(() => {})
        } else if (familyId) {
          const snapshot = await readOfflineReminderDetail(user.id, familyId, listId)
          if (cancelled) return
          if (snapshot) {
            setList(snapshot.list)
            setItemSnapshot({ items: snapshot.items })
            setStatus('ready')
            enterOfflineFallback(snapshot.savedAt)
            return
          }
        }
        console.error('[ReminderDetailView] initial load failed:', e)
        setList(null)
        setItems([])
        setStatus('fetch-error')
      })

    return () => {
      cancelled = true
    }
  }, [applyLoadResult, enterOfflineFallback, familyId, fetchDetailData, listId, setItems, user.id])

  useEffect(() => {
    const wasOffline = wasOfflineRef.current
    wasOfflineRef.current = isOffline
    if (!wasOffline || isOffline) return
    refreshList()
    refreshItems()
  }, [isOffline, refreshItems, refreshList])

  useEffect(() => {
    if (!addSession) return

    const handlePointerDown = (event: PointerEvent) => {
      const input = addInputRef.current
      const shell = shellRef.current
      const target = event.target
      if (!(target instanceof Node) || !input || !shell || !shell.contains(target)) return

      if (input === target || input.contains(target)) return
      if (target instanceof Element && target.closest('[data-reminder-add-session]')?.contains(input)) return

      closeAddSessionIfDraftEmpty()
    }

    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [addSession, closeAddSessionIfDraftEmpty])

  useEffect(() => {
    if (!undoCheckTarget) return
    const timer = window.setTimeout(() => {
      setUndoCheckTarget((current) => (current?.token === undoCheckTarget.token ? null : current))
    }, UNDO_SNACKBAR_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [undoCheckTarget])

  const handleRetry = () => {
    setStatus('loading')
    setMutationError(null)
    void fetchDetailData()
      .then((result) => {
        applyLoadResult(result)
      })
      .catch((e) => {
        console.error('[ReminderDetailView] initial load failed:', e)
        setList(null)
        setItems([])
        setStatus('fetch-error')
      })
  }

  const handleAddItem = useCallback(async (
    name: string,
    afterItemId?: string,
    optimisticId = crypto.randomUUID()
  ): Promise<ReminderItemType | null> => {
    if (isOffline || addWriteRef.current) return null
    addWriteRef.current = true
    const optimisticItem: DetailItem = {
      id: optimisticId,
      list_id: listId,
      created_by: user.id,
      name,
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 0,
      created_at: new Date().toISOString(),
      pending: true,
    }
    beginItemWrite()
    setItems((currentItems) => (
      withInsertedReminderItem(currentItems, optimisticItem, afterItemId)
    ))

    try {
      const realItem = await addReminderItem(listId, user.id, name, afterItemId ?? null)
      setItems((currentItems) => {
        const itemsWithoutExistingReal = currentItems.filter((item) => item.id !== realItem.id)
        const optimisticIndex = itemsWithoutExistingReal.findIndex(
          (item) => item.id === optimisticItem.id
        )
        if (optimisticIndex < 0) {
          return withInsertedReminderItem(itemsWithoutExistingReal, realItem, afterItemId)
        }

        return itemsWithoutExistingReal.map((item) =>
          item.id === optimisticItem.id
            ? { ...realItem, sort_order: item.sort_order }
            : item
        )
      })
      broadcast()
      return realItem
    } catch (e) {
      console.error('[ReminderDetailView] addReminderItem failed:', e)
      setItems((currentItems) => (
        currentItems.filter((item) => item.id !== optimisticItem.id)
      ))
      return null
    } finally {
      addWriteRef.current = false
      finishItemWrite()
    }
  }, [beginItemWrite, broadcast, finishItemWrite, isOffline, listId, setItems, user.id])

  const handleBottomAdd = useCallback(
    async (name: string) => (await handleAddItem(name)) !== null,
    [handleAddItem]
  )

  const handleInlineAdd = useCallback(
    (origin: Extract<AddSession, { mode: 'inline' }>, afterItemId?: string) =>
      async (name: string): Promise<boolean> => {
        if (isOffline || addWriteRef.current) return false
        const optimisticId = crypto.randomUUID()
        setAddSession((session) =>
          session?.mode === 'inline' && session.token === origin.token && session.anchorItemId === origin.anchorItemId
            ? { ...session, anchorItemId: optimisticId }
            : session
        )
        const createdItem = await handleAddItem(name, afterItemId, optimisticId)
        setAddSession((session) =>
          session?.mode === 'inline' && session.token === origin.token && session.anchorItemId === optimisticId
            ? { ...session, anchorItemId: createdItem?.id ?? origin.anchorItemId }
            : session
        )
        return createdItem !== null
      },
    [handleAddItem, isOffline]
  )

  const handleCheck = async (itemId: string, checked: boolean) => {
    if (isOffline) return
    const previousItem = items.find((item) => item.id === itemId)
    if (!previousItem || previousItem.pending) return
    setMutationError(null)
    setAddSession(null)

    const deleteOnCheck = list?.type === 'delete' && checked
    const checkedBy = checked ? user.id : null
    const checkedAt = checked ? new Date().toISOString() : null
    let undoToken: symbol | null = null
    let undoState: { undone: boolean } | null = null
    beginItemWrite()
    if (deleteOnCheck) {
      const orderedItems = [...items].sort(compareItems)
      const previousIndex = orderedItems.findIndex((item) => item.id === itemId)
      const afterItemId = previousIndex > 0 ? orderedItems[previousIndex - 1]?.id : undefined
      undoToken = Symbol()
      undoState = { undone: false }
      setItems((prev) => prev.filter((item) => item.id !== itemId))
      setUndoCheckTarget({
        token: undoToken,
        itemId,
        name: previousItem.name,
        afterItemId,
        undoState,
      })
    } else {
      setItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, is_checked: checked, checked_by: checkedBy, checked_at: checkedAt }
            : item
        )
      )
    }

    try {
      if (deleteOnCheck) {
        await deleteReminderItem(itemId)
      } else {
        await checkReminderItem(itemId, user.id, checked)
      }
      broadcast()
    } catch (e) {
      console.error('[ReminderDetailView] checkReminderItem failed:', e)
      if (deleteOnCheck) {
        if (undoToken) {
          setUndoCheckTarget((current) => (current?.token === undoToken ? null : current))
        }
        if (!undoState?.undone) {
          setItems((prev) => restoreRemovedItems(prev, [previousItem]))
        }
      } else {
        setItems((prev) => prev.map((item) =>
          item.id === itemId && item.is_checked === checked && item.checked_at === checkedAt
            ? { ...item, is_checked: previousItem.is_checked, checked_by: previousItem.checked_by, checked_at: previousItem.checked_at }
            : item
        ))
      }
      setMutationError(deleteOnCheck ? '아이템을 삭제하지 못했어요' : '체크 상태를 저장하지 못했어요')
    } finally {
      finishItemWrite()
    }
  }

  const handleUndoCheck = useCallback(async () => {
    if (isOffline) return
    if (!undoCheckTarget) return
    const target = undoCheckTarget
    target.undoState.undone = true
    setUndoCheckTarget(null)
    setMutationError(null)

    const validAfterItemId =
      target.afterItemId && items.some((item) => item.id === target.afterItemId)
        ? target.afterItemId
        : undefined

    const restored = await handleAddItem(target.name, validAfterItemId)
    if (!restored) {
      setMutationError('아이템을 되돌리지 못했어요')
    }
  }, [handleAddItem, isOffline, items, undoCheckTarget])

  const handleDelete = async (itemId: string) => {
    if (isOffline) return
    const currentStatus = deletionStatusRef.current
    setDeleteConfirmItem(null)
    const previousItem = items.find((item) => item.id === itemId)
    if (!previousItem || previousItem.pending) return
    setMutationError(null)
    setAddSession((currentSession) =>
      currentSession?.mode === 'inline' && currentSession.anchorItemId === itemId
        ? null
        : currentSession
    )
    beginItemWrite()
    setItems((prev) => prev.filter((item) => item.id !== itemId))

    try {
      const deleted = await deleteReminderItemWithResult(listId, itemId)
      if (!deleted) {
        itemSyncRef.current.refreshQueued = true
        return
      }
      broadcast()
      if (currentStatus === deletionStatusRef.current) currentStatus?.announce('항목을 삭제했어요')
    } catch (e) {
      console.error('[ReminderDetailView] deleteReminderItem failed:', e)
      setItems((prev) => restoreRemovedItems(prev, [previousItem]))
      setMutationError('아이템을 삭제하지 못했어요')
    } finally {
      finishItemWrite()
    }
  }

  const handleClearItems = async () => {
    if (isOffline) return
    if (items.length === 0 || itemSyncRef.current.writes > 0) {
      setClearConfirmOpen(false)
      return
    }

    setMutationError(null)
    setClearConfirmOpen(false)
    setDeleteConfirmItem(null)
    setUndoCheckTarget(null)
    setEditingItemId(null)
    setAddSession(null)
    setClearingItems(true)
    const previousItems = items
    beginItemWrite()
    setItems([])

    try {
      await clearReminderItems(listId)
      broadcast()
    } catch (e) {
      console.error('[ReminderDetailView] clearReminderItems failed:', e)
      setItems((prev) => restoreRemovedItems(prev, previousItems))
      setMutationError('아이템을 비우지 못했어요')
    } finally {
      setClearingItems(false)
      finishItemWrite()
    }
  }

  const handleRename = async (itemId: string, name: string): Promise<boolean> => {
    if (isOffline) return false
    const previousItem = items.find((item) => item.id === itemId)
    if (!previousItem || previousItem.pending) return false
    setMutationError(null)
    beginItemWrite()
    setItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, name } : item))
    )

    try {
      await renameReminderItem(itemId, name)
      broadcast()
      return true
    } catch (e) {
      console.error('[ReminderDetailView] renameReminderItem failed:', e)
      setItems((prev) => prev.map((item) =>
        item.id === itemId && item.name === name ? { ...item, name: previousItem.name } : item
      ))
      setMutationError('아이템 이름을 저장하지 못했어요')
      return false
    } finally {
      finishItemWrite()
    }
  }

  const handleDragEnd = async (event: DragEndEvent) => {
    if (isOffline) return
    const { active, over } = event
    if (!over || active.id === over.id || hasPendingItems) return

    setMutationError(null)
    const uncheckedItems = items.filter((item) => !item.is_checked)
    const checkedItems = items.filter((item) => item.is_checked)
    const oldIndex = uncheckedItems.findIndex((item) => item.id === active.id)
    const newIndex = uncheckedItems.findIndex((item) => item.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const reorderedUnchecked = arrayMove(uncheckedItems, oldIndex, newIndex).map((item, idx) => ({
      ...item,
      sort_order: idx,
    }))
    const nextItems = [...reorderedUnchecked, ...checkedItems]
    beginItemWrite()
    setItems(nextItems)

    try {
      await reorderReminderItems(
        reorderedUnchecked.map(({ id, sort_order }) => ({ id, sort_order }))
      )
      broadcast()
    } catch (e) {
      console.error('[ReminderDetailView] reorderReminderItems failed:', e)
      const previousOrder = new Map(uncheckedItems.map((item) => [item.id, item.sort_order]))
      const attemptedOrder = new Map(reorderedUnchecked.map((item) => [item.id, item.sort_order]))
      setItems((prev) => prev.map((item) =>
        item.sort_order === attemptedOrder.get(item.id)
          ? { ...item, sort_order: previousOrder.get(item.id) ?? item.sort_order }
          : item
      ).sort(compareItems))
      itemSyncRef.current.refreshQueued = true
      setMutationError('아이템 순서를 저장하지 못했어요')
    } finally {
      finishItemWrite()
    }
  }

  const handleGroupChange = async (nextValue: string) => {
    if (isOffline) return
    if (!list || groupSavingRef.current) return

    const nextGroupId = nextValue === '' ? null : nextValue
    if (nextGroupId === list.reminder_group_id) return

    setMutationError(null)
    groupSavingRef.current = true
    setGroupSaving(true)
    const requests = listRequestsRef.current
    requests.firstValid = requests.latest + 1
    const previousList = list
    setList({ ...list, reminder_group_id: nextGroupId })
    onListGroupChange?.(list.id, nextGroupId)

    try {
      const updatedList = await updateReminderListGroup(list.id, user.id, nextGroupId)
      setList(updatedList)
      onListGroupChange?.(updatedList.id, updatedList.reminder_group_id)
      onListSaved?.()
    } catch (e) {
      console.error('[ReminderDetailView] updateReminderListGroup failed:', e)
      setList(previousList)
      onListGroupChange?.(previousList.id, previousList.reminder_group_id)
      setMutationError('그룹을 변경하지 못했어요')
    } finally {
      groupSavingRef.current = false
      setGroupSaving(false)
      refreshList()
    }
  }

  const hasPendingItems = items.some((item) => item.pending)
  const uncheckedItems = useMemo(
    () => items.filter((item) => !item.is_checked),
    [items]
  )
  const checkedItems = useMemo(
    () => items.filter((item) => item.is_checked),
    [items]
  )
  const currentGroup = list?.reminder_group_id
    ? groups.find((group) => group.id === list.reminder_group_id) ?? null
    : null
  const handleAdvanceEdit = useCallback((itemId: string) => {
    const token = Symbol()
    const completedAnchorId = items.find((item) => item.id === itemId)?.is_checked ? itemId : undefined
    setEditingItemId((currentItemId) => {
      if (currentItemId !== itemId) return currentItemId

      setAddSession({ mode: 'inline', anchorItemId: itemId, token, completedAnchorId })
      requestAnimationFrame(() => {
        addInputRef.current?.focus()
      })
      return null
    })
  }, [items])
  const handleEditStart = useCallback((itemId: string) => {
    if (isOffline) return
    setAddSession(null)
    setDeleteConfirmItem(null)
    setEditingItemId(itemId)
  }, [isOffline])
  const handleEditEnd = useCallback((itemId: string) => {
    setEditingItemId((currentItemId) => (currentItemId === itemId ? null : currentItemId))
  }, [])
  const handleOpenBottomAdd = useCallback(() => {
    if (isOffline) return
    setDeleteConfirmItem(null)
    setEditingItemId(null)
    setAddSession({ mode: 'bottom' })
    requestAnimationFrame(() => {
      addInputRef.current?.focus()
    })
  }, [isOffline])

  const showFloatingAddButton =
    editingItemId === null && addSession === null
  const handleCancelDelete = () => setDeleteConfirmItem(null)
  const handleConfirmDelete = () => {
    if (!deleteConfirmItem) return
    void handleDelete(deleteConfirmItem.id)
  }
  const handleOpenClearConfirm = () => {
    setAddSession(null)
    setEditingItemId(null)
    setDeleteConfirmItem(null)
    setClearConfirmOpen(true)
  }
  const handleCancelClear = () => setClearConfirmOpen(false)
  const handleConfirmClear = () => {
    void handleClearItems()
  }
  const handleRequestDelete = useCallback((item: DetailItem) => {
    if (isOffline) return
    setAddSession(null)
    setDeleteConfirmItem(item)
  }, [isOffline])

  return (
    <div
      data-testid="reminder-detail-overlay"
      className="fixed inset-0 z-[55] overflow-hidden bg-white dark:bg-stone-950"
      style={{
        boxSizing: 'border-box',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {status !== 'ready' ? (
        <ReminderDetailStateView
          status={status}
          onClose={onClose}
          onRetry={handleRetry}
        />
      ) : (
        <div
          ref={shellRef}
          data-testid="reminder-detail-shell"
          className="relative max-w-lg mx-auto h-full min-h-0 flex flex-col bg-white dark:bg-stone-950"
        >
          <ReminderDetailHeader
            list={list}
            groups={groups}
            currentGroup={currentGroup}
            itemsCount={items.length}
            uncheckedCount={uncheckedItems.length}
            itemWritePending={itemWritePending}
            groupSaving={groupSaving}
            titleRef={titleRef}
            onClose={onClose}
            onOpenClearConfirm={handleOpenClearConfirm}
            onGroupChange={(nextValue) => void handleGroupChange(nextValue)}
          />

          <ReminderDetailItemList
            listType={list?.type}
            items={items}
            uncheckedItems={uncheckedItems}
            checkedItems={checkedItems}
            hasPendingItems={hasPendingItems}
            mutationError={mutationError}
            editingItemId={editingItemId}
            addSession={addSession}
            addInputRef={addInputRef}
            onCheck={handleCheck}
            onRequestDelete={handleRequestDelete}
            onRename={handleRename}
            onEditStart={handleEditStart}
            onEditEnd={handleEditEnd}
            onAdvanceEdit={handleAdvanceEdit}
            onDragEnd={handleDragEnd}
            onBottomAdd={handleBottomAdd}
            onInlineAdd={handleInlineAdd}
            onCancelEmptyAdd={closeAddSessionIfDraftEmpty}
          />

          {showFloatingAddButton && (
            <button
              type="button"
              onClick={handleOpenBottomAdd}
              disabled={clearingItems || isOffline}
              className="absolute right-4 bottom-4 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-accent-700 text-white shadow-lg transition-colors disabled:opacity-40 dark:bg-accent-300 dark:text-stone-950 focus:outline-none focus:ring-2 focus:ring-accent-300"
              aria-label="아이템 추가"
              data-testid="floating-add-item-button"
            >
              <Plus size={18} />
            </button>
          )}

          {isActive && undoCheckTarget && (
            <div
              role="status"
              aria-live="polite"
              data-testid="reminder-undo-snackbar"
              className="absolute inset-x-4 bottom-4 z-40 flex items-center justify-between gap-3 rounded-2xl bg-stone-900 px-4 py-1.5 text-sm text-stone-50 shadow-lg dark:bg-stone-100 dark:text-stone-950"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {`"${undoCheckTarget.name}" 완료됨`}
              </span>
              <button
                type="button"
                onClick={() => void handleUndoCheck()}
                className="min-h-11 shrink-0 rounded-xl px-3 font-semibold text-accent-300 transition-colors hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-accent-300 dark:text-accent-700 dark:hover:bg-stone-900/10"
              >
                되돌리기
              </button>
            </div>
          )}

          {isActive && <DeletionStatus ref={deletionStatusRef} position="detail" />}

          <ReminderDetailDialogs
            deleteConfirmItem={deleteConfirmItem}
            clearConfirmOpen={clearConfirmOpen}
            itemsCount={items.length}
            itemWritePending={itemWritePending}
            titleRef={titleRef}
            onCancelDelete={handleCancelDelete}
            onConfirmDelete={handleConfirmDelete}
            onCancelClear={handleCancelClear}
            onConfirmClear={handleConfirmClear}
          />
        </div>
      )}
    </div>
  )
}
