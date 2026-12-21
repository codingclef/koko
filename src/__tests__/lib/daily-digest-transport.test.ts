/** @jest-environment node */
import { EventEmitter } from 'node:events'
import { sendDigestPush } from '@/lib/daily-digest-transport'

const mockRequest = jest.fn()
const mockGenerate = jest.fn()
jest.mock('node:https', () => ({ request: (...args: unknown[]) => mockRequest(...args) }))
jest.mock('@/lib/webpush', () => ({
  __esModule: true, default: { generateRequestDetails: (...args: unknown[]) => mockGenerate(...args) },
}))

const sub = { endpoint: 'https://fixture.invalid/message?key=fixture', keys: { p256dh: 'p', auth: 'a' } }

function wire() {
  const req = Object.assign(new EventEmitter(), { destroy: jest.fn(), end: jest.fn() })
  const socket = new EventEmitter()
  const response = Object.assign(new EventEmitter(), { complete: false, statusCode: 201, resume: jest.fn() })
  let respond: () => void
  mockRequest.mockImplementation((_, onResponse) => {
    respond = () => onResponse(response)
    return req
  })
  const observed = jest.fn()
  const sending = sendDigestPush(sub, 'fixture').then(observed)
  return { req, socket, response, observed, sending, respond: () => respond() }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
  mockGenerate.mockReturnValue({ endpoint: sub.endpoint, method: 'POST', headers: { TTL: '86400' }, body: Buffer.from('encrypted') })
})
afterEach(() => { jest.useRealTimers() })

it('requires both request and its socket to close, even for a complete successful response', async () => {
  const f = wire()
  expect(mockGenerate).toHaveBeenCalledWith(sub, 'fixture', { TTL: 86400, urgency: 'high' })
  expect(mockRequest.mock.calls[0][0]).toMatchObject({ agent: false, hostname: 'fixture.invalid', path: '/message?key=fixture' })
  f.req.emit('socket', f.socket)
  f.respond()
  f.response.complete = true
  f.response.emit('end')
  f.req.emit('close')
  await jest.advanceTimersByTimeAsync(1)
  expect(f.observed).not.toHaveBeenCalled()
  f.socket.emit('close')
  await f.sending
  expect(f.observed).toHaveBeenCalledWith(201)
})

it('treats a prematurely closed 201 response as uncertain', async () => {
  const f = wire()
  f.req.emit('socket', f.socket)
  f.respond()
  f.response.emit('close')
  f.req.emit('close')
  expect(f.req.destroy).toHaveBeenCalled()
  await jest.advanceTimersByTimeAsync(1)
  expect(f.observed).not.toHaveBeenCalled()
  f.socket.emit('close')
  await f.sending
  expect(f.observed).toHaveBeenCalledWith(undefined)
})

it('destroys a still active request at the original deadline, and waits for close', async () => {
  const f = wire()
  f.req.emit('socket', f.socket)
  f.respond()
  await jest.advanceTimersByTimeAsync(9999)
  f.response.emit('data', Buffer.from('data'))
  expect(f.req.destroy).not.toHaveBeenCalled()
  await jest.advanceTimersByTimeAsync(1)
  expect(f.req.destroy).toHaveBeenCalledTimes(1)
  expect(f.observed).not.toHaveBeenCalled()
  f.socket.emit('close')
  f.req.emit('close')
  await f.sending
  expect(f.observed).toHaveBeenCalledWith(undefined)
})

it('settles an error without a previously assigned socket on request close', async () => {
  const f = wire()
  f.req.emit('error', new Error('synthetic connect failure'))
  f.req.emit('close')
  await f.sending
  expect(f.observed).toHaveBeenCalledWith(undefined)
})
