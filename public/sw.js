// SchoolLane service worker: installable app shell, offline fallback, and Web Push.
// Live data (Supabase, /api) is never cached so families and staff always see current state.
const VERSION = 'schoollane-v2';
const SHELL = `${VERSION}-shell`;
const STATIC = `${VERSION}-static`;
const PRECACHE = [
  '/offline.html',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith('schoollane-') && !name.startsWith(VERSION)).map((name) => caches.delete(name)),
      );
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

function isStatic(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    /\.(?:png|svg|ico|woff2?)$/.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    // Network first so deployments and sign-in state are always fresh; cached shell when offline.
    event.respondWith(
      (async () => {
        try {
          const response = (await event.preloadResponse) || (await fetch(request));
          if (response.ok && url.pathname === '/') {
            const copy = response.clone();
            caches.open(SHELL).then((cache) => cache.put('/', copy));
          }
          return response;
        } catch {
          const cache = await caches.open(SHELL);
          return (url.pathname === '/' && (await cache.match('/'))) || (await cache.match('/offline.html'));
        }
      })(),
    );
    return;
  }

  if (isStatic(url)) {
    // Hashed build assets and icons are immutable: cache first.
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  const message = {
    title: 'SchoolLane',
    body: 'You have a transport update.',
    path: '/?view=notifications',
  };
  try {
    Object.assign(message, event.data?.json() ?? {});
  } catch {
    /* Keep generic text. */
  }
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      icon: '/icon-192.png',
      badge: '/icon-maskable-192.png',
      tag: message.id,
      data: { path: message.path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.path || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.length) {
        await windows[0].navigate(url.href);
        await windows[0].focus();
      } else await self.clients.openWindow(url.href);
    })(),
  );
});
