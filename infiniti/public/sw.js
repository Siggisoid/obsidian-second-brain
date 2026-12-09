// INFINITI service worker: app shell cache for offline use.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'infiniti-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const c = await caches.open(CACHE);
      await c.addAll(['./', './index.html', './manifest.webmanifest', './icons/icon.svg']);
      // Every file of the build (all apps, fonts, hand tracking runtime), so
      // apps that were never opened online still start offline. A file that
      // fails to load is skipped; it is cached later on first use.
      try {
        const list = await (await fetch('./precache.json', { cache: 'no-store' })).json();
        if (Array.isArray(list)) await Promise.allSettled(list.map((f) => c.add('./' + f)));
      } catch {
        /* dev build or missing list: runtime caching still applies */
      }
    })(),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('infiniti-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('./index.html', copy));
      return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })),
  );
});
