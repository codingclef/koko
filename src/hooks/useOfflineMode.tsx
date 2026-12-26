'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export interface OfflineModeValue {
  /** True when the browser reports offline OR the shell fell back to cached offline data. */
  isOffline: boolean
  /** True when the browser itself reports navigator.onLine === false. */
  isNavigatorOffline: boolean
  /** Timestamp (ms) of the latest successful server sync or cached snapshot timestamp. */
  lastSyncedAt: number | null
  /** Record a fresh server sync timestamp and clear any forced offline fallback flag. */
  markSynced: (timestamp?: number) => void
  /** Enter offline read-only fallback mode (e.g. Lie-Fi / timeout) with snapshot timestamp. */
  enterOfflineFallback: (snapshotTimestamp?: number | null) => void
}

const defaultOfflineMode: OfflineModeValue = {
  isOffline: false,
  isNavigatorOffline: false,
  lastSyncedAt: null,
  markSynced: () => {},
  enterOfflineFallback: () => {},
}

const OfflineModeContext = createContext<OfflineModeValue>(defaultOfflineMode)

export function formatOfflineSyncTime(timestamp: number | null, now = new Date()): string | null {
  if (!timestamp || !Number.isFinite(timestamp)) return null
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return null

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')

  if (sameDay) return `${hours}:${minutes}`
  return `${date.getMonth() + 1}/${date.getDate()} ${hours}:${minutes}`
}

export function OfflineModeProvider({ children }: { children: ReactNode }) {
  const [isNavigatorOffline, setIsNavigatorOffline] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return false
    return navigator.onLine === false
  })
  const [fallbackOffline, setFallbackOffline] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleOnline = () => {
      setIsNavigatorOffline(false)
      setFallbackOffline(false)
    }
    const handleOffline = () => {
      setIsNavigatorOffline(true)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  const markSynced = useCallback((timestamp = Date.now()) => {
    setFallbackOffline(false)
    setLastSyncedAt((prev) => (prev === null || timestamp > prev ? timestamp : prev))
  }, [])

  const enterOfflineFallback = useCallback((snapshotTimestamp?: number | null) => {
    setFallbackOffline(true)
    if (typeof snapshotTimestamp === 'number' && Number.isFinite(snapshotTimestamp)) {
      setLastSyncedAt((prev) => (prev === null ? snapshotTimestamp : prev))
    }
  }, [])

  const value = useMemo<OfflineModeValue>(() => ({
    isOffline: isNavigatorOffline || fallbackOffline,
    isNavigatorOffline,
    lastSyncedAt,
    markSynced,
    enterOfflineFallback,
  }), [enterOfflineFallback, fallbackOffline, isNavigatorOffline, lastSyncedAt, markSynced])

  return (
    <OfflineModeContext.Provider value={value}>
      {children}
    </OfflineModeContext.Provider>
  )
}

export function useOfflineMode(): OfflineModeValue {
  return useContext(OfflineModeContext)
}
