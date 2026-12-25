/**
 * @jest-environment node
 */
import { readFileSync } from 'fs'
import { join } from 'path'

type WorkerEvent = {
  data?: { json: () => Record<string, unknown> }
  notification?: { close: () => void; data?: { url?: string } }
  request?: { url: string; method: string; mode?: string }
  respondWith?: (response: Promise<unknown>) => void
  waitUntil: (promise: Promise<unknown>) => void
}

describe('push service worker', () => {
  const listeners: Record<string, (event: WorkerEvent) => void> = {}
  const showNotification = jest.fn().mockResolvedValue(undefined)
  const skipWaiting = jest.fn().mockResolvedValue(undefined)
  const claim = jest.fn().mockResolvedValue(undefined)
  const matchAll = jest.fn().mockResolvedValue([])
  const openWindow = jest.fn().mockResolvedValue(undefined)
  const matchPrivacy = jest.fn()
  const cacheKeys = jest.fn()
  const cacheDelete = jest.fn()
  const cachePut = jest.fn()
  const cacheAdd = jest.fn()
  const cacheEntryKeys = jest.fn()
  const cacheOpen = jest.fn()

  beforeAll(() => {
    const source = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8')
    const workerSelf = {
      addEventListener: (type: string, listener: (event: WorkerEvent) => void) => {
        listeners[type] = listener
      },
      skipWaiting,
      registration: { showNotification },
      location: { origin: 'https://koko.example.com' },
    }
    const workerClients = {
      claim,
      matchAll,
      openWindow,
    }
    const workerCaches = {
      match: matchPrivacy,
      keys: cacheKeys,
      delete: cacheDelete,
      open: cacheOpen,
    }

    new Function('self', 'clients', 'caches', source)(workerSelf, workerClients, workerCaches)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    matchAll.mockReset().mockResolvedValue([])
    openWindow.mockReset().mockResolvedValue(undefined)
    matchPrivacy.mockReset().mockResolvedValue(undefined)
    cacheKeys.mockReset().mockResolvedValue([])
    cacheDelete.mockReset().mockResolvedValue(true)
    cachePut.mockReset().mockResolvedValue(undefined)
    cacheAdd.mockReset().mockResolvedValue(undefined)
    cacheEntryKeys.mockReset().mockResolvedValue([])
    cacheOpen.mockReset().mockResolvedValue({
      put: cachePut,
      add: cacheAdd,
      keys: cacheEntryKeys,
      delete: jest.fn().mockResolvedValue(true),
    })
  })

  it('새 서비스 워커를 즉시 활성화한다', async () => {
    let installWork: Promise<unknown> = Promise.resolve()
    listeners.install({ waitUntil: (promise) => { installWork = promise } })
    await installWork

    let activateWork: Promise<unknown> = Promise.resolve()
    listeners.activate({ waitUntil: (promise) => { activateWork = promise } })
    await activateWork

    expect(skipWaiting).toHaveBeenCalledTimes(1)
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it('tag가 없는 일정 알림은 기존 알림을 덮어쓰지 않는다', async () => {
    let pushWork: Promise<unknown> = Promise.resolve()
    listeners.push({
      data: { json: () => ({ title: '새 일정', body: '일정 내용', url: '/' }) },
      waitUntil: (promise) => { pushWork = promise },
    })
    await pushWork

    expect(showNotification).toHaveBeenCalledWith(
      '새 일정',
      expect.not.objectContaining({ tag: expect.anything() })
    )
  })

  it('로그아웃이 보인 기기에는 알림 내용을 표시하지 않는다', async () => {
    matchPrivacy.mockResolvedValueOnce(new Response('1'))
    let pushWork: Promise<unknown> = Promise.resolve()
    listeners.push({
      data: { json: () => ({ title: '테스트 일정' }) },
      waitUntil: (promise) => { pushWork = promise },
    })
    await pushWork
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('명시한 tag는 일일 요약처럼 교체가 필요한 알림에 유지한다', async () => {
    let pushWork: Promise<unknown> = Promise.resolve()
    listeners.push({
      data: { json: () => ({ title: '오늘의 일정', tag: 'koko-daily-digest' }) },
      waitUntil: (promise) => { pushWork = promise },
    })
    await pushWork

    expect(showNotification).toHaveBeenCalledWith(
      '오늘의 일정',
      expect.objectContaining({ tag: 'koko-daily-digest' })
    )
  })

  it('알림 클릭 시 기존 창 URL이 다르면 navigate 후 focus를 호출한다', async () => {
    const callOrder: string[] = []
    const client = {
      url: 'https://koko.example.com/calendar',
      navigate: jest.fn().mockImplementation(async () => { callOrder.push('navigate') }),
      focus: jest.fn().mockImplementation(async () => { callOrder.push('focus') }),
    }
    const close = jest.fn()
    matchAll.mockResolvedValueOnce([client])

    let clickWork: Promise<unknown> = Promise.resolve()
    listeners.notificationclick({
      notification: { close, data: { url: '/calendar?date=2026-04-17&event=evt-1' } },
      waitUntil: (promise) => { clickWork = promise },
    })
    await clickWork

    expect(close).toHaveBeenCalledTimes(1)
    expect(client.navigate).toHaveBeenCalledWith('https://koko.example.com/calendar?date=2026-04-17&event=evt-1')
    expect(client.focus).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(['navigate', 'focus'])
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('알림 클릭 시 기존 창 URL이 이미 같으면 navigate 없이 focus만 호출한다', async () => {
    const client = {
      url: 'https://koko.example.com/calendar?date=2026-04-17&event=evt-1',
      navigate: jest.fn().mockResolvedValue(undefined),
      focus: jest.fn().mockResolvedValue(undefined),
    }
    matchAll.mockResolvedValueOnce([client])

    let clickWork: Promise<unknown> = Promise.resolve()
    listeners.notificationclick({
      notification: { close: jest.fn(), data: { url: '/calendar?date=2026-04-17&event=evt-1' } },
      waitUntil: (promise) => { clickWork = promise },
    })
    await clickWork

    expect(client.navigate).not.toHaveBeenCalled()
    expect(client.focus).toHaveBeenCalledTimes(1)
  })

  it('알림 클릭 시 navigate가 실패해도 기존 창 focus를 호출한다', async () => {
    const client = {
      url: 'https://koko.example.com/calendar',
      navigate: jest.fn().mockRejectedValue(new Error('navigate unsupported')),
      focus: jest.fn().mockResolvedValue(undefined),
    }
    matchAll.mockResolvedValueOnce([client])

    let clickWork: Promise<unknown> = Promise.resolve()
    listeners.notificationclick({
      notification: { close: jest.fn(), data: { url: '/calendar?date=2026-04-17' } },
      waitUntil: (promise) => { clickWork = promise },
    })
    await clickWork

    expect(client.navigate).toHaveBeenCalledWith('https://koko.example.com/calendar?date=2026-04-17')
    expect(client.focus).toHaveBeenCalledTimes(1)
  })

  it('알림 클릭 시 열린 창이 없으면 targetUrl로 새 창을 연다', async () => {
    matchAll.mockResolvedValueOnce([])

    let clickWork: Promise<unknown> = Promise.resolve()
    listeners.notificationclick({
      notification: { close: jest.fn(), data: { url: '/calendar?date=2026-04-17&event=evt-1' } },
      waitUntil: (promise) => { clickWork = promise },
    })
    await clickWork

    expect(openWindow).toHaveBeenCalledWith('https://koko.example.com/calendar?date=2026-04-17&event=evt-1')
  })

  it('activate 시 구버전 캐시만 삭제하고 koko-device-privacy-v1 캐시는 보존한다', async () => {
    cacheKeys.mockResolvedValueOnce(['koko-shell-v1', 'koko-static-v1', 'koko-device-privacy-v1', 'koko-old-v0'])

    let activateWork: Promise<unknown> = Promise.resolve()
    listeners.activate({ waitUntil: (promise) => { activateWork = promise } })
    await activateWork

    expect(cacheDelete).toHaveBeenCalledTimes(1)
    expect(cacheDelete).toHaveBeenCalledWith('koko-old-v0')
  })

  it('fetch는 /api/*, /auth/*, 외부 도메인 요청을 가로채지 않는다', () => {
    const respondWith = jest.fn()

    for (const url of [
      'https://koko.example.com/api/family/me',
      'https://koko.example.com/auth/callback',
      'https://koko.example.com/login',
      'https://cdn.jsdelivr.net/gh/orioncactus/pretendard.css',
      'https://project.supabase.co/rest/v1/events',
    ]) {
      listeners.fetch({
        request: { url, method: 'GET', mode: 'cors' },
        respondWith,
        waitUntil: () => {},
      })
    }

    expect(respondWith).not.toHaveBeenCalled()
  })

  it('fetch는 /calendar 네비게이션 성공 응답을 캐시하고, 리다이렉트(/login) 응답은 캐시하지 않는다', async () => {
    const fetchMock = jest.fn()
    const originalFetch = globalThis.fetch
    Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true, writable: true })

    try {
      const okHtml = {
        ok: true,
        type: 'basic',
        redirected: false,
        url: 'https://koko.example.com/calendar',
        headers: { get: () => 'text/html; charset=utf-8' },
        clone: () => okHtml,
      }
      fetchMock.mockResolvedValueOnce(okHtml)

      let navPromise: Promise<unknown> = Promise.resolve()
      listeners.fetch({
        request: { url: 'https://koko.example.com/calendar', method: 'GET', mode: 'navigate' },
        respondWith: (p) => { navPromise = p },
        waitUntil: () => {},
      })
      expect(await navPromise).toBe(okHtml)
      expect(cachePut).toHaveBeenCalledWith('/calendar', okHtml)

      cachePut.mockClear()
      const redirectedLogin = {
        ok: true,
        type: 'basic',
        redirected: true,
        url: 'https://koko.example.com/login',
        headers: { get: () => 'text/html; charset=utf-8' },
        clone: () => redirectedLogin,
      }
      fetchMock.mockResolvedValueOnce(redirectedLogin)

      listeners.fetch({
        request: { url: 'https://koko.example.com/calendar', method: 'GET', mode: 'navigate' },
        respondWith: (p) => { navPromise = p },
        waitUntil: () => {},
      })
      expect(await navPromise).toBe(redirectedLogin)
      expect(cachePut).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(globalThis, 'fetch', { value: originalFetch, configurable: true, writable: true })
    }
  })

  it('오프라인 네비게이션 실패 시 캐시된 /calendar 셸을 반환하고, 캐시도 없으면 예외를 그대로 전달한다', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('offline'))
    const originalFetch = globalThis.fetch
    Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true, writable: true })

    try {
      const cachedShell = { ok: true, type: 'basic' }
      matchPrivacy.mockResolvedValueOnce(cachedShell)

      let navPromise: Promise<unknown> = Promise.resolve()
      listeners.fetch({
        request: { url: 'https://koko.example.com/calendar', method: 'GET', mode: 'navigate' },
        respondWith: (p) => { navPromise = p },
        waitUntil: () => {},
      })
      expect(await navPromise).toBe(cachedShell)

      matchPrivacy.mockResolvedValueOnce(undefined)
      listeners.fetch({
        request: { url: 'https://koko.example.com/calendar', method: 'GET', mode: 'navigate' },
        respondWith: (p) => { navPromise = p },
        waitUntil: () => {},
      })
      await expect(navPromise).rejects.toThrow('offline')
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      Object.defineProperty(globalThis, 'fetch', { value: originalFetch, configurable: true, writable: true })
    }
  })

  it('정적 청크(/ _next/static/) 캐시 저장 시 80개 상한을 넘으면 오래된 항목을 정리한다', async () => {
    const deleteEntry = jest.fn().mockResolvedValue(true)
    const keys = Array.from({ length: 82 }, (_, i) => `chunk-${i}`)
    cacheOpen.mockResolvedValue({
      put: cachePut,
      add: cacheAdd,
      keys: jest.fn().mockResolvedValue(keys),
      delete: deleteEntry,
    })

    const staticResp = { ok: true, type: 'basic', redirected: false, clone: () => staticResp }
    const fetchMock = jest.fn().mockResolvedValueOnce(staticResp)
    const originalFetch = globalThis.fetch
    Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true, writable: true })

    try {
      let assetPromise: Promise<unknown> = Promise.resolve()
      listeners.fetch({
        request: { url: 'https://koko.example.com/_next/static/chunks/app.js', method: 'GET', mode: 'no-cors' },
        respondWith: (p) => { assetPromise = p },
        waitUntil: () => {},
      })
      expect(await assetPromise).toBe(staticResp)
      expect(deleteEntry).toHaveBeenCalledTimes(2)
      expect(deleteEntry).toHaveBeenCalledWith('chunk-0')
      expect(deleteEntry).toHaveBeenCalledWith('chunk-1')
    } finally {
      Object.defineProperty(globalThis, 'fetch', { value: originalFetch, configurable: true, writable: true })
    }
  })
})
