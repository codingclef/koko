'use client'

import { useEffect, useRef, useState } from 'react'
import { Clock3, GripVertical, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReminderItem as ReminderItemType } from '@/lib/reminder-lists'

interface Props {
  item: ReminderItemType
  listType: 'strikethrough' | 'delete'
  onCheck: (itemId: string, checked: boolean) => void
  onDelete: (itemId: string) => void
  onRename: (itemId: string, name: string) => Promise<boolean | void> | boolean | void
  isEditing?: boolean
  onEditStart?: (itemId: string) => void
  onEditEnd?: (itemId: string) => void
  onAdvanceEdit?: (itemId: string) => void
  draggable?: boolean
  dragDisabled?: boolean
  pending?: boolean
}

export function ReminderItem({
  item,
  listType,
  onCheck,
  onDelete,
  onRename,
  isEditing,
  onEditStart,
  onEditEnd,
  onAdvanceEdit,
  draggable = false,
  dragDisabled = false,
  pending = false,
}: Props) {
  const [internalEditing, setInternalEditing] = useState(false)
  const [editValue, setEditValue] = useState(item.name)
  const committingRef = useRef(false)
  const composingRef = useRef(false)
  const wasEditingRef = useRef(false)
  const editing = isEditing ?? internalEditing

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.id,
    disabled: { draggable: !draggable || dragDisabled || pending, droppable: !draggable },
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
  }

  const handleNameClick = () => {
    setEditValue(item.name)
    if (onEditStart) {
      onEditStart(item.id)
    } else {
      setInternalEditing(true)
    }
  }

  useEffect(() => {
    if (editing && !wasEditingRef.current) {
      setEditValue(item.name)
    }
    wasEditingRef.current = editing
  }, [editing, item.name])

  const endEditing = () => {
    if (onEditEnd) {
      onEditEnd(item.id)
    } else {
      setInternalEditing(false)
    }
  }

  const commitEdit = async (advanceAfterSave = false) => {
    if (committingRef.current) return
    const trimmed = editValue.trim()
    if (!trimmed) {
      setEditValue(item.name)
      endEditing()
      return
    }

    if (trimmed === item.name) {
      if (advanceAfterSave && onAdvanceEdit) {
        onAdvanceEdit(item.id)
      } else {
        endEditing()
      }
      return
    }

    committingRef.current = true
    try {
      const renamed = await onRename(item.id, trimmed)
      if (renamed === false) return

      if (advanceAfterSave && onAdvanceEdit) {
        onAdvanceEdit(item.id)
      } else {
        endEditing()
      }
    } finally {
      committingRef.current = false
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void commitEdit(true)
    }
    if (e.key === 'Escape') {
      setEditValue(item.name)
      endEditing()
    }
  }

  const handleCheck = () => {
    if (!editing) onCheck(item.id, !item.is_checked)
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      aria-busy={pending || undefined}
      className="group flex items-center gap-3 rounded-xl px-4 py-3"
    >
      {draggable && (
        <button
          {...attributes}
          {...listeners}
          disabled={dragDisabled || pending}
          className="flex-shrink-0 -ml-2 p-2 text-stone-600 dark:text-stone-400 touch-none cursor-grab active:cursor-grabbing disabled:opacity-50 disabled:cursor-default"
          aria-label="드래그 핸들"
        >
          <GripVertical size={16} />
        </button>
      )}

      <button
        onClick={handleCheck}
        disabled={pending}
        aria-label={item.is_checked ? '체크 해제' : '체크'}
        className="flex-shrink-0 p-2.5 -m-2.5 rounded-full disabled:opacity-50"
      >
        <span
          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
            item.is_checked
              ? 'bg-accent-700 border-accent-700 text-white dark:bg-accent-300 dark:border-accent-300 dark:text-stone-950'
              : 'border-stone-500 dark:border-stone-400 hover:border-accent-700 dark:hover:border-accent-300'
          }`}
        >
          {item.is_checked && (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      </button>

      {editing ? (
        <input
          autoFocus
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onFocus={(e) => {
            const len = e.target.value.length
            e.target.setSelectionRange(len, len)
          }}
          onBlur={() => {
            if (!committingRef.current) void commitEdit(false)
          }}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { composingRef.current = false }}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 pwa-focus-min text-stone-800 dark:text-stone-100 bg-transparent border-b border-accent-400 outline-none"
          aria-label="아이템 이름 수정"
        />
      ) : (
        <span
          onClick={pending ? undefined : handleNameClick}
          className={`min-w-0 flex-1 ${pending ? '' : 'cursor-text'} ${
            item.is_checked && listType === 'strikethrough'
              ? 'line-through text-stone-600 dark:text-stone-400'
              : 'text-stone-800 dark:text-stone-100'
          }`}
        >
          {item.name}
        </span>
      )}

      {pending ? (
        <span className="flex shrink-0 items-center gap-1 text-xs text-stone-600 dark:text-stone-400">
          <Clock3 size={13} className="text-accent-700 dark:text-accent-300" aria-hidden="true" />
          저장 중
        </span>
      ) : (
        <button
          onClick={(event) => {
            // Touch browsers do not always focus the button that opened the dialog.
            event.currentTarget.focus({ preventScroll: true })
            onDelete(item.id)
          }}
          className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 -my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-stone-600 dark:text-stone-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-30"
          aria-label="삭제"
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  )
}
