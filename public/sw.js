const CACHE_VERSION = 'mi-casa-pwa-v9';
const EXPIRY_STATE_CACHE = 'mi-casa-expiry-state-v1';
const EXPIRY_STATE_KEY = '/__mi_casa_expiring_state__';

const SHELL_ASSETS = [
  '/',
  '/mi-casa',
  '/comidas',
  '/mi-compra',
  '/cerca-de-mi',
  '/ajustes',
  '/mis-casas',
  '/manifest.webmanifest',
  '/logo-mi-casa.jpg',
  '/chef-tomate.svg',
  '/chef-tomate-96.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) =>
        Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url).catch(() => undefined)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION && key !== EXPIRY_STATE_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin auth, Firebase, Maps, SW updates, or backend API routes
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/__')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') return;

  // Navigation requests: Network-first with offline cache fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return (await caches.match('/')) || Response.error();
        })
    );
    return;
  }

  // Next.js JS/CSS bundles: Network-first with offline cache fallback so client bundles
  // always match freshly rendered SSR HTML (prevents React hydration mismatches).
  const isCodeBundle =
    url.pathname.startsWith('/_next/') || /\.(?:css|js|mjs)$/i.test(url.pathname);

  if (isCodeBundle) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || Response.error())
    );
    return;
  }

  // Static media assets (images, icons, fonts): Stale-while-revalidate
  const isMediaAsset =
    url.pathname.startsWith('/images/') ||
    /\.(?:png|jpg|jpeg|webp|svg|ico|woff2?)$/i.test(url.pathname);

  if (isMediaAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.status === 200) {
              const copy = response.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkPromise;
      })
    );
  }
});

// Store latest expiring products snapshot from the app so Periodic Background Sync can notify
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SYNC_EXPIRING_ITEMS' || !data.payload) return;
  event.waitUntil(
    caches.open(EXPIRY_STATE_CACHE).then((cache) =>
      cache.put(
        new Request(EXPIRY_STATE_KEY),
        new Response(JSON.stringify(data.payload), {
          headers: { 'Content-Type': 'application/json' },
        })
      )
    )
  );
});

// Handle standard Web Push (VAPID) payloads even when the PWA is closed
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Mi Casa · Caducidad próxima',
    body: 'Tienes productos que conviene revisar pronto.',
    url: '/mi-casa?filtro=caducidad',
    tag: 'mi-casa-caducidad-push',
    requireInteraction: false,
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
        tag: parsed.tag || payload.tag,
        requireInteraction: Boolean(parsed.requireInteraction),
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/chef-tomate-96.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag,
      renotify: true,
      requireInteraction: payload.requireInteraction,
      vibrate: [160, 80, 160],
      data: { url: payload.url },
    })
  );
});

// Keep push subscription alive if the browser rotates endpoint keys in the background
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldSub = event.oldSubscription;
        const appServerKey = oldSub && oldSub.options ? oldSub.options.applicationServerKey : null;
        if (!appServerKey || !self.registration.pushManager) return;
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      } catch {
        // Next time the user opens Mi Casa, the app automatically re-syncs the subscription
      }
    })()
  );
});

// Periodic Background Sync (supported on installed Android Chrome PWAs)
self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'mi-casa-expiry-check') return;
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(EXPIRY_STATE_CACHE);
        const resp = await cache.match(EXPIRY_STATE_KEY);
        if (!resp) return;
        const snapshot = await resp.json();
        const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
        if (items.length === 0) return;

        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const urgent = items
          .map((item) => {
            const parts = String(item.expiryDate || '').split('-').map(Number);
            if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
            const target = new Date(parts[0], parts[1] - 1, parts[2]);
            const daysLeft = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            return { ...item, daysLeft };
          })
          .filter((item) => item && item.daysLeft <= 3 && item.daysLeft >= -2);

        if (urgent.length === 0) return;

        const title =
          urgent.length === 1
            ? `Caducidad próxima: ${urgent[0].name}`
            : `${urgent.length} productos próximos a caducar`;
        const summary = urgent
          .slice(0, 3)
          .map((i) => {
            const label =
              i.daysLeft < 0
                ? 'caducado'
                : i.daysLeft === 0
                  ? 'caduca hoy'
                  : i.daysLeft === 1
                    ? 'caduca mañana'
                    : `en ${i.daysLeft} días`;
            return `${i.name} (${label})`;
          })
          .join(', ');

        await self.registration.showNotification(title, {
          body: `${summary}. Toca para revisarlos en Mi casa.`,
          icon: '/chef-tomate-96.png',
          badge: '/pwa-192x192.png',
          tag: 'mi-casa-caducidad-sync',
          data: { url: '/mi-casa?filtro=caducidad' },
        });
      } catch {
        // Silent fallback
      }
    })()
  );
});

// Focus or open Mi Casa filtered by expiry when tapping a notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/mi-casa?filtro=caducidad';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
