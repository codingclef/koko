/**
 * @jest-environment node
 */
import { readFileSync } from 'fs'
import { join } from 'path'

type WorkerEvent = {
  data?: { json: () => Record<string, unknown> }
  notification?: { close: () => void; data?: { url?: string } }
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

    new Function('self', 'clients', 'caches', source)(workerSelf, workerClients, { match: matchPrivacy })
  })

  beforeEach(() => {
    jest.clearAllMocks()
    matchAll.mockReset().mockResolvedValue([])
    openWindow.mockReset().mockResolvedValue(undefined)
    matchPrivacy.mockReset().mockResolvedValue(undefined)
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
})
