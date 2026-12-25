'use client'

import { WifiOff } from 'lucide-react'
import { formatOfflineSyncTime, useOfflineMode } from '@/hooks/useOfflineMode'

export function OfflineBanner() {
  const { isOffline, lastSyncedAt } = useOfflineMode()
  if (!isOffline) return null

  const syncLabel = formatOfflineSyncTime(lastSyncedAt)

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="flex shrink-0 items-center justify-center gap-1.5 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/70 dark:text-amber-200"
    >
      <WifiOff size={13} aria-hidden="true" className="shrink-0" />
      <span>
        오프라인 · 읽기 전용{syncLabel ? ` · 마지막 동기화 ${syncLabel}` : ''}
      </span>
    </div>
  )
}
