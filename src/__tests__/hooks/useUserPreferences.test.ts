import { renderHook, act, waitFor } from '@testing-library/react'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import * as preferencesLib from '@/lib/preferences'
import type { User } from '@supabase/supabase-js'

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } }),
    },
  },
}))

jest.mock('@/lib/preferences', () => ({
  getUserPreferences: jest.fn(),
  upsertUserPreferences: jest.fn(),
  THEME_STORAGE_KEY: 'koko_theme',
  persistTheme: jest.fn(),
}))

const mockGetUserPreferences = preferencesLib.getUserPreferences as jest.MockedFunction<
  typeof preferencesLib.getUserPreferences
>
const mockUpsertUserPreferences = preferencesLib.upsertUserPreferences as jest.MockedFunction<
  typeof preferencesLib.upsertUserPreferences
>
const mockPersistTheme = preferencesLib.persistTheme as jest.MockedFunction<
  typeof preferencesLib.persistTheme
>

const mockUser = { id: 'user-1' } as User

beforeEach(() => {
  jest.clearAllMocks()
  localStorage.clear()
})

describe('useUserPreferences', () => {
  it('user가 없으면 fetch하지 않고 preferences=null을 유지한다', () => {
    // useCalendars와 동일하게 user가 없으면 loading은 true 유지 (fetch 미실행)
    const { result } = renderHook(() => useUserPreferences(null))
    expect(result.current.preferences).toBeNull()
    expect(mockGetUserPreferences).not.toHaveBeenCalled()
  })

  it('user가 있으면 preferences를 로드한다', async () => {
    const mockData = {
      user_id: 'user-1',
      holiday_countries: ['KR', 'JP'],
      app_theme: 'tangerine',
      show_lunar: false,
      last_label_color: null,
      notify_event_changes: true,
      notify_daily_digest: true,
      created_at: '',
      updated_at: '',
    }
    mockGetUserPreferences.mockResolvedValue(mockData)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.preferences).toEqual(mockData)
    expect(mockGetUserPreferences).toHaveBeenCalledWith('user-1')
  })

  it('설정이 없으면 (null 반환) preferences=null을 유지한다', async () => {
    mockGetUserPreferences.mockResolvedValue(null)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.preferences).toBeNull()
  })

  it('fetch 실패 시 preferences=null을 유지한다', async () => {
    mockGetUserPreferences.mockRejectedValue(new Error('network error'))

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.preferences).toBeNull()
  })

  it('updatePreferences 호출 시 upsert 후 state를 갱신한다', async () => {
    mockGetUserPreferences.mockResolvedValue(null)
    const updated = {
      user_id: 'user-1',
      holiday_countries: ['KR'],
      app_theme: 'tangerine',
      show_lunar: false,
      last_label_color: null,
      notify_event_changes: true,
      notify_daily_digest: true,
      created_at: '',
      updated_at: '',
    }
    mockUpsertUserPreferences.mockResolvedValue(updated)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))

    await act(async () => {
      await result.current.updatePreferences({ holiday_countries: ['KR'] })
    })

    expect(mockUpsertUserPreferences).toHaveBeenCalledWith('user-1', { holiday_countries: ['KR'] })
    expect(result.current.preferences).toEqual(updated)
  })

  it('preferences 로드 시 persistTheme을 호출한다', async () => {
    const mockData = {
      user_id: 'user-1',
      holiday_countries: ['KR'],
      app_theme: 'ocean',
      show_lunar: false,
      last_label_color: null,
      notify_event_changes: true,
      notify_daily_digest: true,
      created_at: '',
      updated_at: '',
    }
    mockGetUserPreferences.mockResolvedValue(mockData)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(mockPersistTheme).toHaveBeenCalledWith('ocean')
  })

  it('app_theme이 없는 preferences 로드 시 persistTheme을 호출하지 않는다', async () => {
    mockGetUserPreferences.mockResolvedValue(null)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(mockPersistTheme).not.toHaveBeenCalled()
  })

  it('updatePreferences 후 persistTheme을 호출한다', async () => {
    mockGetUserPreferences.mockResolvedValue(null)
    const updated = {
      user_id: 'user-1',
      holiday_countries: ['KR'],
      app_theme: 'violet',
      show_lunar: false,
      last_label_color: null,
      notify_event_changes: true,
      notify_daily_digest: true,
      created_at: '',
      updated_at: '',
    }
    mockUpsertUserPreferences.mockResolvedValue(updated)

    const { result } = renderHook(() => useUserPreferences(mockUser))
    await waitFor(() => expect(result.current.loading).toBe(false))

    await act(async () => {
      await result.current.updatePreferences({ app_theme: 'violet' })
    })

    expect(mockPersistTheme).toHaveBeenCalledWith('violet')
  })

  it('늦은 라벨 응답은 새 테마나 변경된 계정의 설정을 덮어쓰지 않는다', async () => {
    const original = {
      user_id: 'user-1', holiday_countries: ['KR'], app_theme: 'ocean', show_lunar: false,
      last_label_color: null, notify_event_changes: true, notify_daily_digest: true, created_at: '', updated_at: '',
    }
    const changed = { ...original, app_theme: 'celadon' }
    const other = { ...original, user_id: 'user-2', app_theme: 'rose' }
    const saved = { ...original, last_label_color: '#3b82f6' }
    let resolveFirst!: (row: typeof saved) => void
    let resolveSecond!: (row: typeof saved) => void
    mockGetUserPreferences.mockResolvedValueOnce(original)
    mockUpsertUserPreferences
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve }))
      .mockResolvedValueOnce(changed)

    const { result, rerender } = renderHook((user) => useUserPreferences(user), { initialProps: mockUser })
    await waitFor(() => expect(result.current.preferences).toEqual(original))
    const slow = result.current.updatePreferences({ last_label_color: '#3b82f6' })
    await waitFor(() => expect(mockUpsertUserPreferences).toHaveBeenCalledTimes(1))
    await act(async () => result.current.updatePreferences({ app_theme: 'celadon' }))
    await act(async () => { resolveFirst(saved); await slow })
    expect(result.current.preferences).toEqual({ ...changed, last_label_color: '#3b82f6' })
    expect(mockPersistTheme).toHaveBeenLastCalledWith('celadon')

    mockGetUserPreferences.mockResolvedValueOnce(other)
    mockUpsertUserPreferences.mockReturnValueOnce(new Promise((resolve) => { resolveSecond = resolve }))
    const previous = result.current.updatePreferences({ last_label_color: '#3b82f6' })
    await waitFor(() => expect(mockUpsertUserPreferences).toHaveBeenCalledTimes(3))
    rerender({ id: 'user-2' } as User)
    await waitFor(() => expect(result.current.preferences).toEqual(other))
    await act(async () => { resolveSecond(saved); await previous })
    expect(result.current.preferences).toEqual(other)
    expect(mockPersistTheme).toHaveBeenLastCalledWith('rose')
  })

  it('user가 없을 때 updatePreferences를 호출해도 upsert하지 않는다', async () => {
    const { result } = renderHook(() => useUserPreferences(null))

    await act(async () => {
      await result.current.updatePreferences({ holiday_countries: ['KR'] })
    })

    expect(mockUpsertUserPreferences).not.toHaveBeenCalled()
  })

  it('user가 사라지면 preferences를 초기화한다', async () => {
    const mockData = {
      user_id: 'user-1',
      holiday_countries: ['KR'],
      app_theme: 'ocean',
      show_lunar: false,
      last_label_color: null,
      notify_event_changes: true,
      notify_daily_digest: true,
      created_at: '',
      updated_at: '',
    }
    mockGetUserPreferences.mockResolvedValue(mockData)

    const { result, rerender } = renderHook(({ user }) => useUserPreferences(user), {
      initialProps: { user: mockUser as User | null },
    })

    await waitFor(() => expect(result.current.preferences).toEqual(mockData))

    rerender({ user: null })

    expect(result.current.preferences).toBeNull()
    expect(result.current.loading).toBe(true)
  })
})
