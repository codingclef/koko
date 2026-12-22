'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { FamilyMember } from '@/lib/family'

export type FamilyMembersStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface FamilyMembersState {
  familyId: string | null
  members: FamilyMember[]
  status: FamilyMembersStatus
}

export interface LoadFamilyMembersOptions {
  force?: boolean
  silent?: boolean
  requireFresh?: boolean
}

type FamilyMembersFetcher = (familyId: string) => Promise<FamilyMember[]>

interface FamilyMembersStore {
  getSnapshot: (familyId: string | null) => FamilyMembersState
  subscribe: (listener: () => void) => () => void
  load: (
    familyId: string | null,
    fetcher: FamilyMembersFetcher,
    options?: LoadFamilyMembersOptions,
    onError?: (error: unknown) => void
  ) => Promise<FamilyMember[]>
  invalidate: (familyId: string | null, status?: 'idle' | 'error') => void
  updateDisplayName: (familyId: string | null, userId: string, displayName: string) => void
}

const EMPTY_READY_STATE: FamilyMembersState = {
  familyId: null,
  members: [],
  status: 'ready',
}

export function createFamilyMembersStore(): FamilyMembersStore {
  const cache = new Map<string, FamilyMember[]>()
  const requests = new Map<string, Promise<FamilyMember[]>>()
  const states = new Map<string, FamilyMembersState>()
  const listeners = new Set<() => void>()
  let generation = 0

  const notify = () => {
    listeners.forEach((listener) => listener())
  }

  const getOrCreateState = (familyId: string): FamilyMembersState => {
    const existing = states.get(familyId)
    if (existing) return existing
    const cached = cache.get(familyId)
    const initial: FamilyMembersState = {
      familyId,
      members: cached ?? [],
      status: cached ? 'ready' : 'idle',
    }
    states.set(familyId, initial)
    return initial
  }

  const setState = (familyId: string, next: FamilyMembersState) => {
    states.set(familyId, next)
    notify()
  }

  return {
    getSnapshot(familyId) {
      if (!familyId) return EMPTY_READY_STATE
      return getOrCreateState(familyId)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async load(
      familyId,
      fetcher,
      { force = false, silent = false, requireFresh = false } = {},
      onError
    ) {
      if (!familyId) return []

      // Access retries cannot reuse a read that started before access became uncertain.
      const readGeneration = requireFresh ? ++generation : generation
      const isCurrent = () => readGeneration === generation
      const inFlight = requireFresh ? undefined : requests.get(familyId)

      if (inFlight) {
        if (!silent) {
          const prev = getOrCreateState(familyId)
          setState(familyId, { ...prev, status: 'loading' })
        }
        try {
          return await inFlight
        } catch (error) {
          if (!silent && isCurrent()) {
            const prev = getOrCreateState(familyId)
            setState(familyId, { ...prev, status: 'error' })
          }
          throw error
        }
      }

      if (!force && !requireFresh) {
        const cached = cache.get(familyId)
        if (cached) {
          setState(familyId, { familyId, members: cached, status: 'ready' })
          return cached
        }
      }

      if (!silent) {
        const prev = getOrCreateState(familyId)
        setState(familyId, { familyId, members: prev.members, status: 'loading' })
      }

      const request = fetcher(familyId)
        .then((members) => {
          if (!isCurrent()) return members
          requests.delete(familyId)
          cache.set(familyId, members)
          setState(familyId, { familyId, members, status: 'ready' })
          return members
        })
        .catch((error) => {
          if (!isCurrent()) throw error
          requests.delete(familyId)
          onError?.(error)
          if (!silent) {
            const prev = getOrCreateState(familyId)
            setState(familyId, { ...prev, status: 'error' })
          }
          throw error
        })

      requests.set(familyId, request)
      return request
    },

    invalidate(familyId, status = 'error') {
      if (!familyId) return
      cache.delete(familyId)
      requests.delete(familyId)
      setState(familyId, { familyId, members: [], status })
    },

    updateDisplayName(familyId, userId, displayName) {
      if (!familyId) return
      const current = getOrCreateState(familyId)
      const nextMembers = current.members.map((member) =>
        member.user_id === userId ? { ...member, display_name: displayName } : member
      )
      if (cache.has(familyId)) {
        cache.set(familyId, nextMembers)
      }
      setState(familyId, { ...current, members: nextMembers })
    },
  }
}

const FamilyMembersContext = createContext<FamilyMembersStore | null>(null)

export function FamilyMembersProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createFamilyMembersStore)
  return (
    <FamilyMembersContext.Provider value={store}>
      {children}
    </FamilyMembersContext.Provider>
  )
}

export function useFamilyMembers(
  familyId: string | null,
  options: {
    fetcher: FamilyMembersFetcher
    autoLoad?: boolean
    onError?: (error: unknown) => void
  }
) {
  const { fetcher, autoLoad = false, onError } = options
  const sharedStore = useContext(FamilyMembersContext)
  const [fallbackStore] = useState(createFamilyMembersStore)
  const store = sharedStore ?? fallbackStore

  const getSnapshot = useCallback(
    () => store.getSnapshot(familyId),
    [store, familyId]
  )

  const state = useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)

  const loadFamilyMembers = useCallback(
    (loadOptions?: LoadFamilyMembersOptions) =>
      store.load(familyId, fetcher, loadOptions, onError),
    [store, familyId, fetcher, onError]
  )

  const invalidateFamilyMembers = useCallback(
    (status: 'idle' | 'error' = 'error') => {
      store.invalidate(familyId, status)
    },
    [store, familyId]
  )

  const updateMemberDisplayName = useCallback(
    (userId: string, displayName: string) => {
      store.updateDisplayName(familyId, userId, displayName)
    },
    [store, familyId]
  )

  useEffect(() => {
    if (!autoLoad || !familyId) return
    void loadFamilyMembers().catch(() => {})
  }, [autoLoad, familyId, loadFamilyMembers])

  return useMemo(
    () => ({
      state,
      members: state.familyId === familyId ? state.members : [],
      ready: !familyId || (state.familyId === familyId && state.status === 'ready'),
      loadFamilyMembers,
      invalidateFamilyMembers,
      updateMemberDisplayName,
    }),
    [
      familyId,
      invalidateFamilyMembers,
      loadFamilyMembers,
      state,
      updateMemberDisplayName,
    ]
  )
}
