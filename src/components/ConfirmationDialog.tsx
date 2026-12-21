'use client'

import { useId, useRef, type ReactNode } from 'react'
import { useModalFocus } from '@/hooks/useModalFocus'

interface Props {
  title: string
  description: ReactNode
  confirmLabel: string
  confirmAriaLabel?: string
  layout: 'tab' | 'detail'
  onCancel: () => void
  onConfirm: () => void
  trigger?: () => HTMLElement | null
  fallbackFocus?: () => HTMLElement | null
  restoreAfterConfirm?: boolean
  strongDanger?: boolean
}

export function ConfirmationDialog({
  title,
  description,
  confirmLabel,
  confirmAriaLabel,
  layout,
  onCancel,
  onConfirm,
  trigger,
  fallbackFocus,
  restoreAfterConfirm = true,
  strongDanger = false,
}: Props) {
  const titleId = useId()
  const descriptionId = useId()
  const submitted = useRef(false)
  const cancel = () => {
    if (!submitted.current) onCancel()
  }
  const dialogRef = useModalFocus(cancel, true, (opener) => {
    if (submitted.current && !restoreAfterConfirm) return []
    return [trigger?.() ?? opener, fallbackFocus?.() ?? null]
  })
  const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300'

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      tabIndex={-1}
      className={`fixed inset-0 z-[60] flex items-end justify-center p-4 sm:items-center sm:pb-4 ${layout === 'tab' ? 'pb-16' : 'pb-[max(1rem,env(safe-area-inset-bottom,0px))]'}`}
    >
      <div data-testid="confirmation-backdrop" aria-hidden="true" className="absolute inset-0 bg-black/40" onClick={cancel} />
      <div className="relative max-h-full w-full overflow-y-auto break-words rounded-2xl bg-stone-50 p-6 shadow-xl dark:bg-stone-900 sm:max-w-xs">
        <p id={titleId} className="mb-1 font-semibold text-stone-800 dark:text-stone-100">{title}</p>
        <p id={descriptionId} className={`mb-6 text-sm dark:text-stone-400 ${layout === 'detail' ? 'text-stone-500' : 'text-stone-600'}`}>{description}</p>
        <div className="flex gap-3">
          <button
            type="button"
            data-autofocus
            onClick={cancel}
            className={`min-h-11 flex-1 rounded-xl bg-stone-100 py-2.5 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700 ${focusRing}`}
          >
            취소
          </button>
          <button
            type="button"
            aria-label={confirmAriaLabel}
            onClick={() => {
              if (submitted.current) return
              submitted.current = true
              onConfirm()
            }}
            className={`min-h-11 flex-1 rounded-xl py-2.5 text-sm font-semibold text-white transition-colors ${strongDanger ? 'bg-red-700 hover:bg-red-800' : 'bg-red-500 hover:bg-red-600'} ${focusRing}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
