'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { User } from '@supabase/supabase-js'

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [authGeneration, setAuthGeneration] = useState(0)
  const currentGeneration = useRef(0)
  const actor = useRef<string | null>(null)
  const isAuthGenerationCurrent = useCallback((generation: number) => currentGeneration.current === generation, [])

  useEffect(() => {
    let active = true
    let sawAuthEvent = false
    const commit = (next: User | null, signedOut = false) => {
      if (!active) return
      const nextActor = next?.id ?? null
      if (actor.current !== nextActor || signedOut) {
        actor.current = nextActor
        // Invalidate asynchronous UI work at the auth event, before its React render.
        setAuthGeneration(++currentGeneration.current)
      }
      setUser(next)
    }
    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!sawAuthEvent) commit(session?.user ?? null)
      } catch (e) {
        if (active) console.error('[useAuth] unexpected error:', e)
      } finally {
        if (active) setLoading(false)
      }
    }

    void initAuth()

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      sawAuthEvent = true
      commit(event === 'SIGNED_OUT' ? null : session?.user ?? null, event === 'SIGNED_OUT')
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  return { user, loading, authGeneration, isAuthGenerationCurrent }
}
