/* LTW service worker (plan 3.3). Generated into dist/sw.js by scripts/sw-plugin.ts.
 *
 * - Precaches the app shell so the Snapshot screens, the crisis screen and its
 *   built-in fallback numbers open offline (CLAUDE.md rule 10).
 * - NEVER caches API calls (/v1/...): those carry health answers and results.
 * - Navigations fall back to the cached app shell ('/') when the network fails.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = 'ltw-shell-' + VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ltw-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Health data never goes into a cache.
  if (url.pathname.startsWith('/v1/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/', { ignoreVary: true })));
    return;
  }
  // ignoreVary: module scripts are requested with an Origin header that the precache
  // request did not have; the files are content-hashed, so the cached copy is right.
  event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit || fetch(request)));
});

/* Reminders (brief 6.3). The server sends generic copy from resources only, never her topic,
 * step or anything from her diary (plan 6.4), because it shows on the lock screen. The link
 * must be on this site; anything else opens the start page. */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  if (typeof data.title !== 'string' || data.title === '') return;
  const url = typeof data.url === 'string' ? data.url : '/';
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: typeof data.body === 'string' ? data.body : '',
      icon: '/icons/icon-192.png',
      tag: 'ltw-reminder',
      data: { url: url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let target = '/';
  try {
    const u = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
    if (u.origin === self.location.origin) target = u.pathname + u.search + u.hash;
  } catch (e) {
    target = '/';
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
          return c.navigate(target).then((w) => (w || c).focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
