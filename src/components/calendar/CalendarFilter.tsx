'use client'

import { useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { useOfflineMode } from '@/hooks/useOfflineMode'
import type { Calendar } from '@/lib/calendar'
import { getSolidLabelInk, toDisplayColor } from '@/lib/label-colors'

const LONG_PRESS_MS = 500

interface Props {
  calendars: Calendar[]
  loading?: boolean
  activeIds: Set<string>
  onToggle: (id: string) => void
  onAdd: () => void
  onEdit: (calendar: Calendar) => void
}

export function CalendarFilter({ calendars, loading = false, activeIds, onToggle, onAdd, onEdit }: Props) {
  const { isOffline } = useOfflineMode()
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const didLongPressRef = useRef(false)

  const startPress = (cal: Calendar) => {
    didLongPressRef.current = false
    timerRef.current = setTimeout(() => {
      didLongPressRef.current = true
      onEdit(cal)
    }, LONG_PRESS_MS)
  }

  const cancelPress = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = null
  }
  useEffect(() => cancelPress, [])

  const handleClick = (cal: Calendar) => {
    if (didLongPressRef.current) return
    onToggle(cal.id)
  }

  if (loading) {
    return (
      <div
        className="flex h-8 items-center gap-2 overflow-hidden pb-1"
        role="status"
        aria-label="캘린더 목록을 불러오는 중"
      >
        {[72, 60, 84].map((width) => (
          <span
            key={width}
            className="h-7 shrink-0 animate-pulse rounded-full bg-stone-100 dark:bg-stone-800"
            style={{ width }}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
      {calendars.map((cal) => {
        const active = activeIds.size === 0 || activeIds.has(cal.id)
        const color = toDisplayColor(cal.color)
        const ink = getSolidLabelInk(color)
        return (
          <button
            key={cal.id}
            type="button"
            aria-pressed={active}
            onMouseDown={() => startPress(cal)}
            onMouseUp={cancelPress}
            onMouseLeave={cancelPress}
            onTouchStart={() => startPress(cal)}
            onTouchEnd={cancelPress}
            onTouchCancel={cancelPress}
            onClick={() => handleClick(cal)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors border -outline-offset-2 ${
              active
                ? 'border-transparent'
                : 'bg-transparent text-stone-600 dark:text-stone-400 border-stone-200 dark:border-stone-700'
            }`}
            style={active ? { backgroundColor: color, color: ink } : undefined}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: active ? ink : color, opacity: active ? 0.65 : 1 }}
            />
            {cal.name}
          </button>
        )
      })}
      <button
        type="button"
        aria-label="캘린더 추가"
        onClick={onAdd}
        disabled={isOffline}
        className="flex items-center justify-center w-8 h-8 rounded-full border border-dashed border-stone-300 dark:border-stone-600 text-stone-600 dark:text-stone-400 shrink-0 -outline-offset-2 disabled:opacity-40"
      >
        <Plus size={14} />
      </button>
    </div>
  )
}
