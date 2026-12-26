'use client'

import type { RefObject } from 'react'
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ReminderItem } from '@/components/reminders/ReminderItem'
import { AddItemInput } from '@/components/reminders/AddItemInput'
import type { ReminderList } from '@/lib/reminder-lists'
import type { AddSession, DetailItem } from './reminder-detail-utils'

interface ReminderDetailItemListProps {
  listType: ReminderList['type'] | undefined
  items: DetailItem[]
  uncheckedItems: DetailItem[]
  checkedItems: DetailItem[]
  hasPendingItems: boolean
  mutationError: string | null
  editingItemId: string | null
  addSession: AddSession
  addInputRef: RefObject<HTMLInputElement | null>
  onCheck: (itemId: string, checked: boolean) => void
  onRequestDelete: (item: DetailItem) => void
  onRename: (itemId: string, name: string) => Promise<boolean>
  onEditStart: (itemId: string) => void
  onEditEnd: (itemId: string) => void
  onAdvanceEdit: (itemId: string) => void
  onDragEnd: (event: DragEndEvent) => void
  onBottomAdd: (name: string) => Promise<boolean>
  onInlineAdd: (
    origin: Extract<AddSession, { mode: 'inline' }>,
    afterItemId?: string
  ) => (name: string) => Promise<boolean>
  onCancelEmptyAdd: () => void
}

export function ReminderDetailItemList({
  listType,
  items,
  uncheckedItems,
  checkedItems,
  hasPendingItems,
  mutationError,
  editingItemId,
  addSession,
  addInputRef,
  onCheck,
  onRequestDelete,
  onRename,
  onEditStart,
  onEditEnd,
  onAdvanceEdit,
  onDragEnd,
  onBottomAdd,
  onInlineAdd,
  onCancelEmptyAdd,
}: ReminderDetailItemListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } })
  )

  // A single keyed add control retains its draft even across optimistic ID changes.
  // Opening from a completed row keeps that visual slot; writes still advance the real insertion anchor.
  const inlineSession = addSession?.mode === 'inline' ? addSession : null
  const inlineAnchor = inlineSession ? items.find((item) => item.id === inlineSession.anchorItemId) : undefined
  const renderedCheckedItems = listType === 'strikethrough' ? checkedItems : []
  const displayAnchorId = inlineSession?.completedAnchorId ?? inlineAnchor?.id
  const hasDisplayAnchor = uncheckedItems.some((item) => item.id === displayAnchorId) ||
    renderedCheckedItems.some((item) => item.id === displayAnchorId)
  const addControl = addSession && (
    <AddItemInput
      key="add-item-input"
      ref={addInputRef}
      onAdd={inlineSession ? onInlineAdd(inlineSession, inlineAnchor?.id) : onBottomAdd}
      onCancelEmpty={onCancelEmptyAdd}
      inline
      testId={inlineSession ? 'inline-add-item-input' : 'bottom-add-item-input'}
    />
  )
  const renderItem = (item: DetailItem) => (
    <ReminderItem
      key={'item:' + item.id}
      item={item}
      listType={listType === 'delete' ? 'delete' : 'strikethrough'}
      onCheck={onCheck}
      onDelete={() => onRequestDelete(item)}
      onRename={onRename}
      isEditing={editingItemId === item.id}
      onEditStart={onEditStart}
      onEditEnd={onEditEnd}
      onAdvanceEdit={onAdvanceEdit}
      draggable={!item.is_checked}
      dragDisabled={hasPendingItems}
      pending={item.pending}
    />
  )
  const reminderRows = [
    ...uncheckedItems.flatMap((item) => [renderItem(item), ...(displayAnchorId === item.id ? [addControl] : [])]),
    ...(addSession && !hasDisplayAnchor ? [addControl] : []),
    ...(renderedCheckedItems.length > 0 ? [
      <div key="completed-heading" className="px-4 py-2 mt-2">
        <p className="text-xs font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wide">
          완료 ({renderedCheckedItems.length})
        </p>
      </div>,
      ...renderedCheckedItems.flatMap((item) => [renderItem(item), ...(displayAnchorId === item.id ? [addControl] : [])]),
    ] : []),
  ]

  return (
    <div
      data-testid="reminder-detail-scroll"
      className="flex-1 min-h-0 overflow-y-auto pt-2"
      style={{ paddingBottom: '6rem' }}
    >
      {mutationError && (
        <div className="px-4 pt-2">
          <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-500 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
            {mutationError}
          </div>
        </div>
      )}

      {uncheckedItems.length === 0 && checkedItems.length === 0 && addSession?.mode !== 'bottom' && (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <div className="text-5xl mb-4">📝</div>
          <p className="text-stone-500 dark:text-stone-400 font-medium">아직 아이템이 없어요</p>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">오른쪽 아래에서 추가해보세요</p>
        </div>
      )}

      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <SortableContext
          items={uncheckedItems.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          {reminderRows}
        </SortableContext>
      </DndContext>
    </div>
  )
}
