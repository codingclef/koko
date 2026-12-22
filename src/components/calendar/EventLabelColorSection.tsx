'use client'

import type { RefObject } from 'react'
import { Check, ChevronRight, Tag } from 'lucide-react'
import {
  getEventLabelStyle,
  LABEL_COLORS,
  LABEL_COLOR_NAMES,
  toEventLabelDisplayColor,
  VIVID_LABEL_COLORS,
} from '@/lib/label-colors'

interface Props {
  labelColor: string | null
  labelKind: 'solid' | 'timed'
  open: boolean
  pickerId: string
  triggerRef: RefObject<HTMLButtonElement | null>
  onToggle: () => void
  onSelect: (color: string | null) => void
}

export function EventLabelColorSection({
  labelColor,
  labelKind,
  open,
  pickerId,
  triggerRef,
  onToggle,
  onSelect,
}: Props) {
  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? pickerId : undefined}
        className="grid min-h-14 w-full grid-cols-[3.25rem_1fr_auto] items-center border-b border-stone-200/70 text-left dark:border-stone-900 sm:min-h-16 sm:grid-cols-[4.5rem_1fr_auto]"
      >
        <div className="flex justify-center text-stone-600 dark:text-stone-400">
          <Tag size={22} strokeWidth={1.8} />
        </div>
        <span className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">라벨</span>
        <div className="mr-4 flex items-center gap-2 text-right sm:mr-6">
          {labelColor ? (
            <>
              <span
                className="event-label-tone h-5 w-5 rounded-full shrink-0 sm:h-6 sm:w-6"
                style={getEventLabelStyle(labelColor, labelKind) ?? { backgroundColor: toEventLabelDisplayColor(labelColor) }}
              />
              <span className="text-sm font-semibold text-stone-600 dark:text-stone-400">
                {LABEL_COLOR_NAMES[labelColor] ?? labelColor}
              </span>
            </>
          ) : (
            <span className="text-sm font-semibold text-stone-600 dark:text-stone-400">
              캘린더 색상 사용
            </span>
          )}
          <ChevronRight aria-hidden size={18} className={`text-stone-600 dark:text-stone-400 ${open ? 'rotate-90' : ''}`} />
        </div>
      </button>

      {open && (
        <div id={pickerId} className="border-b border-stone-200/70 px-6 py-4 dark:border-stone-900">
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
            title="캘린더 색상 사용"
            aria-pressed={labelColor === null}
          >
            <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 bg-gradient-to-br from-stone-200 to-stone-400 dark:from-stone-600 dark:to-stone-800 ${
              labelColor === null ? 'border-stone-600 dark:border-stone-300' : 'border-stone-200 dark:border-stone-700'
            }`}>
              {labelColor === null && <Check size={12} className="text-stone-950 dark:text-white" strokeWidth={2.5} />}
            </span>
            캘린더 색상 사용
          </button>

          <p id={`${pickerId}-base`} className="mb-1 mt-3 text-xs font-semibold text-stone-600 dark:text-stone-400">
            파스텔
          </p>
          <div role="group" aria-labelledby={`${pickerId}-base`} className="grid grid-cols-4 min-[320px]:grid-cols-6">
            {LABEL_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => onSelect(color)}
                className="grid min-h-11 w-full place-items-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
                title={LABEL_COLOR_NAMES[color]}
                aria-label={LABEL_COLOR_NAMES[color]}
                aria-pressed={labelColor === color}
              >
                <span aria-hidden="true" className={`event-label-tone flex size-8 items-center justify-center rounded-full border-2 ${
                  labelColor === color ? 'scale-110 border-stone-800 dark:border-white' : 'border-transparent'
                }`} style={getEventLabelStyle(color, labelKind)}>
                  {labelColor === color && <Check size={16} strokeWidth={2.5} />}
                </span>
              </button>
            ))}
          </div>

          <p id={`${pickerId}-vivid`} className="mb-1 mt-4 border-t border-stone-200/70 pt-3 text-xs font-semibold text-stone-600 dark:border-stone-800 dark:text-stone-400">
            비비드
          </p>
          <div role="group" aria-labelledby={`${pickerId}-vivid`} className="grid grid-cols-3 min-[320px]:grid-cols-6">
            {VIVID_LABEL_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => onSelect(color)}
                className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-700 dark:focus-visible:outline-accent-300"
                title={LABEL_COLOR_NAMES[color]}
                aria-pressed={labelColor === color}
              >
                <span
                  aria-hidden="true"
                  className={`event-label-tone event-label-swatch-bordered flex size-8 items-center justify-center rounded-full ${labelColor === color ? 'outline-2 outline-offset-2 outline-stone-950 dark:outline-white' : ''}`}
                  style={getEventLabelStyle(color, labelKind)}
                >
                  {labelColor === color && <Check size={16} strokeWidth={2.5} />}
                </span>
                <span className="whitespace-nowrap text-[11px] font-medium leading-4 text-stone-900 dark:text-stone-100">
                  {LABEL_COLOR_NAMES[color]}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
