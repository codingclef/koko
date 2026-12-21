import '@/test-utils/browser-storage'
import 'fake-indexeddb/auto'
import { act, render, screen, waitFor } from '@testing-library/react'
import { createHash } from 'node:crypto'
import { Photos, clearShownPhotos, closePhotoScope, usePhoto, type PhotoReadScope } from '@/hooks/usePhoto'
import { clearPhotoCache, photoCacheKey, readCachedPhoto, writeCachedPhoto } from '@/lib/photo-cache'

jest.mock('@/lib/api-client', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer fixture' }) }))

const user = 'user-a'
const family = 'family-a'
const id = 'calendar-1'
const validator = createHash('sha256').update('revision-1').digest('hex')
const key = photoCacheKey(user, family, 'cover', id, false)
const jpeg = () => new Blob([new Uint8Array([255, 216, 1, 2, 255, 217])], { type: 'image/jpeg' })
const fetchMock = jest.fn()
let urls = 0

function scope(): PhotoReadScope {
  return { user, family, tab: 'calendar', visible: true, cache: new Map(), refresh: jest.fn() }
}

function Cover() {
  const { src, error } = usePhoto({ tab: 'calendar', kind: 'cover', id })
  return <span data-testid="cover" data-src={src ?? ''} data-error={error ? '1' : ''} />
}

function mockResponse(status: number, headers: Record<string, string> = {}, body?: Blob) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => map.get(name.toLowerCase()) ?? null },
    blob: async () => body ?? new Blob(),
  } as unknown as Response
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const src = () => screen.getByTestId('cover').getAttribute('data-src')

beforeEach(async () => {
  fetchMock.mockReset()
  Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true })
  URL.createObjectURL = jest.fn(() => `blob:photo-${++urls}`)
  URL.revokeObjectURL = jest.fn()
  await writeCachedPhoto(key, { validator, revision: null, shared: false }, jpeg())
})

afterEach(async () => {
  clearShownPhotos()
  await clearPhotoCache()
})

it('저장된 사진을 먼저 그리고 같은 revision 확인에는 바이트를 요청하지 않는다', async () => {
  const answer = deferred<Response>()
  fetchMock.mockReturnValueOnce(answer.promise)
  const current = scope()
  render(<Photos.Provider value={current}><Cover /></Photos.Provider>)
  await waitFor(() => expect(src()).toMatch(/^blob:photo-/))
  expect(fetchMock.mock.calls[0][1].headers['x-photo-known-validator']).toBe(validator)

  await act(async () => answer.resolve(mockResponse(204, { 'x-photo-validator': validator })))
  expect(src()).toMatch(/^blob:photo-/)
  expect(screen.getByTestId('cover').getAttribute('data-error')).toBe('')
  act(() => closePhotoScope(current))
})

it('서버가 거부하면 그려 둔 사진과 기기 사본을 지운다', async () => {
  const answer = deferred<Response>()
  fetchMock.mockReturnValueOnce(answer.promise)
  render(<Photos.Provider value={scope()}><Cover /></Photos.Provider>)
  await waitFor(() => expect(src()).toMatch(/^blob:photo-/))

  await act(async () => answer.resolve(mockResponse(404)))
  await waitFor(() => expect(src()).toBe(''))
  await waitFor(async () => expect(await readCachedPhoto(key)).toBeNull())
})

it('확인에 실패하면 저장된 사진을 계속 보여주지 않는다', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  render(<Photos.Provider value={scope()}><Cover /></Photos.Provider>)
  await waitFor(() => expect(screen.getByTestId('cover').getAttribute('data-error')).toBe('1'))
  expect(src()).toBe('')
})

it('화면이 숨겨진 범위에서는 저장된 사진도 그리지 않는다', async () => {
  render(<Photos.Provider value={{ ...scope(), visible: false }}><Cover /></Photos.Provider>)
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  expect(src()).toBe('')
  expect(fetchMock).not.toHaveBeenCalled()
})

it('탭을 다시 열 때 이미 표시한 사진을 기다림 없이 다시 그린다', async () => {
  fetchMock.mockResolvedValue(mockResponse(204, { 'x-photo-validator': validator }))
  const first = scope()
  const view = render(<Photos.Provider value={first}><Cover /></Photos.Provider>)
  await waitFor(() => expect(src()).toMatch(/^blob:photo-/))
  const shownUrl = src()

  const second = scope()
  view.rerender(<Photos.Provider value={second}><Cover /></Photos.Provider>)
  expect(src()).toBe(shownUrl)
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  act(() => closePhotoScope(second))
})

it('HEAD 재확인에서 삭제(빈 204)를 받으면 화면과 editor/viewer 캐시를 모두 지운다', async () => {
  jest.useFakeTimers()
  const editorKey = photoCacheKey(user, family, 'cover', id, true)
  await writeCachedPhoto(editorKey, { validator, revision: 'rev-1', shared: false }, jpeg())
  try {
    fetchMock
      .mockResolvedValueOnce(mockResponse(204, { 'x-photo-validator': validator }))
      .mockResolvedValueOnce(mockResponse(204))
    const current = scope()
    render(<Photos.Provider value={current}><Cover /></Photos.Provider>)
    await waitFor(() => expect(src()).toMatch(/^blob:photo-/))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    await act(async () => { jest.advanceTimersByTime(45_000) })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[1][1].method).toBe('HEAD')
    await waitFor(() => expect(src()).toBe(''))
    await waitFor(async () => expect(await readCachedPhoto(key)).toBeNull())
    await waitFor(async () => expect(await readCachedPhoto(editorKey)).toBeNull())
  } finally {
    jest.useRealTimers()
  }
})

it('오프라인 상태에서는 scope.visible이 true여도 저장된 사진을 그리지 않는다', async () => {
  const onlineSpy = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    render(<Photos.Provider value={scope()}><Cover /></Photos.Provider>)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(src()).toBe('')
    expect(fetchMock).not.toHaveBeenCalled()
  } finally {
    onlineSpy.mockRestore()
  }
})
