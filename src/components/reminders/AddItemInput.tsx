'use client'

import { forwardRef, useRef, useState } from 'react'
import { CircleAlert, Plus, X } from 'lucide-react'

type AddItem = (name: string) => Promise<boolean>
type FailedDraft = { id: number; text: string; submit: AddItem }

interface Props {
  onAdd: AddItem
  onCancelEmpty?: () => void
  inline?: boolean
  testId?: string
}

export const AddItemInput = forwardRef<HTMLInputElement, Props>(function AddItemInput(
  { onAdd, onCancelEmpty, inline = false, testId },
  ref
) {
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [isComposing, setIsComposing] = useState(false)
  const [restoredError, setRestoredError] = useState(false)
  const [failedDrafts, setFailedDrafts] = useState<FailedDraft[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const draftRef = useRef('')
  const savingRef = useRef(false)
  const composingRef = useRef(false)
  const suppressSubmitRef = useRef(false)
  const failedSequence = useRef(0)

  const setRefs = (node: HTMLInputElement | null) => {
    inputRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }

  const updateDraft = (nextValue: string) => {
    draftRef.current = nextValue
    setValue(nextValue)
  }

  const save = async (text: string, submit: AddItem, failedId?: number) => {
    if (!text.trim() || savingRef.current || composingRef.current) return
    savingRef.current = true
    setLoading(true)
    if (failedId === undefined) {
      updateDraft('')
      setRestoredError(false)
    }

    let created = false
    try {
      created = await submit(text.trim())
    } catch {
      // Treat rejection like a failed response so the submitted text stays recoverable.
    } finally {
      if (failedId !== undefined) {
        if (created) setFailedDrafts((drafts) => drafts.filter((draft) => draft.id !== failedId))
      } else if (!created) {
        if (!draftRef.current && !composingRef.current) {
          updateDraft(text)
          setRestoredError(true)
        } else {
          const failed = { id: ++failedSequence.current, text, submit }
          setFailedDrafts((drafts) => [...drafts, failed])
        }
      }
      savingRef.current = false
      setLoading(false)
    }
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (suppressSubmitRef.current || composingRef.current || savingRef.current) return
    if ((e.nativeEvent as SubmitEvent).submitter) inputRef.current?.focus()
    void save(draftRef.current, onAdd)
  }

  const preserveSession = loading || isComposing || restoredError || failedDrafts.length > 0
  const warningClass = 'mx-4 mt-1.5 mb-0.5 flex items-center gap-2.5 rounded-xl border border-red-100 bg-red-50 py-1 pr-1 pl-3 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
  const retryClass = 'min-h-11 shrink-0 rounded-lg px-1.5 text-[13px] font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-[-2px] disabled:opacity-50'

  return (
    <div
      data-reminder-add-session
      data-preserve-session={preserveSession || undefined}
      onBlur={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
        if (!preserveSession && !savingRef.current && !composingRef.current && !draftRef.current.trim()) onCancelEmpty?.()
      }}
    >
      {restoredError && (
        <div className={warningClass}>
          <CircleAlert aria-hidden="true" size={17} className="shrink-0" />
          <div role="status" className="min-w-0 flex-1 py-1 break-words">
            <p className="text-sm font-semibold">아이템을 저장하지 못했어요</p>
            <p className="text-xs">입력칸에 원래 내용을 돌려놨어요.</p>
          </div>
          <button type="button" className={retryClass} disabled={loading || isComposing || !value.trim()} onClick={() => void save(draftRef.current, onAdd)}>
            다시 시도
          </button>
        </div>
      )}
      {failedDrafts.map((draft) => (
        <div className={warningClass} key={draft.id}>
          <CircleAlert aria-hidden="true" size={17} className="shrink-0" />
          <div role="status" className="min-w-0 flex-1 py-1 break-words">
            <p className="text-sm font-semibold">‘{draft.text.trim()}’ 저장 실패</p>
            <p className="text-xs">아래에 쓰던 내용은 그대로예요.</p>
          </div>
          <button type="button" className={retryClass} disabled={loading || isComposing} aria-label={draft.text.trim() + ' 다시 시도'} onClick={() => void save(draft.text, draft.submit, draft.id)}>
            다시 시도
          </button>
          <button type="button" disabled={loading} aria-label={'실패한 ' + draft.text.trim() + ' 버리기'} className="-ml-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-[-2px] disabled:opacity-50" onClick={() => setFailedDrafts((drafts) => drafts.filter((entry) => entry.id !== draft.id))}>
            <X aria-hidden="true" size={16} />
          </button>
        </div>
      ))}
      <form onSubmit={handleSubmit} data-testid={testId} className={inline ? 'flex items-center gap-3 px-4 py-3' : 'flex gap-2 px-4 py-3'}>
        {inline && <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded-full border-2 border-stone-300 dark:border-stone-600" />}
        <input
          ref={setRefs}
          type="text"
          value={value}
          onChange={(e) => {
            updateDraft(e.target.value)
            if (!e.target.value) setRestoredError(false)
          }}
          onCompositionStart={() => {
            composingRef.current = true
            setIsComposing(true)
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false
            setIsComposing(false)
            updateDraft(e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            // Some browsers dispatch a form submit on the Enter that finalizes IME.
            const native = e.nativeEvent
            const imeEnter = e.key === 'Enter' && (composingRef.current || native.isComposing || native.keyCode === 229)
            suppressSubmitRef.current = imeEnter
            if (imeEnter) window.setTimeout(() => { suppressSubmitRef.current = false }, 0)
          }}
          aria-busy={loading}
          aria-label="아이템 추가"
          placeholder="아이템 추가..."
          className={inline
            ? 'min-w-0 flex-1 border-b border-transparent bg-transparent py-1 text-base text-stone-900 placeholder-stone-400 outline-none focus:border-accent-500 dark:text-stone-100 dark:focus:border-accent-300'
            : 'flex-1 px-4 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:ring-2 focus:ring-accent-300 dark:focus:ring-accent-500 transition text-base'}
        />
        {!inline && (
          <button type="submit" disabled={!value.trim() || loading} className="p-2.5 rounded-xl bg-accent-400 hover:bg-accent-500 disabled:bg-stone-200 dark:disabled:bg-stone-700 text-white disabled:text-stone-400 transition-colors shrink-0" aria-label="추가">
            <Plus size={20} />
          </button>
        )}
      </form>
      {loading && <p className="-mt-1.5 mr-4 pb-2 pl-[3.25rem] text-xs text-stone-600 dark:text-stone-400">첫 항목이 저장되면 Enter로 추가</p>}
    </div>
  )
})
