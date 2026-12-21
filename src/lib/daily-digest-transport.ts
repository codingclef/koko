import { request } from 'node:https'
import type { PushSubscription } from 'web-push'
import webpush from '@/lib/webpush'

const DEADLINE_MS = 10_000

/**
 * A status is definitive only after the whole response. A lost response might
 * follow provider acceptance. Do not release a send slot until the underlying
 * I/O has closed, including on an absolute deadline or an interrupted body.
 */
export async function sendDigestPush(sub: PushSubscription, payload: string): Promise<number | undefined> {
  const details = webpush.generateRequestDetails(sub, payload, { TTL: 86400, urgency: 'high' })
  const url = new URL(details.endpoint)
  if (url.protocol !== 'https:') return undefined

  return new Promise(resolve => {
    let status: number | undefined
    let requestClosed = false
    let socketClosed = true // no socket has been assigned yet

    const settleIfClosed = () => {
      if (!requestClosed || !socketClosed) return
      clearTimeout(deadline)
      resolve(status)
    }
    const cancel = () => { req.destroy() }

    // No connection reuse: one socket's lifetime is this one provider slot.
    const req = request({
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port,
      path: url.pathname + url.search,
      method: details.method,
      headers: details.headers,
      agent: false,
    }, res => {
      res.on('error', cancel)
      res.once('close', () => { if (!res.complete) cancel() })
      res.once('end', () => { if (res.complete) status = res.statusCode })
      res.resume() // drain without storing or logging the provider response
    })
    const deadline = setTimeout(cancel, DEADLINE_MS)
    req.on('error', cancel)
    req.once('socket', socket => {
      socketClosed = false
      socket.once('close', () => { socketClosed = true; settleIfClosed() })
    })
    req.once('close', () => { requestClosed = true; settleIfClosed() })
    req.end(details.body)
  })
}
