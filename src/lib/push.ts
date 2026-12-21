import { postJson, postJsonWithAuth } from '@/lib/api-client'
import { isDeviceLogoutPending, subscribeDeviceLogout } from '@/lib/device-logout-state'
import { resumeDevicePush } from '@/lib/device-push-privacy'
import { supabase } from '@/lib/supabase'

export type PushConnectionStatus =
  | 'unsupported'
  | 'permission-required'
  | 'blocked'
  | 'connected'

let syncInFlight: Promise<PushConnectionStatus> | null = null
let eventAlarmPermissionPending: string | null = null
let eventAlarmOfferDismissed = false
const EVENT_ALARM_OFFER_DISMISSED = 'koko_event_alarm_push_offer_dismissed'
const EVENT_ALARM_PUSH_CONFIRMATION_PREFIX = 'koko_event_alarm_push_confirmation:'

// An origin permission outlives its initiating account. Distinct opaque keys
// keep another tab's later attempt out of this attempt's cleanup.
function pushConfirmations(): string[] | undefined {
  try {
    const storage = window.localStorage
    return Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => key !== null && key.startsWith(EVENT_ALARM_PUSH_CONFIRMATION_PREFIX))
  } catch {
    return undefined
  }
}

function reservePushConfirmation(): string | null {
  try {
    const key = EVENT_ALARM_PUSH_CONFIRMATION_PREFIX + window.crypto.randomUUID()
    window.localStorage.setItem(key, '1')
    return window.localStorage.getItem(key) === '1' ? key : null
  } catch {
    return null
  }
}

function clearPushConfirmations(keys: Iterable<string>) {
  try {
    for (const key of keys) window.localStorage.removeItem(key)
  } catch {
    // A remaining marker still fences automatic work.
  }
}

export function dismissEventAlarmPushOffer() {
  eventAlarmOfferDismissed = true
  try { window.sessionStorage.setItem(EVENT_ALARM_OFFER_DISMISSED, '1') } catch {
    // In-memory dismissal still works when storage is unavailable.
  }
}

export function canOfferEventAlarmPush() {
  if (getUnsupportedStatus() || isDeviceLogoutPending() || eventAlarmOfferDismissed || eventAlarmPermissionPending ||
      typeof Notification.requestPermission !== 'function' || Notification.permission !== 'default' ||
      window.isSecureContext === false || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || pushConfirmations() === undefined) return false
  try {
    if (window.sessionStorage.getItem(EVENT_ALARM_OFFER_DISMISSED) === '1') return false
  } catch {
    // In-memory dismissal still works.
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  return !ios || (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
}


function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const buffer = new ArrayBuffer(rawData.length)
  const view = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; i++) {
    view[i] = rawData.charCodeAt(i)
  }
  return buffer
}

function getUnsupportedStatus(): PushConnectionStatus | null {
  if (typeof window === 'undefined') return 'unsupported'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported'
  }
  return null
}

async function getReadyRegistration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js')
  return await navigator.serviceWorker.ready
}

async function createPushSubscription(
  registration: ServiceWorkerRegistration
): Promise<PushSubscription> {
  if (isDeviceLogoutPending()) throw new Error('Device sign-out is pending')
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!
    ),
  })
  if (isDeviceLogoutPending()) {
    await subscription.unsubscribe()
    throw new Error('Device sign-out is pending')
  }
  return subscription
}

function subscriptionBody(subscription: PushSubscription, previousEndpoint?: string) {
  const json = subscription.toJSON() as {
    endpoint?: string
    keys?: { p256dh?: string; auth?: string }
  }

  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error('Push subscription is missing required fields')
  }

  return {
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    ...(previousEndpoint && previousEndpoint !== json.endpoint ? { previousEndpoint } : {}),
  }
}

async function persistPushSubscription(subscription: PushSubscription, previousEndpoint?: string) {
  if (isDeviceLogoutPending()) throw new Error('Device sign-out is pending')
  await postJsonWithAuth('/api/push/subscribe', subscriptionBody(subscription, previousEndpoint))
  await resumeDevicePush()
}

async function ensurePushSubscription(): Promise<PushConnectionStatus> {
  const registration = await getReadyRegistration()
  const existing = await registration.pushManager.getSubscription()
  const subscription = existing ?? await createPushSubscription(registration)

  // Upserting the browser endpoint also rebinds it after a Koko account switch.
  await persistPushSubscription(subscription)
  return 'connected'
}

async function createAndPersistReplacement(
  registration: ServiceWorkerRegistration,
  previousEndpoint?: string
): Promise<void> {
  try {
    const subscription = await createPushSubscription(registration)
    await persistPushSubscription(subscription, previousEndpoint)
  } catch {
    // subscribe() may have succeeded before persistence failed; reuse it when possible.
    const current = await registration.pushManager.getSubscription()
    const retrySubscription = current && current.endpoint !== previousEndpoint
      ? current
      : await createPushSubscription(registration)
    await persistPushSubscription(retrySubscription, previousEndpoint)
  }
}

function ensurePushSubscriptionShared(): Promise<PushConnectionStatus> {
  if (isDeviceLogoutPending()) return Promise.resolve('blocked')
  if (syncInFlight) return syncInFlight

  syncInFlight = ensurePushSubscription().finally(() => {
    syncInFlight = null
  })
  return syncInFlight
}

export async function syncPushSubscriptionIfGranted(): Promise<PushConnectionStatus> {
  const unsupported = getUnsupportedStatus()
  if (unsupported) return unsupported

  if (Notification.permission === 'default') return 'permission-required'
  if (Notification.permission === 'denied') return 'blocked'

  if (pushConfirmations()?.length !== 0) return 'permission-required'
  return await ensurePushSubscriptionShared()
}

export async function registerPushSubscription(expectedUserId?: string): Promise<PushConnectionStatus> {
  if (isDeviceLogoutPending()) return 'blocked'
  const unsupported = getUnsupportedStatus()
  if (unsupported) return unsupported

  if (pushConfirmations()?.length) return await confirmPushFromSettings(expectedUserId, false)

  const permission =
    Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission

  if (permission === 'denied') return 'blocked'
  if (permission !== 'granted') return 'permission-required'

  return await ensurePushSubscriptionShared()
}

function waitForOwnedStep<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancelled = () => reject(new Error('Push connection expired'))
    if (signal.aborted) return cancelled()
    signal.addEventListener('abort', cancelled, { once: true })
    Promise.resolve().then(() => {
      if (signal.aborted) throw new Error('Push connection expired')
      return start()
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', cancelled))
  })
}

async function withPushOwner(
  userId: string,
  parentSignal: AbortSignal | undefined,
  action: (signal: AbortSignal) => Promise<PushConnectionStatus>,
): Promise<PushConnectionStatus> {
  const operation = new AbortController()
  const cancel = () => operation.abort()
  if (parentSignal?.aborted || isDeviceLogoutPending()) return 'blocked'
  parentSignal?.addEventListener('abort', cancel, { once: true })
  let stopLogout: (() => void) | undefined
  let stopAuth: (() => void) | undefined
  try {
    stopLogout = subscribeDeviceLogout(() => { if (isDeviceLogoutPending()) cancel() })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || session?.user.id !== userId) cancel()
    })
    stopAuth = () => subscription.unsubscribe()
    return operation.signal.aborted ? 'blocked' : await action(operation.signal)
  } catch {
    return 'blocked'
  } finally {
    stopAuth?.()
    stopLogout?.()
    parentSignal?.removeEventListener('abort', cancel)
  }
}

async function connectConfirmedPush(
  userId: string,
  signal: AbortSignal,
  marker: string,
  previousMarkers: string[],
  replacement = false,
): Promise<PushConnectionStatus> {
  const preparation = new AbortController()
  const cancelPrep = () => preparation.abort()
  if (signal.aborted) return 'blocked'
  signal.addEventListener('abort', cancelPrep, { once: true })
  const timer = window.setTimeout(cancelPrep, 12_000)
  const owned = new Set([marker, ...previousMarkers])
  const step = <T>(action: () => Promise<T>) => waitForOwnedStep(preparation.signal, action)
  const live = () => {
    if (signal.aborted || preparation.signal.aborted || isDeviceLogoutPending()) return false
    const current = pushConfirmations()
    return Boolean(current?.includes(marker) && current.every((key) => owned.has(key)))
  }
  try {
    if (!live()) return 'blocked'
    const before = await step(() => supabase.auth.getSession())
    if (!live() || before.error || before.data.session?.user.id !== userId) return 'blocked'
    const registration = await step(getReadyRegistration)
    if (!live()) return 'blocked'
    const existing = await step(() => registration.pushManager.getSubscription())
    if (!live()) return 'blocked'
    if (replacement && existing) {
      const removed = await step(() => existing.unsubscribe())
      if (!removed || !live()) return 'blocked'
    }
    const subscription = existing && !replacement ? existing : await step(() => createPushSubscription(registration))
    if (!live()) return 'blocked'
    const body = subscriptionBody(subscription, replacement ? existing?.endpoint : undefined)
    const { data: { session }, error } = await step(() => supabase.auth.getSession())
    if (!live() || error || session?.user.id !== userId || !session.access_token) return 'blocked'

    // The deadline bounds preparation, not a previously admitted server write.
    window.clearTimeout(timer)
    await postJson('/api/push/subscribe', body, {
      headers: { Authorization: `Bearer ${session.access_token}` },
      signal,
    })
    if (!live()) return 'blocked'
    await resumeDevicePush()
    if (!live()) return 'blocked'
    clearPushConfirmations(owned)
    return 'connected'
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', cancelPrep)
  }
}

/** Call synchronously from the explicit alarm-card tap, before any awaited work. */
export async function registerEventAlarmPush(userId: string, scopeSignal: AbortSignal): Promise<PushConnectionStatus> {
  if (!userId || scopeSignal.aborted || !canOfferEventAlarmPush()) return 'blocked'
  const previousMarkers = pushConfirmations()
  if (!previousMarkers) return 'blocked'
  const marker = reservePushConfirmation()
  if (!marker) return 'blocked'
  eventAlarmPermissionPending = marker
  try {
    return await withPushOwner(userId, scopeSignal, async (signal) => {
      const permission = await Notification.requestPermission()
      if (eventAlarmPermissionPending === marker) eventAlarmPermissionPending = null
      if (permission !== 'granted') {
        if (Notification.permission !== 'granted') clearPushConfirmations([marker])
        return permission === 'denied' ? 'blocked' : 'permission-required'
      }
      return await connectConfirmedPush(userId, signal, marker, previousMarkers)
    })
  } finally {
    if (eventAlarmPermissionPending === marker) eventAlarmPermissionPending = null
  }
}

async function confirmPushFromSettings(userId: string | undefined, replacement: boolean): Promise<PushConnectionStatus> {
  if (!userId) return 'blocked'
  const previousMarkers = pushConfirmations()
  if (!previousMarkers?.length) return 'blocked'
  const marker = reservePushConfirmation()
  if (!marker) return 'blocked'
  const status = await withPushOwner(userId, undefined, async (signal) => {
    const permission = Notification.permission === 'default' && !replacement
      ? await Notification.requestPermission()
      : Notification.permission
    if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'permission-required'
    return await connectConfirmedPush(userId, signal, marker, previousMarkers, replacement)
  })
  if (status !== 'connected') clearPushConfirmations([marker])
  return status
}

export async function repairPushSubscription(expectedUserId?: string): Promise<PushConnectionStatus> {
  if (isDeviceLogoutPending()) return 'blocked'
  const unsupported = getUnsupportedStatus()
  if (unsupported) return unsupported

  if (Notification.permission === 'default') return 'permission-required'
  if (Notification.permission === 'denied') return 'blocked'

  if (pushConfirmations()?.length) return await confirmPushFromSettings(expectedUserId, true)
  if (syncInFlight) {
    try {
      await syncInFlight
    } catch {
      // A user-requested repair should still get its own clean attempt.
    }
  }

  const registration = await getReadyRegistration()
  const existing = await registration.pushManager.getSubscription()
  const previousEndpoint = existing?.endpoint

  if (existing) {
    const unsubscribed = await existing.unsubscribe()
    if (!unsubscribed) {
      throw new Error('Failed to unsubscribe stale push subscription')
    }
  }

  await createAndPersistReplacement(registration, previousEndpoint)
  return 'connected'
}
