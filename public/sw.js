self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(clients.claim())
})

self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {}
  const options = {
    body: data.body ?? '',
    icon: '/icons/icon-192.png?v=2',
    badge: '/icons/icon-192.png?v=2',
    data: { url: data.url ?? '/' },
  }

  if (typeof data.tag === 'string' && data.tag) {
    options.tag = data.tag
  }

  event.waitUntil((async () => {
    try {
      if (await caches.match('/__koko_device_push_pause', { cacheName: 'koko-device-privacy-v1' })) return
    } catch {
      return // If the privacy state cannot be checked, do not display the payload.
    }
    await self.registration.showNotification(data.title ?? 'Koko', options)
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = new URL(event.notification.data?.url ?? '/', self.location.origin).href

  event.waitUntil((async () => {
    const clientList = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clientList) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        if ('navigate' in client && client.url !== targetUrl) {
          try {
            await client.navigate(targetUrl)
          } catch {
            // navigate 실패 시에도 기존 창 포커스는 유지한다.
          }
        }
        return client.focus()
      }
    }
    return clients.openWindow(targetUrl)
  })())
})
