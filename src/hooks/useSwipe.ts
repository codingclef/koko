import { useRef } from 'react'
import type React from 'react'

interface UseSwipeOptions {
  onSwipeLeft?: () => void
  onSwipeRight?: () => void
  threshold?: number
  requireSingleTouch?: () => boolean
}

export function useSwipe({ onSwipeLeft, onSwipeRight, threshold = 50, requireSingleTouch }: UseSwipeOptions) {
  const startX = useRef(0)
  const startY = useRef(0)
  const trackingSingleTouch = useRef(false)

  const onTouchStart = (e: React.TouchEvent) => {
    if (requireSingleTouch?.()) {
      trackingSingleTouch.current = e.touches.length === 1
      if (!trackingSingleTouch.current) return
    }
    startX.current = e.touches[0].clientX
    startY.current = e.touches[0].clientY
  }

  const onTouchCancel = () => {
    if (requireSingleTouch?.()) trackingSingleTouch.current = false
  }

  const onTouchEnd = (e: React.TouchEvent) => {
    if (requireSingleTouch?.()) {
      const active = trackingSingleTouch.current
      trackingSingleTouch.current = false
      if (!active || e.touches.length !== 0 || e.changedTouches.length !== 1) return
    }

    const deltaX = e.changedTouches[0].clientX - startX.current
    const deltaY = e.changedTouches[0].clientY - startY.current

    if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) return

    if (deltaX < 0) onSwipeLeft?.()
    else onSwipeRight?.()
  }

  return { onTouchStart, onTouchEnd, onTouchCancel }
}
