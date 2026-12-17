'use client'

import { useEffect, useRef, useState } from 'react'
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReminderList, ItemPreview, ReminderGroup } from '@/lib/reminder-lists'
import { toDisplayColor } from '@/lib/label-colors'
import { useModalFocus } from '@/hooks/useModalFocus'

interface Props {
  list: ReminderList
  group?: ReminderGroup | null
  previewItems?: ItemPreview[]
  onDelete: (listId: string) => void
  onRename: (listId: string, name: string) => void
  onOpen: (listId: string) => void
}

export function ReminderListCard({ list, group, previewItems = [], onDelete, onRename, onOpen }: Props) {
  const [showActions, setShowActions] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editValue, setEditValue] = useState(list.name)
  const actionsRef = useRef<HTMLDivElement>(null)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useModalFocus(() => setConfirming(false), confirming)
  const modalTitleId = `modal-title-${list.id}`
  const actionsId = `list-actions-${list.id}`

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: list.id,
    disabled: editing || confirming,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  useEffect(() => {
    if (!showActions) return
    const closeOutside = (event: Event) => {
      if (!actionsRef.current?.contains(event.target as Node)) setShowActions(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [showActions])

  const commitEdit = () => {
    const trimmed = editValue.trim()
    if (trimmed && trimmed !== list.name) onRename(list.id, trimmed)
    setEditing(false)
  }

  const visibleItems = previewItems.slice(0, 3)
  const hiddenCount = previewItems.length - visibleItems.length
  const groupColor = group ? toDisplayColor(group.color) : null

  return (
    <>
      <div ref={setNodeRef} style={style} className="relative min-w-0">
        {/* The sortable activation target and the action buttons are siblings. */}
        <button
          type="button"
          {...attributes}
          {...listeners}
          onPointerDown={(event) => {
            // Let the delayed TouchSensor handle long presses without hijacking scroll.
            if (event.pointerType !== 'touch') listeners?.onPointerDown?.(event)
          }}
          disabled={editing || confirming}
          aria-label={`${list.name} 리마인더 열기`}
          onClick={() => onOpen(list.id)}
          className="flex h-full min-h-[160px] w-full flex-col rounded-2xl border border-stone-200 bg-stone-50 p-3.5 text-left cursor-grab active:cursor-grabbing hover:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-700 dark:border-stone-800 dark:bg-stone-900 dark:focus-visible:outline-accent-300"
        >
          <span className={`mb-3 w-full truncate pr-8 text-sm font-semibold leading-7 text-stone-800 dark:text-stone-100 ${editing ? 'invisible' : ''}`}>
            {list.name}
          </span>
          {group && groupColor && (
            <span className="mb-2 flex w-full items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: groupColor }} />
              <span className="truncate">{group.name}</span>
            </span>
          )}
          <span className="w-full space-y-1 border-t border-stone-200 pt-2 text-xs text-stone-600 dark:border-stone-800 dark:text-stone-400">
            {visibleItems.map((item) => (
              <span key={item.id} className="flex items-center gap-1.5">
                <span className="h-1 w-1 shrink-0 rounded-full bg-current" />
                <span className={`truncate ${item.is_checked ? 'line-through' : ''}`}>{item.name}</span>
              </span>
            ))}
            {hiddenCount > 0 && <span className="block pl-2.5">+{hiddenCount}개 더</span>}
            {!visibleItems.length && <span>아이템 없음</span>}
          </span>
        </button>

        {editing && (
          <input
            autoFocus
            value={editValue}
            onChange={(event) => setEditValue(event.target.value)}
            onFocus={(event) => event.target.select()}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault()
                if (event.key === 'Escape') setEditing(false)
                else commitEdit()
                // Restore focus after the rename field has unmounted.
                requestAnimationFrame(() => moreButtonRef.current?.focus())
              }
            }}
            className="absolute inset-x-3.5 top-3.5 min-w-0 w-[calc(100%-1.75rem)] border-b-2 border-accent-700 bg-transparent text-base font-semibold leading-7 text-stone-800 outline-none dark:border-accent-300 dark:text-stone-100"
            aria-label="목록 이름 수정"
          />
        )}

        <div
          ref={actionsRef}
          hidden={editing}
          className="absolute right-1.5 top-1.5"
          onKeyDown={(event) => {
            if (showActions && event.key === 'Escape') {
              event.preventDefault()
              setShowActions(false)
              moreButtonRef.current?.focus()
            }
          }}
        >
          <button
            type="button"
            ref={moreButtonRef}
            aria-label={`${list.name} 더보기`}
            aria-expanded={showActions}
            aria-controls={showActions ? actionsId : undefined}
            onClick={() => setShowActions((open) => !open)}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-stone-600 hover:bg-stone-200 focus-visible:outline-2 focus-visible:outline-accent-700 dark:text-stone-400 dark:hover:bg-stone-800 dark:focus-visible:outline-accent-300"
          >
            <Ellipsis size={19} aria-hidden="true" />
          </button>
          {showActions && (
            <div
              id={actionsId}
              role="group"
              aria-label={`${list.name} 목록 관리`}
              className="absolute right-0 top-full z-10 w-32 overflow-hidden rounded-xl border border-stone-200 bg-white text-sm text-stone-700 shadow-lg dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
            >
              <button
                type="button"
                onClick={() => {
                  setShowActions(false)
                  setEditValue(list.name)
                  setEditing(true)
                }}
                className="flex min-h-11 w-full items-center gap-2 px-3 hover:bg-stone-100 focus-visible:outline-offset-[-3px] dark:hover:bg-stone-700"
              >
                <Pencil size={15} aria-hidden="true" />이름 수정
              </button>
              <button
                type="button"
                onClick={() => {
                  moreButtonRef.current?.focus()
                  setShowActions(false)
                  setConfirming(true)
                }}
                className="flex min-h-11 w-full items-center gap-2 border-t border-stone-100 px-3 text-red-700 hover:bg-red-50 focus-visible:outline-offset-[-3px] dark:border-stone-700 dark:text-red-400 dark:hover:bg-red-950/50"
              >
                <Trash2 size={15} aria-hidden="true" />목록 삭제
              </button>
            </div>
          )}
        </div>
      </div>

      {confirming && (
        <div
          ref={dialogRef}
          role="dialog"
          tabIndex={-1}
          aria-modal="true"
          aria-labelledby={modalTitleId}
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 pb-16 sm:pb-4"
        >
          <div className="absolute inset-0 bg-black/40" onClick={() => setConfirming(false)} />
          <div className="relative bg-stone-50 dark:bg-stone-900 rounded-2xl w-full sm:max-w-xs p-6 shadow-xl">
            <p id={modalTitleId} className="font-semibold text-stone-800 dark:text-stone-100 mb-1">리마인더 삭제</p>
            <p className="text-sm text-stone-600 dark:text-stone-400 mb-6">
              &ldquo;{list.name}&rdquo;을(를) 삭제할까요?
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                data-autofocus
                onClick={() => setConfirming(false)}
                className="flex-1 py-2.5 rounded-xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-semibold text-sm transition-colors hover:bg-stone-200 dark:hover:bg-stone-700"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirming(false)
                  onDelete(list.id)
                }}
                className="flex-1 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-semibold text-sm transition-colors"
                aria-label="삭제 확인"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
