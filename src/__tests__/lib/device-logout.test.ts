import { finishDeviceLogout } from '@/lib/device-logout'

const mockSession = jest.fn()
const mockSignOut = jest.fn()
const mockPause = jest.fn()
const fetchStub = jest.fn()
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: () => mockSession(), signOut: (arg: unknown) => mockSignOut(arg) } },
}))
jest.mock('@/lib/device-push-privacy', () => ({ pauseDevicePush: () => mockPause() }))
const mockClearPhotos = jest.fn()
jest.mock('@/lib/photo-cache', () => ({ clearPhotoCache: () => mockClearPhotos() }))
const mockClearOffline = jest.fn()
jest.mock('@/lib/offline-cache', () => ({ clearOfflineCache: () => mockClearOffline() }))

const account = { data: { session: { user: { id: 'fixture-user' }, access_token: 'fixture-token' } }, error: null }
const noSession = { data: { session: null }, error: null }
function stubRegistration(registration?: object) {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => registration } })
}
beforeEach(() => {
  jest.resetAllMocks()
  stubRegistration()
  mockSession.mockResolvedValue(noSession)
  mockSignOut.mockResolvedValue({ error: null })
  mockPause.mockResolvedValue(undefined)
  mockClearPhotos.mockResolvedValue(undefined)
  mockClearOffline.mockResolvedValue(undefined)
  Object.defineProperty(globalThis, 'fetch', { value: fetchStub, configurable: true })
})

it('현재 세션만 종료하고 로컬 세션 부재를 확인한다', async () => {
  await finishDeviceLogout()
  expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
  expect(mockSession).toHaveBeenCalledTimes(1)
  expect(mockClearPhotos.mock.invocationCallOrder[0]).toBeLessThan(mockSignOut.mock.invocationCallOrder[0])
  expect(mockClearOffline.mock.invocationCallOrder[0]).toBeLessThan(mockSignOut.mock.invocationCallOrder[0])
})

it('오프라인 읽기 캐시를 지우지 못하면 로그아웃을 완료하지 않는다', async () => {
  mockClearOffline.mockRejectedValueOnce(new Error('Offline cache clear timed out'))
  await expect(finishDeviceLogout()).rejects.toThrow('Offline cache clear timed out')
  expect(mockSignOut).not.toHaveBeenCalled()
})

it('기기에 저장된 사진을 지우지 못하면 로그아웃을 완료하지 않는다', async () => {
  mockClearPhotos.mockRejectedValueOnce(new Error('Photo cache clear timed out'))
  await expect(finishDeviceLogout()).rejects.toThrow('Photo cache clear timed out')
  expect(mockSignOut).not.toHaveBeenCalled()
  await expect(finishDeviceLogout()).resolves.toBeUndefined()
})

it('선택적 브라우저 정리가 영구 실패해도 구독이 없으면 로그아웃한다', async () => {
  mockPause.mockRejectedValue(new Error('Cache unavailable'))
  stubRegistration({
    getNotifications: async () => { throw new Error('Unsupported') },
    pushManager: { getSubscription: async () => null },
  })
  await expect(finishDeviceLogout()).resolves.toBeUndefined()
  expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
  expect(fetchStub).not.toHaveBeenCalled()
})

it('세션 종료를 확인할 수 없으면 완료 처리하지 않는다', async () => {
  mockSession.mockResolvedValue(account)
  await expect(finishDeviceLogout()).rejects.toThrow('Session confirmation failed')
})

it('활성 구독 해제가 확인되지 않을 때는 재시도하며 확인 후 현재 세션만 종료한다', async () => {
  const endpoint = 'https://example.invalid/fixture'
  const unsubscribe = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true)
  const subscription = { endpoint, unsubscribe }
  const getSubscription = jest.fn().mockResolvedValueOnce(subscription).mockResolvedValueOnce(subscription)
    .mockResolvedValueOnce(subscription).mockResolvedValueOnce(null)
  stubRegistration({ pushManager: { getSubscription } })
  mockPause.mockRejectedValue(new Error('Optional cache failed'))
  mockSession.mockResolvedValueOnce(account).mockResolvedValueOnce(noSession)
  fetchStub.mockRejectedValue(new Error('Optional server cleanup failed'))
  await expect(finishDeviceLogout()).rejects.toThrow('Device notification disconnect failed')
  expect(mockSignOut).not.toHaveBeenCalled()
  await expect(finishDeviceLogout()).resolves.toBeUndefined()
  expect(fetchStub).toHaveBeenCalledWith('/api/push/disconnect', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ endpoint }),
  }))
  expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
})
