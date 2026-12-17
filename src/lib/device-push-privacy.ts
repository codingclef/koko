import { isDeviceLogoutPending } from '@/lib/device-logout-state'

const CACHE_NAME = 'koko-device-privacy-v1'
const PAUSE_PATH = '/__koko_device_push_pause'

export async function pauseDevicePush() {
  if (typeof caches === 'undefined' || !isDeviceLogoutPending()) return
  const privacy = await caches.open(CACHE_NAME)
  if (isDeviceLogoutPending()) await privacy.put(PAUSE_PATH, new Response('1'))
}

export async function resumeDevicePush() {
  if (typeof caches === 'undefined' || isDeviceLogoutPending()) return
  const privacy = await caches.open(CACHE_NAME)
  if (!isDeviceLogoutPending()) await privacy.delete(PAUSE_PATH)
}
