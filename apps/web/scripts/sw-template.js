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
