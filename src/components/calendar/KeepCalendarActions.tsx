'use client'

export function KeepCalendarActions({ onKeep, onHide }: { onKeep: () => void; onHide?: () => void }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
      <div role="status" className="text-sm">
        <p className="font-semibold text-stone-900 dark:text-stone-50">일정을 그대로 유지해요</p>
        <p className="mt-2 text-stone-600 dark:text-stone-400">일정이 있는 캘린더는 삭제하지 않아요. 공개 범위와 알림은 그대로 유지됩니다.</p>
      </div>
      <button type="button" className="mt-4 min-h-11 w-full rounded-xl bg-accent-700 px-3 text-sm font-semibold text-white dark:bg-accent-300 dark:text-stone-950" onClick={onKeep}>
        그대로 두기
      </button>
      {onHide && (
        <button type="button" className="mt-2 min-h-11 w-full rounded-xl border border-stone-200 px-3 text-sm font-semibold text-accent-700 dark:border-stone-700 dark:text-accent-300" onClick={onHide}>
          이 브라우저에서만 숨기기
        </button>
      )}
    </div>
  )
}
