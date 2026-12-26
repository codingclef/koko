import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { FamilyMembersProvider, useFamilyMembers } from '@/hooks/useFamilyMembers'
import type { FamilyMember } from '@/lib/family'

const makeMember = (id: string, userId: string, displayName: string): FamilyMember => ({
  id,
  family_id: 'fam-1',
  user_id: userId,
  display_name: displayName,
  role: 'member',
  created_at: '2026-04-01T00:00:00Z',
})

describe('useFamilyMembers', () => {
  it('shares cached members and deduplicates in-flight requests across consumers under FamilyMembersProvider', async () => {
    const members = [makeMember('m-1', 'u-1', '엄마'), makeMember('m-2', 'u-2', '아빠')]
    let resolveFetch!: (value: FamilyMember[]) => void
    const fetcher = jest.fn(
      () => new Promise<FamilyMember[]>((resolve) => { resolveFetch = resolve })
    )

    const wrapper = ({ children }: { children: ReactNode }) => (
      <FamilyMembersProvider>{children}</FamilyMembersProvider>
    )

    const { result } = renderHook(
      () => ({
        first: useFamilyMembers('fam-1', { fetcher }),
        second: useFamilyMembers('fam-1', { fetcher }),
      }),
      { wrapper }
    )

    let p1!: Promise<FamilyMember[]>
    let p2!: Promise<FamilyMember[]>
    act(() => {
      p1 = result.current.first.loadFamilyMembers()
      p2 = result.current.second.loadFamilyMembers()
    })

    expect(fetcher).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFetch(members)
      await Promise.all([p1, p2])
    })

    expect(result.current.first.ready).toBe(true)
    expect(result.current.second.ready).toBe(true)
    expect(result.current.second.members).toEqual(members)

    // Subsequent non-forced call hits cache
    await act(async () => {
      await result.current.second.loadFamilyMembers()
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('propagates display_name updates across consumers', async () => {
    const members = [makeMember('m-1', 'u-1', '엄마')]
    const fetcher = jest.fn().mockResolvedValue(members)

    const wrapper = ({ children }: { children: ReactNode }) => (
      <FamilyMembersProvider>{children}</FamilyMembersProvider>
    )

    const { result } = renderHook(
      () => ({
        settings: useFamilyMembers('fam-1', { fetcher, autoLoad: true }),
        calendar: useFamilyMembers('fam-1', { fetcher }),
      }),
      { wrapper }
    )

    await waitFor(() => expect(result.current.settings.ready).toBe(true))

    act(() => {
      result.current.settings.updateMemberDisplayName('u-1', '지현')
    })

    expect(result.current.calendar.members[0]?.display_name).toBe('지현')
  })

  it('invalidates cache and ignores stale responses after requireFresh', async () => {
    let resolveFirst!: (value: FamilyMember[]) => void
    let resolveSecond!: (value: FamilyMember[]) => void
    const fetcher = jest
      .fn<Promise<FamilyMember[]>, [string]>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))

    const { result } = renderHook(() => useFamilyMembers('fam-1', { fetcher }))

    let firstPromise!: Promise<FamilyMember[]>
    let secondPromise!: Promise<FamilyMember[]>
    act(() => {
      firstPromise = result.current.loadFamilyMembers()
      secondPromise = result.current.loadFamilyMembers({ requireFresh: true })
    })

    expect(fetcher).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolveSecond([makeMember('m-2', 'u-2', '최신')])
      await secondPromise
    })
    expect(result.current.members[0]?.display_name).toBe('최신')

    await act(async () => {
      resolveFirst([makeMember('m-1', 'u-1', '구버전')])
      await firstPromise
    })
    expect(result.current.members[0]?.display_name).toBe('최신')

    act(() => {
      result.current.invalidateFamilyMembers('error')
    })
    expect(result.current.state.status).toBe('error')
    expect(result.current.members).toEqual([])
  })
})
