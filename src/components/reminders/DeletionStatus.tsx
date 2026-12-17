'use client'

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'

type Message = '목록을 삭제했어요' | '항목을 삭제했어요'
interface Notice {
  id: number
  message: Message
}

export interface DeletionStatusHandle {
  announce: (message: Message) => void
}

export function DeletionStatus({
  ref,
  position,
}: {
  ref: Ref<DeletionStatusHandle>
  position: 'tab' | 'detail'
}) {
  const [notices, setNotices] = useState<Notice[]>([])
  const [betweenNotices, setBetweenNotices] = useState(false)
  const nextId = useRef(0)
  // The caller compares handles captured before the write and after its response.
  // Removing this region when its screen is closed also discards queued announcements.
  useImperativeHandle(ref, () => ({
    announce(message) {
      if (document.visibilityState === 'hidden') return
      const notice = { id: ++nextId.current, message }
      setNotices((previous) => [...previous, notice])
    },
  }), [])

  const current = notices[0]
  useEffect(() => {
    if (!current || betweenNotices) return
    const timer = window.setTimeout(() => {
      setBetweenNotices(true)
      setNotices((previous) => previous.slice(1))
    }, 2200)
    return () => window.clearTimeout(timer)
  }, [betweenNotices, current])

  useEffect(() => {
    if (!betweenNotices) return
    // Separate identical announcements with an empty live-region update.
    const timer = window.setTimeout(() => setBetweenNotices(false), 120)
    return () => window.clearTimeout(timer)
  }, [betweenNotices])

  return (
    <div
      role="status"
      aria-atomic="true"
      className={`pointer-events-none inset-x-4 z-40 flex justify-center ${position === 'tab' ? 'fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))]' : 'absolute bottom-16'}`}
    >
      {current && !betweenNotices && (
        <span key={current.id} className="max-w-full rounded-full border border-stone-700 bg-stone-800 px-4 py-2 text-center text-sm font-medium text-stone-50 shadow-md">
          {current.message}
        </span>
      )}
    </div>
  )
}
