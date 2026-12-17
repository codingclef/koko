import { useRef } from 'react'
import type React from 'react'

interface UseSwipeOptions {
  onSwipeLeft?: () => void
  onSwipeRight?: () => void
  threshold?: number
}

export function useSwipe({ onSwipeLeft, onSwipeRight, threshold = 50 }: UseSwipeOptions) {
  const start = useRef<{ x: number; y: number } | null>(null)

  const onTouchStart = (e: React.TouchEvent) => {
    // In either display mode a second finger must not change months.
    const touch = e.touches.length === 1 ? e.touches[0] : null
    start.current = touch ? { x: touch.clientX, y: touch.clientY } : null
  }

  const onTouchCancel = () => {
    start.current = null
  }

  const onTouchEnd = (e: React.TouchEvent) => {
    const point = start.current
    start.current = null
    if (!point || e.touches.length > 0 || e.changedTouches.length !== 1) return

    const deltaX = e.changedTouches[0].clientX - point.x
    const deltaY = e.changedTouches[0].clientY - point.y

    if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) return

    if (deltaX < 0) onSwipeLeft?.()
    else onSwipeRight?.()
  }

  return { onTouchStart, onTouchEnd, onTouchCancel }
}
