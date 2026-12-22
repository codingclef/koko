'use client'

import { useId } from 'react'
import { useModalFocus } from '@/hooks/useModalFocus'
import { RELEASE_NOTES } from '@/lib/release-notes'

interface Props {
  onClose: () => void
}

export function ReleaseNotesSheet({ onClose }: Props) {
  const titleId = useId()
  const dialogRef = useModalFocus(onClose)

  return (
    <div
      data-testid="release-notes-backdrop"
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-stone-950/40 [&[inert]]:opacity-0"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="mx-auto flex max-h-[82dvh] w-full max-w-lg flex-col rounded-t-2xl border-t border-stone-200/80 bg-white pb-safe outline-none dark:border-stone-800 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-3 pb-1">
          <div className="h-1 w-10 rounded-full bg-stone-200 dark:bg-stone-700" />
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 px-5 py-2 dark:border-stone-800">
          <h2 id={titleId} className="text-lg font-bold text-stone-900 dark:text-stone-100">
            업데이트 내역
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-xl px-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            닫기
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pb-6 divide-y divide-stone-200/80 dark:divide-stone-800">
          {RELEASE_NOTES.map((note) => (
            <section key={note.version} className="py-4 last:pb-2">
              <h3 className="mb-2 text-base font-bold text-stone-900 dark:text-stone-100">
                v{note.version}
              </h3>
              <ul className="list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-stone-700 marker:text-stone-400 dark:text-stone-300 dark:marker:text-stone-500">
                {note.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
