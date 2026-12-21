'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PHOTO_RELEASE_READY } from '@/lib/photo-cleanup-safety.mjs'
import { useRealtimeSync } from '@/hooks/useRealtimeSync'
import { Photos, clearShownPhotos, closePhotoScope, type PhotoReadScope } from '@/hooks/usePhoto'
import { photoCachePrefix, prunePhotoCache } from '@/lib/photo-cache'

type Props = { user: string; family: string | null; tab: string; children: ReactNode }

export function PhotoScope({ user, family, tab, children }: Props) {
  const enabled = Boolean(PHOTO_RELEASE_READY && family && process.env.NEXT_PUBLIC_KOKO_PHOTOS === '1')
  const [revision, invalidate] = useState(0)
  const [visible, setVisible] = useState(true)
  const activeScope = useRef<PhotoReadScope | null>(null)
  const removeVisibleBlobs = useCallback(() => {
    if (activeScope.current) closePhotoScope(activeScope.current)
    clearShownPhotos()
  }, [])
  // Revalidation keeps the current image until the server answers; hiding removes it at once.
  const reload = useCallback(() => {
    if (activeScope.current) closePhotoScope(activeScope.current, true)
    invalidate(v => v+1)
  }, [])
  useEffect(() => {
    if (!enabled || !family) return
    // Another account or family must never see this device copy.
    void prunePhotoCache(photoCachePrefix(user, family))
    return clearShownPhotos
  }, [enabled, family, user])
  const announce = useRealtimeSync(enabled ? `family_photos_${family}` : null, reload)
  const refresh = useCallback((notify: boolean) => {
    reload()
    if (notify) announce()
  }, [announce, reload])
  useEffect(() => {
    if (!enabled) return
    const hide = () => {
      removeVisibleBlobs()
      setVisible(false)
    }
    const resume = () => {
      if (document.hidden || navigator.onLine === false) { hide(); return }
      setVisible(true)
      reload()
    }
    const change = () => document.hidden ? hide() : resume()
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', resume)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', change)
    window.addEventListener('offline', hide)
    window.addEventListener('online', resume)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', change)
      window.removeEventListener('offline', hide)
      window.removeEventListener('online', resume)
    }
  }, [enabled, reload, removeVisibleBlobs])
  const scope = useMemo(() => !enabled || !family ? null :
    { user, family, tab, visible, revision, refresh, cache: new Map() },
  [enabled, family, user, tab, visible, revision, refresh])
  useLayoutEffect(() => {
    activeScope.current = scope
    return () => {
      if (scope) closePhotoScope(scope, true)
      if (activeScope.current === scope) activeScope.current = null
    }
  }, [scope])
  return <Photos.Provider value={scope}>{children}</Photos.Provider>
}
