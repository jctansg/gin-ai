/**
 * Service worker for Gin AI.
 *
 * The app shell (pages, CSS, scripts, icon and social image) is cached so a page
 * opened once keeps working offline. There is no backend and no network game
 * state, so GET requests are the only traffic.
 */
const CACHE = 'gin-ai-v1';

/** CDN hosts whose files are versioned and safe to cache aggressively. */
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.match(request).then(hit => hit || fetch(request).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return res;
      }))
    );
    return;
  }

  if (url.origin === location.origin) {
    // Network-first so a republished page picks up fresh code immediately,
    // with the cache only as an offline fallback.
    event.respondWith(
      fetch(request).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return res;
      }).catch(() => caches.match(request).then(hit => hit || Response.error()))
    );
  }
});
