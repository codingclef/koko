import { supabaseAdmin } from '@/lib/supabase-admin'
import { digestChunks } from '@/lib/daily-digest-pagination'
import { sendDigestPush } from '@/lib/daily-digest-transport'

type Device = { id: string; endpoint: string; p256dh: string; auth: string }
const USERS = 4
const DEVICES = 2

// Limits cover a single invocation. User/date claims coordinate overlapping runs.
export async function mapDigestRecipients<T>(ids: string[], work: (id: string) => Promise<T>): Promise<T[]> {
  let next = 0
  const results = new Array<T>(ids.length)
  const worker = async () => {
    while (next < ids.length) {
      const i = next++
      results[i] = await work(ids[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, USERS) }, worker))
  return results
}

// A run-local queue: metadata is best effort, never evidence of provider delivery.
export function createDigestSender() {
  let metadataTail = Promise.resolve()
  return async function send(subs: Device[], payload: string, owner: string) {
    const accepted: string[] = []
    const expired = new Map<string, string[]>()
    let ambiguous = 0
    let rejected = 0
    let lookupFailed = false

    // Don't let an active result for a reassigned ID authorize a queued snapshot.
    // Both reads are intentionally made for the *next two devices*, not whole
    // backlogs. A provider call and DB authorization cannot form one transaction.
    for (let i = 0; i < subs.length; i += DEVICES) {
      const wave = subs.slice(i, i + DEVICES)
      const ids = wave.map((sub) => sub.id)
      try {
        const active = await supabaseAdmin.rpc('get_active_push_subscription_ids', { p_subscription_ids: ids })
        if (active.error || !Array.isArray(active.data) || active.data.some(id => !ids.includes(id))) {
          throw new Error('Invalid digest eligibility lookup')
        }
        if (active.data.length === 0) continue
        const current = await supabaseAdmin.from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, updated_at').eq('user_id', owner).in('id', active.data)
        if (current.error || !Array.isArray(current.data)) throw new Error('Digest binding unavailable')
        const live = new Map(current.data.map(sub => [sub.id, sub]))
        if (live.size !== current.data.length || current.data.some(sub =>
          sub.user_id !== owner || !active.data.includes(sub.id)
        )) {
          throw new Error('Invalid digest device binding')
        }
        await Promise.all(wave.map(async sub => {
          const match = live.get(sub.id)
          if (!match || match.endpoint !== sub.endpoint || match.p256dh !== sub.p256dh || match.auth !== sub.auth) return
          // An unexpected failure is not evidence that nothing reached the provider.
          const status = await sendDigestPush(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload,
          ).catch(() => undefined)
          if (status !== undefined && status >= 200 && status < 300) {
            accepted.push(sub.id)
          } else if (status === 404 || status === 410) {
            const ids = expired.get(match.updated_at) ?? []
            ids.push(sub.id)
            expired.set(match.updated_at, ids)
          } else if (status !== undefined && [400, 401, 403, 413, 429].includes(status)) {
            rejected++
          } else {
            // No authoritative rejection (network timeout, 5xx, unknown).
            ambiguous++
          }
        }))
      } catch {
        lookupFailed = true
        break
      }
    }

    const cleanup = async () => {
      let failures = 0
      const attempt = async (build: () => PromiseLike<{ error: unknown }>) => {
        try { if ((await build()).error) failures++ } catch { failures++ }
      }
      for (const ids of digestChunks(accepted)) {
        await attempt(() => supabaseAdmin.from('push_subscriptions')
          .update({ last_used_at: new Date().toISOString() }).eq('user_id', owner).in('id', ids))
      }
      for (const [version, staleIds] of expired) {
        for (const ids of digestChunks(staleIds)) {
          // A device registered again during the send must not be deleted.
          await attempt(() => supabaseAdmin.from('push_subscriptions')
            .delete().eq('user_id', owner).eq('updated_at', version).in('id', ids))
        }
      }
      if (failures) console.error('[daily-digest] metadata_error', { count: failures })
    }
    const done = metadataTail.then(cleanup)
    metadataTail = done.catch(() => {})
    await metadataTail
    if (rejected || ambiguous) console.error('[daily-digest] delivery_failure', { rejected, ambiguous })
    if (lookupFailed) console.error('[daily-digest] eligibility_read_error')
    return { sent: accepted.length, ambiguous, lookupFailed }
  }
}
