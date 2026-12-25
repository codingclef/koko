import { supabase } from '@/lib/supabase'
import { pauseDevicePush } from '@/lib/device-push-privacy'
import { clearPhotoCache } from '@/lib/photo-cache'
import { clearOfflineCache } from '@/lib/offline-cache'

let inFlight: Promise<void> | undefined

function closeDeviceNotifications(registration: ServiceWorkerRegistration) {
  // Displayed notifications and cache flags are best-effort, not proof that
  // this browser owns no live subscription. Don't block sign-out on either.
  void pauseDevicePush().catch(() => {})
  void Promise.resolve().then(async () => {
    const notifications = await registration.getNotifications?.() ?? []
    notifications.forEach((notification) => notification.close())
  }).catch(() => {})
}

async function discardServerSubscription(endpoint: string) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve() }, 1800)
    })
    await Promise.race([
      timeout,
      (async () => {
        const { data } = await supabase.auth.getSession()
        const token = data.session?.access_token
        if (!token || controller.signal.aborted) return
        await fetch('/api/push/disconnect', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
          signal: controller.signal,
        })
      })().catch(() => {}),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function performCurrentDeviceLogout() {
  // Do not register a new worker or enable notification permission.
  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
  if (registration) {
    closeDeviceNotifications(registration)
    const subscription = await registration.pushManager?.getSubscription()
    if (subscription) {
      const { endpoint } = subscription
      // The browser is the authority on whether this installation can still
      // receive pushes. Even a false result is safe if no subscription remains.
      try { await subscription.unsubscribe() } catch { /* verify below */ }
      if (await registration.pushManager.getSubscription()) throw new Error('Device notification disconnect failed')
      // The old endpoint can no longer deliver. Its server row may be
      // cleaned on the next stale delivery if this optional request fails.
      await discardServerSubscription(endpoint)
    }
  }

  // Saved photos and offline read snapshots must be gone before this device is reported as signed out.
  await Promise.all([clearPhotoCache(), clearOfflineCache()])
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) throw new Error('Device sign-out failed')
  const { data: verified, error: verifyError } = await supabase.auth.getSession()
  if (verifyError || verified.session) throw new Error('Session confirmation failed')
}

export function finishDeviceLogout() {
  if (inFlight) return inFlight
  inFlight = performCurrentDeviceLogout().finally(() => { inFlight = undefined })
  return inFlight
}
