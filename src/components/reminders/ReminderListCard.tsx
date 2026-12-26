'use client'

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReminderList, ItemPreview, ReminderGroup } from '@/lib/reminder-lists'
import { toDisplayColor } from '@/lib/label-colors'
import { ConfirmationDialog } from '@/components/ConfirmationDialog'
import { useOfflineMode } from '@/hooks/useOfflineMode'

interface Props {
  list: ReminderList
  group?: ReminderGroup | null
  previewItems?: ItemPreview[]
  onDelete: (listId: string) => void
  onRename: (listId: string, name: string) => Promise<boolean>
  onOpen: (listId: string) => void
  fallbackFocus?: () => HTMLElement | null
  renameDrafts?: ReminderRenameDraftStore
}

type RenameDraft = {
  value: string
  open: boolean
  phase: 'editing' | 'saving' | 'unconfirmed'
  attempt?: symbol
}

// Created once by the existing user/family-keyed ReminderTab; never persisted.
export function createReminderRenameDraftStore() {
  const drafts = new Map<string, RenameDraft>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())
  return {
    get: (id: string) => drafts.get(id),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(id: string, draft: RenameDraft | undefined) {
      if (draft) drafts.set(id, draft)
      else if (!drafts.delete(id)) return
      notify()
    },
    retain(ids: ReadonlySet<string>) {
      let changed = false
      for (const id of drafts.keys()) if (!ids.has(id)) changed = drafts.delete(id) || changed
      if (changed) notify()
    },
    clear() {
      if (drafts.size === 0) return
      drafts.clear()
      notify()
    },
  }
}
export type ReminderRenameDraftStore = ReturnType<typeof createReminderRenameDraftStore>

export function ReminderListCard({ list, group, previewItems = [], onDelete, onRename, onOpen, fallbackFocus, renameDrafts }: Props) {
  const [showActions, setShowActions] = useState(false)
  const { isOffline } = useOfflineMode()
  const [confirming, setConfirming] = useState(false)
  const [localDrafts] = useState(createReminderRenameDraftStore)
  const store = renameDrafts ?? localDrafts
  const draft = useSyncExternalStore(store.subscribe, () => store.get(list.id), () => undefined)
  const editing = draft?.open === true
  const composingRef = useRef(false)
  const editInputRef = useRef<HTMLInputElement>(null)
  const focusEditOnOpenRef = useRef(false)
  useLayoutEffect(() => {
    if (!editing || !focusEditOnOpenRef.current) return
    focusEditOnOpenRef.current = false
    editInputRef.current?.focus()
  }, [editing])
  const actionsRef = useRef<HTMLDivElement>(null)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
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

  const closeEdit = (restoreFocus: boolean, discard: boolean, closeControl?: HTMLButtonElement) => {
    const current = store.get(list.id)
    if (!current) return
    const input = editInputRef.current
    const focused = document.activeElement
    const shouldRestore = restoreFocus && focused !== null && (focused === input || focused === closeControl)
    composingRef.current = false
    store.set(list.id, discard ? undefined : { ...current, open: false })
    if (shouldRestore) requestAnimationFrame(() => {
      if (document.activeElement === document.body && !store.get(list.id)?.open) moreButtonRef.current?.focus()
    })
  }

  const updateDraft = (value: string) => {
    const current = store.get(list.id)
    if (current?.phase === 'editing') store.set(list.id, { ...current, value })
  }

  const commitEdit = async (restoreFocus: boolean) => {
    const current = store.get(list.id)
    if (current?.phase !== 'editing' || !current.open || composingRef.current) return
    const trimmed = current.value.trim()
    if (!trimmed || trimmed === list.name) {
      closeEdit(restoreFocus, true)
      return
    }

    const attempt = Symbol('rename')
    store.set(list.id, { ...current, phase: 'saving', attempt })
    let confirmed = false
    try {
      confirmed = await onRename(list.id, trimmed)
    } catch {
      // A rejected response does not establish whether the server wrote anything.
    }
    const latest = store.get(list.id)
    if (latest?.attempt !== attempt) return
    if (confirmed) closeEdit(restoreFocus, true)
    else store.set(list.id, { ...latest, phase: 'unconfirmed', attempt: undefined })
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

        {editing && draft && (
          <input
            ref={editInputRef}
            value={draft.value}
            onChange={(event) => updateDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            onBlur={() => void commitEdit(false)}
            onCompositionStart={() => { composingRef.current = true }}
            onCompositionEnd={(event) => {
              composingRef.current = false
              updateDraft(event.currentTarget.value)
            }}
            readOnly={draft.phase !== 'editing'}
            aria-busy={draft.phase === 'saving' || undefined}
            aria-describedby={draft.phase !== 'editing' ? `list-rename-status-${list.id}` : undefined}
            onKeyDown={(event) => {
              if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault()
                if (event.key === 'Escape') {
                  closeEdit(true, draft.phase === 'editing')
                } else void commitEdit(true)
              }
            }}
            className="absolute inset-x-3.5 top-3.5 min-w-0 w-[calc(100%-1.75rem)] border-b-2 border-accent-700 bg-transparent text-base font-semibold leading-7 text-stone-800 outline-none dark:border-accent-300 dark:text-stone-100"
            aria-label="목록 이름 수정"
          />
        )}

        {editing && draft && draft.phase !== 'editing' && (
          <div className="rounded-xl border border-stone-200 px-3 py-2 text-xs dark:border-stone-800">
            <p id={`list-rename-status-${list.id}`} role="status">
              {draft.phase === 'saving'
                ? '저장을 확인하고 있어요. 편집을 닫아도 저장 요청이 취소되지는 않아요.'
                : '저장 여부를 확인할 수 없어요. 입력한 이름을 복사할 수 있어요.'}
            </p>
            <button type="button" className="min-h-11 font-semibold" onClick={(event) => closeEdit(true, false, event.currentTarget)}>편집 닫기</button>
            {draft.phase === 'unconfirmed' && (
              <button type="button" className="ml-3 min-h-11 font-semibold" onClick={(event) => closeEdit(true, true, event.currentTarget)}>입력 버리기</button>
            )}
          </div>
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
            disabled={isOffline}
            onClick={() => setShowActions((open) => !open)}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-stone-600 hover:bg-stone-200 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent-700 dark:text-stone-400 dark:hover:bg-stone-800 dark:focus-visible:outline-accent-300"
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
                  focusEditOnOpenRef.current = true
                  const current = store.get(list.id)
                  store.set(list.id, current ? { ...current, open: true } : {
                    value: list.name, open: true, phase: 'editing',
                  })
                }}
                className="flex min-h-11 w-full items-center gap-2 px-3 hover:bg-stone-100 focus-visible:outline-offset-[-3px] dark:hover:bg-stone-700"
              >
                <Pencil size={15} aria-hidden="true" />{draft ? '이전 이름 입력 보기' : '이름 수정'}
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
        <ConfirmationDialog
          title="리마인더 삭제"
          description={<>“{list.name}”을(를) 삭제할까요?</>}
          confirmLabel="삭제"
          confirmAriaLabel="삭제 확인"
          layout="tab"
          strongDanger
          trigger={() => moreButtonRef.current}
          fallbackFocus={fallbackFocus}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onDelete(list.id)
          }}
        />
      )}
    </>
  )
}
