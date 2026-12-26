const SHELL_CACHE = 'koko-shell-v1'
const STATIC_CACHE = 'koko-static-v1'
const PRIVACY_CACHE = 'koko-device-privacy-v1'
const ALLOWED_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, PRIVACY_CACHE])
const STATIC_MAX_ENTRIES = 80
const NAVIGATION_TIMEOUT_MS = 2500
const SHELL_PRECACHE_URLS = ['/manifest.json', '/logo.webp', '/icons/icon-192.png?v=2']
const SHELL_DOCUMENT_KEY = '/calendar'

function isHashedStaticPath(pathname) {
  return pathname.startsWith('/_next/static/')
}

function isUnhashedAssetPath(pathname) {
  return (
    pathname.startsWith('/icons/') ||
    pathname === '/logo.webp' ||
    pathname === '/logo.svg' ||
    pathname === '/manifest.json'
  )
}

function isCacheableNavigationPath(pathname) {
  return pathname === '/' || pathname === '/calendar'
}

function isCacheableResponse(response) {
  return Boolean(response && response.ok && response.type === 'basic' && !response.redirected)
}

function isCacheableNavigationResponse(response) {
  if (!isCacheableResponse(response)) return false
  if (typeof response.url === 'string' && response.url) {
    try {
      const finalUrl = new URL(response.url)
      if (finalUrl.origin !== self.location.origin || !isCacheableNavigationPath(finalUrl.pathname)) {
        return false
      }
    } catch {
      return false
    }
  }
  const contentType = response.headers?.get?.('content-type')
  if (typeof contentType === 'string' && contentType && !contentType.includes('text/html')) {
    return false
  }
  return true
}

async function trimCache(cacheName, maxEntries) {
  if (typeof caches?.open !== 'function') return
  const cache = await caches.open(cacheName)
  const keys = await cache.keys()
  if (keys.length <= maxEntries) return
  const overflow = keys.length - maxEntries
  await Promise.all(keys.slice(0, overflow).map((key) => cache.delete(key)))
}

async function fetchWithTimeout(request, timeoutMs) {
  let timerId
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const fetchPromise = fetch(request, controller ? { signal: controller.signal } : undefined)
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        controller?.abort()
        reject(new Error('Navigation fetch timed out'))
      }, timeoutMs)
    })
    return await Promise.race([fetchPromise, timeoutPromise])
  } finally {
    if (timerId !== undefined) clearTimeout(timerId)
  }
}

async function handleNavigationRequest(request) {
  try {
    const response = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS)
    if (isCacheableNavigationResponse(response) && typeof caches?.open === 'function') {
      const cache = await caches.open(SHELL_CACHE)
      await cache.put(SHELL_DOCUMENT_KEY, response.clone()).catch(() => {})
    }
    return response
  } catch (err) {
    if (typeof caches?.match === 'function') {
      const cached = await caches.match(SHELL_DOCUMENT_KEY, { cacheName: SHELL_CACHE })
      if (cached) return cached
    }
    throw err
  }
}

async function handleHashedStaticRequest(request) {
  if (typeof caches?.match === 'function') {
    const cached = await caches.match(request, { cacheName: STATIC_CACHE })
    if (cached) return cached
  }
  const response = await fetch(request)
  if (isCacheableResponse(response) && typeof caches?.open === 'function') {
    const cache = await caches.open(STATIC_CACHE)
    await cache.put(request, response.clone()).catch(() => {})
    await trimCache(STATIC_CACHE, STATIC_MAX_ENTRIES).catch(() => {})
  }
  return response
}

async function handleUnhashedAssetRequest(request) {
  const cached = typeof caches?.match === 'function'
    ? await caches.match(request, { cacheName: STATIC_CACHE })
    : undefined

  const networkPromise = fetch(request).then(async (response) => {
    if (isCacheableResponse(response) && typeof caches?.open === 'function') {
      const cache = await caches.open(STATIC_CACHE)
      await cache.put(request, response.clone()).catch(() => {})
      await trimCache(STATIC_CACHE, STATIC_MAX_ENTRIES).catch(() => {})
    }
    return response
  })

  if (cached) {
    networkPromise.catch(() => {})
    return cached
  }
  return networkPromise
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (typeof caches?.open === 'function') {
      try {
        const cache = await caches.open(STATIC_CACHE)
        await Promise.allSettled(SHELL_PRECACHE_URLS.map((url) => cache.add(url)))
      } catch {
        // Pre-caching is best-effort and must not block worker installation.
      }
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    if (typeof caches?.keys === 'function' && typeof caches?.delete === 'function') {
      try {
        const names = await caches.keys()
        await Promise.all(
          names
            .filter((name) => !ALLOWED_CACHES.has(name))
            .map((name) => caches.delete(name))
        )
      } catch {
        // Cache cleanup failure must not block worker activation.
      }
    }
    await clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (!request || request.method !== 'GET') return

  let url
  try {
    url = new URL(request.url)
  } catch {
    return
  }

  // Strictly same-origin only: never cache Supabase, CDN fonts, or third-party opaque responses.
  if (url.origin !== self.location.origin) return

  // Never cache API, auth, onboarding, or invite endpoints.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname === '/login' ||
    url.pathname === '/onboarding' ||
    url.pathname === '/join' ||
    url.pathname === '/join-app'
  ) {
    return
  }

  if (request.mode === 'navigate' && isCacheableNavigationPath(url.pathname)) {
    event.respondWith(handleNavigationRequest(request))
    return
  }

  if (isHashedStaticPath(url.pathname)) {
    event.respondWith(handleHashedStaticRequest(request))
    return
  }

  if (isUnhashedAssetPath(url.pathname)) {
    event.respondWith(handleUnhashedAssetRequest(request))
  }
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
      if (await caches.match('/__koko_device_push_pause', { cacheName: PRIVACY_CACHE })) return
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
