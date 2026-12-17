const LOGOUT_PENDING = 'koko_device_logout_pending'
const subscribers = new Set<() => void>()
let pendingInThisTab = false

export function isDeviceLogoutPending() {
  if (typeof window === 'undefined') return false
  try {
    return pendingInThisTab || window.localStorage.getItem(LOGOUT_PENDING) === '1'
  } catch {
    return pendingInThisTab
  }
}

export function setDeviceLogoutPending(pending: boolean) {
  pendingInThisTab = pending
  try {
    if (pending) window.localStorage.setItem(LOGOUT_PENDING, '1')
    else window.localStorage.removeItem(LOGOUT_PENDING)
  } catch {
    // The current tab is still locked if a browser disallows localStorage.
  }
  subscribers.forEach((fn) => fn())
}

export function subscribeDeviceLogout(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOGOUT_PENDING) {
      if (event.newValue === null) pendingInThisTab = false
      listener()
    }
  }
  subscribers.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    subscribers.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
