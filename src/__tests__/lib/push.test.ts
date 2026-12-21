/**
 * @jest-environment jsdom
 */
import {
  canOfferEventAlarmPush,
  registerEventAlarmPush,
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
} from '@/lib/push'

const mockPostJsonWithAuth = jest.fn()
const mockPostJson = jest.fn()
const mockGetSession = jest.fn()
const mockAuth = jest.fn()
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: {
    getSession: () => mockGetSession(),
    onAuthStateChange: (fn: unknown) => mockAuth(fn),
  } },
}))

jest.mock('@/lib/api-client', () => ({
  postJsonWithAuth: (...args: unknown[]) => mockPostJsonWithAuth(...args),
  postJson: (...args: unknown[]) => mockPostJson(...args),
}))

const mockGetSubscription = jest.fn()
const mockSubscribe = jest.fn()
const mockRegister = jest.fn()
const mockUnsubscribe = jest.fn()

const mockSubscriptionJSON = {
  endpoint: 'https://push.example.com/sub',
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
}

const mockPushManager = {
  getSubscription: mockGetSubscription,
  subscribe: mockSubscribe,
}

const mockRegistration = {
  pushManager: mockPushManager,
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPostJsonWithAuth.mockResolvedValue(undefined)
  mockUnsubscribe.mockResolvedValue(true)

  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY =
    'BDiltY7dC3CnNxamlejehgdculV7iorzypDSV1a2GDFc2d2FQoYyXcl_6J76J3HT-kTqQ7zB5hSNoKeTHxw_KvY'

  Object.defineProperty(navigator, 'serviceWorker', {
    value: {
      register: mockRegister.mockResolvedValue(mockRegistration),
      ready: Promise.resolve(mockRegistration),
    },
    configurable: true,
  })

  Object.defineProperty(window, 'PushManager', { value: class {}, configurable: true })

  Object.defineProperty(window, 'Notification', {
    value: { permission: 'default', requestPermission: jest.fn().mockResolvedValue('granted') },
    configurable: true,
  })

})

describe('registerPushSubscription', () => {
  it('기존 구독이 있으면 재구독 없이 서버로 전송한다', async () => {
    const mockSub = { toJSON: () => mockSubscriptionJSON }
    mockGetSubscription.mockResolvedValue(mockSub)

    await registerPushSubscription()

    expect(mockSubscribe).not.toHaveBeenCalled()
    expect(mockPostJsonWithAuth).toHaveBeenCalledWith(
      '/api/push/subscribe',
      expect.objectContaining({
        endpoint: mockSubscriptionJSON.endpoint,
        p256dh: mockSubscriptionJSON.keys.p256dh,
        auth: mockSubscriptionJSON.keys.auth,
      })
    )
  })

  it('구독이 없으면 새로 구독 후 서버로 전송한다', async () => {
    mockGetSubscription.mockResolvedValue(null)
    const mockSub = { toJSON: () => mockSubscriptionJSON }
    mockSubscribe.mockResolvedValue(mockSub)

    await registerPushSubscription()

    expect(mockSubscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true })
    )
    expect(mockPostJsonWithAuth).toHaveBeenCalled()
  })

  it('이미 알림이 허용되어 있으면 권한 요청 없이 서버로 전송한다', async () => {
    const mockSub = { toJSON: () => mockSubscriptionJSON }
    mockGetSubscription.mockResolvedValue(mockSub)
    const requestPermission = jest.fn()

    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted', requestPermission },
      configurable: true,
    })

    await registerPushSubscription()

    expect(requestPermission).not.toHaveBeenCalled()
    expect(mockPostJsonWithAuth).toHaveBeenCalled()
  })

  it('알림 권한 거부 시 fetch를 호출하지 않는다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'default', requestPermission: jest.fn().mockResolvedValue('denied') },
      configurable: true,
    })

    await registerPushSubscription()

    expect(mockPostJsonWithAuth).not.toHaveBeenCalled()
  })

  it('Notification 미지원 환경에서는 아무것도 하지 않는다', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).Notification

    await registerPushSubscription()

    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('PushManager 미지원 환경에서는 아무것도 하지 않는다', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).PushManager

    await registerPushSubscription()

    expect(mockRegister).not.toHaveBeenCalled()
  })
})

describe('syncPushSubscriptionIfGranted', () => {
  it('권한이 default이면 권한 요청이나 서비스 워커 등록을 하지 않는다', async () => {
    const status = await syncPushSubscriptionIfGranted()

    expect(status).toBe('permission-required')
    expect(Notification.requestPermission).not.toHaveBeenCalled()
    expect(mockRegister).not.toHaveBeenCalled()
  })

  it('허용된 기존 구독을 현재 로그인 계정에 다시 저장한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted', requestPermission: jest.fn() },
      configurable: true,
    })
    mockGetSubscription.mockResolvedValue({ toJSON: () => mockSubscriptionJSON })

    const status = await syncPushSubscriptionIfGranted()

    expect(status).toBe('connected')
    expect(mockSubscribe).not.toHaveBeenCalled()
    expect(mockPostJsonWithAuth).toHaveBeenCalledWith(
      '/api/push/subscribe',
      expect.objectContaining({ endpoint: mockSubscriptionJSON.endpoint })
    )
  })

  it('권한은 허용됐지만 구독이 없으면 새 구독을 만든다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted', requestPermission: jest.fn() },
      configurable: true,
    })
    mockGetSubscription.mockResolvedValue(null)
    mockSubscribe.mockResolvedValue({ toJSON: () => mockSubscriptionJSON })

    expect(await syncPushSubscriptionIfGranted()).toBe('connected')
    expect(mockSubscribe).toHaveBeenCalledTimes(1)
    expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1)
  })

  it('동시에 시작된 동기화는 하나의 구독 요청을 공유한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted', requestPermission: jest.fn() },
      configurable: true,
    })
    let resolveSubscription!: (subscription: { toJSON: () => typeof mockSubscriptionJSON }) => void
    mockGetSubscription.mockReturnValue(new Promise((resolve) => {
      resolveSubscription = resolve
    }))

    const first = syncPushSubscriptionIfGranted()
    const second = syncPushSubscriptionIfGranted()
    resolveSubscription({ toJSON: () => mockSubscriptionJSON })

    await expect(Promise.all([first, second])).resolves.toEqual(['connected', 'connected'])
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(mockGetSubscription).toHaveBeenCalledTimes(1)
    expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1)
  })
})

describe('repairPushSubscription', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted', requestPermission: jest.fn() },
      configurable: true,
    })
  })

  it('기존 구독을 해제한 뒤 새 endpoint를 저장한다', async () => {
    const existing = {
      endpoint: mockSubscriptionJSON.endpoint,
      toJSON: () => mockSubscriptionJSON,
      unsubscribe: mockUnsubscribe,
    }
    const replacementJSON = {
      endpoint: 'https://push.example.com/replacement',
      keys: { p256dh: 'new-p256dh', auth: 'new-auth' },
    }
    mockGetSubscription.mockResolvedValue(existing)
    mockSubscribe.mockResolvedValue({ toJSON: () => replacementJSON })

    expect(await repairPushSubscription()).toBe('connected')
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
    expect(mockSubscribe).toHaveBeenCalledTimes(1)
    expect(mockPostJsonWithAuth).toHaveBeenCalledWith(
      '/api/push/subscribe',
      expect.objectContaining({
        endpoint: replacementJSON.endpoint,
        previousEndpoint: mockSubscriptionJSON.endpoint,
      })
    )
  })

  it('기존 구독 해제 실패 시 새 구독을 만들지 않는다', async () => {
    mockUnsubscribe.mockResolvedValue(false)
    mockGetSubscription.mockResolvedValue({
      endpoint: mockSubscriptionJSON.endpoint,
      toJSON: () => mockSubscriptionJSON,
      unsubscribe: mockUnsubscribe,
    })

    await expect(repairPushSubscription()).rejects.toThrow(
      'Failed to unsubscribe stale push subscription'
    )
    expect(mockSubscribe).not.toHaveBeenCalled()
    expect(mockPostJsonWithAuth).not.toHaveBeenCalled()
  })

  it('새 구독 생성이 일시적으로 실패하면 한 번 다시 생성한다', async () => {
    const existing = {
      endpoint: mockSubscriptionJSON.endpoint,
      toJSON: () => mockSubscriptionJSON,
      unsubscribe: mockUnsubscribe,
    }
    const replacementJSON = {
      endpoint: 'https://push.example.com/replacement',
      keys: { p256dh: 'new-p256dh', auth: 'new-auth' },
    }
    mockGetSubscription
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(existing)
    mockSubscribe
      .mockRejectedValueOnce(new Error('temporary subscribe failure'))
      .mockResolvedValueOnce({ toJSON: () => replacementJSON })

    await expect(repairPushSubscription()).resolves.toBe('connected')
    expect(mockSubscribe).toHaveBeenCalledTimes(2)
    expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1)
  })

  it('새 구독 저장이 일시적으로 실패하면 생성된 구독의 저장만 재시도한다', async () => {
    const existing = {
      endpoint: mockSubscriptionJSON.endpoint,
      toJSON: () => mockSubscriptionJSON,
      unsubscribe: mockUnsubscribe,
    }
    const replacementJSON = {
      endpoint: 'https://push.example.com/replacement',
      keys: { p256dh: 'new-p256dh', auth: 'new-auth' },
    }
    const replacement = {
      endpoint: replacementJSON.endpoint,
      toJSON: () => replacementJSON,
    }
    mockGetSubscription
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(replacement)
    mockSubscribe.mockResolvedValueOnce(replacement)
    mockPostJsonWithAuth
      .mockRejectedValueOnce(new Error('temporary persistence failure'))
      .mockResolvedValueOnce(undefined)

    await expect(repairPushSubscription()).resolves.toBe('connected')
    expect(mockSubscribe).toHaveBeenCalledTimes(1)
    expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(2)
  })

  it('복구 재시도도 실패하면 오류를 반환하고 추가 반복은 하지 않는다', async () => {
    const existing = {
      endpoint: mockSubscriptionJSON.endpoint,
      toJSON: () => mockSubscriptionJSON,
      unsubscribe: mockUnsubscribe,
    }
    mockGetSubscription
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(null)
    mockSubscribe.mockRejectedValue(new Error('subscribe unavailable'))

    await expect(repairPushSubscription()).rejects.toThrow('subscribe unavailable')
    expect(mockSubscribe).toHaveBeenCalledTimes(2)
    expect(mockPostJsonWithAuth).not.toHaveBeenCalled()
  })
})


describe('foreground event alarm ownership', () => {
  const prefix = 'koko_event_alarm_push_confirmation:'
  const markers = () => Object.keys(localStorage).filter((key) => key.startsWith(prefix))
  const session = (id: string) => ({ data: { session: { user: { id }, access_token: `token-${id}` } }, error: null })
  const permission = (state: NotificationPermission) => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: state, requestPermission: jest.fn().mockResolvedValue('granted') }, configurable: true,
    })
  }
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mockGetSession.mockReset().mockResolvedValue(session('A'))
    mockAuth.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } })
    mockGetSubscription.mockReset().mockResolvedValue({ toJSON: () => mockSubscriptionJSON })
    mockPostJson.mockReset().mockResolvedValue(undefined)
  })

  it('invokes native permission during the tap call before waiting, then posts with frozen owner', async () => {
    const connect = registerEventAlarmPush('A', new AbortController().signal)
    expect(Notification.requestPermission).toHaveBeenCalledTimes(1)
    expect(mockGetSession).not.toHaveBeenCalled()
    expect(await connect).toBe('connected')
    expect(mockPostJson).toHaveBeenCalledWith('/api/push/subscribe', {
      endpoint: mockSubscriptionJSON.endpoint, p256dh: mockSubscriptionJSON.keys.p256dh, auth: mockSubscriptionJSON.keys.auth,
    }, expect.objectContaining({ headers: { Authorization: 'Bearer token-A' }, signal: expect.anything() }))
    expect(mockPostJsonWithAuth).not.toHaveBeenCalled()
    expect(markers()).toEqual([])
  })

  it.each(['granted','denied'] as const)('keeps already %s permissions quiet', async (state) => {
    permission(state)
    expect(canOfferEventAlarmPush()).toBe(false)
    expect(await registerEventAlarmPush('A', new AbortController().signal)).toBe('blocked')
    expect(Notification.requestPermission).not.toHaveBeenCalled()
  })

  it.each(['denied','default'] as const)('a %s result removes only that particular attempt', async (result) => {
    let finish!: (state: NotificationPermission) => void
    ;(Notification.requestPermission as jest.Mock).mockReturnValueOnce(new Promise<NotificationPermission>((res) => { finish = res }))
    const action = registerEventAlarmPush('A', new AbortController().signal)
    const later = prefix+'later'
    localStorage.setItem(later,'1')
    finish(result)
    expect(await action).toBe(result === 'denied' ? 'blocked' : 'permission-required')
    expect(markers()).toEqual([later])
    expect(mockPostJson).not.toHaveBeenCalled()
  })

  it('an abandoned grant cannot start new account automatic binding, but deliberate B repair recovers', async () => {
    let finish!: (state: NotificationPermission) => void
    ;(Notification.requestPermission as jest.Mock).mockReturnValueOnce(new Promise<NotificationPermission>((res) => { finish = res }))
    const scope = new AbortController()
    const action = registerEventAlarmPush('A', scope.signal)
    expect(markers()).toHaveLength(1)
    scope.abort()
    mockGetSession.mockResolvedValue(session('B'))
    permission('granted')
    finish('granted')
    expect(await action).toBe('blocked')
    expect(await syncPushSubscriptionIfGranted()).toBe('permission-required')
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockPostJson).not.toHaveBeenCalled()
    expect(mockPostJsonWithAuth).not.toHaveBeenCalled()
    mockGetSubscription.mockResolvedValueOnce(null)
    mockSubscribe.mockResolvedValueOnce({ toJSON: () => mockSubscriptionJSON })
    expect(await repairPushSubscription('B')).toBe('connected')
    expect(mockPostJson.mock.calls[0][2].headers).toEqual({ Authorization: 'Bearer token-B' })
    expect(markers()).toEqual([])
  })

  it('one older blocked service-worker ready wait cannot block an explicit current-owner repair', async () => {
    let older = true
    let reached = false
    Object.defineProperty(navigator,'serviceWorker',{
      configurable:true, value:{ register:mockRegister, get ready() {
        if (!older) return Promise.resolve(mockRegistration)
        reached=true
        return new Promise(() => {})
      }},
    })
    const scope = new AbortController()
    const action = registerEventAlarmPush('A', scope.signal)
    for (let i=0; i<36 && !reached; i++) await Promise.resolve()
    expect(reached).toBe(true)
    scope.abort()
    older=false
    permission('granted')
    mockGetSession.mockResolvedValue(session('B'))
    mockGetSubscription.mockResolvedValueOnce(null)
    mockSubscribe.mockResolvedValueOnce({ toJSON: () => mockSubscriptionJSON })
    expect(await repairPushSubscription('B')).toBe('connected')
    expect(await action).toBe('blocked')
    expect(mockPostJson).toHaveBeenCalledTimes(1)
    expect(mockPostJson.mock.calls[0][2].headers).toEqual({ Authorization: 'Bearer token-B' })
  })

  it('a fresh contextual default tap can safely replace abandoned markers', async () => {
    localStorage.setItem(prefix+'old','1')
    expect(canOfferEventAlarmPush()).toBe(true)
    expect(await registerEventAlarmPush('A', new AbortController().signal)).toBe('connected')
    expect(markers()).toEqual([])
  })

  it('rejects mismatched owners before posting and preserves the secure provenance fence', async () => {
    mockGetSession.mockResolvedValueOnce(session('A')).mockResolvedValueOnce(session('B'))
    expect(await registerEventAlarmPush('A', new AbortController().signal)).toBe('blocked')
    expect(mockPostJson).not.toHaveBeenCalled()
    expect(markers()).toHaveLength(1)
  })

  it('cannot initiate contextual permission without durable storage; ordinary Settings still works', async () => {
    const fail = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('unavailable') })
    try {
      expect(await registerEventAlarmPush('A', new AbortController().signal)).toBe('blocked')
      expect(Notification.requestPermission).not.toHaveBeenCalled()
      expect(await registerPushSubscription('A')).toBe('connected')
      expect(mockPostJsonWithAuth).toHaveBeenCalledTimes(1)
    } finally { fail.mockRestore() }
  })
})
