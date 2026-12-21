/* Trackbase service worker (v3)
   What it does:
   - On first visit it saves the app files, so the app opens even with no internet.
   - For the app page itself it asks the network first (so you always get your newest version
     when online) and falls back to the saved copy when offline or the network is slow.
   - Icons and the manifest are served from the saved copy for speed.
   - It only ever saves the files listed in FILES. Everything else (version.json update checks,
     requests to the cloud, anything with a "?" in the address) is left to the browser, so the
     saved storage cannot grow without limit and sign-in codes are never stored.
   - It also shows phone alerts sent by the Trackbase server (see the push handler at the bottom).
   To force everyone onto a fresh cache after you change files, bump the number in CACHE. */
const CACHE = 'trackbase-v4';
const FILES = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './favicon-32.png',
  './favicon-48.png'
];
/* the full addresses of those files, for exact matching */
const KNOWN = new Set(FILES.map(f => new URL(f, self.location).pathname));

self.addEventListener('install', event => {
  /* one missing icon must not stop the whole install, so each file is saved on its own */
  event.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(FILES.map(f => c.add(f).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  /* remove caches from older versions, then take control of open tabs */
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Try the network, but give up after `ms` so a bad connection doesn't hang the app. */
const timeout = (ms, p) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout')), ms);
  p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; /* leave everything else alone */

  /* The app page: network first, saved copy as fallback. */
  if (req.mode === 'navigate') {
    event.respondWith(
      timeout(4000, fetch(req)).then(res => {
        /* keep a clean copy only: not when the address carries a sign-in code or other "?" parts */
        if (res.ok && !url.search) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); }
        return res;
      }).catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  /* Icons, manifest: saved copy first, otherwise fetch and save. Only the files in FILES, never anything with a "?". */
  if (url.search || !KNOWN.has(url.pathname)) return;
  event.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});

/* ---------- phone alerts (sent by the Trackbase server, shown even when the app is closed) ---------- */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'Trackbase').slice(0, 80);
  const opts = {
    body: String(d.body || '').slice(0, 240),
    icon: './icon-192.png',
    tag: String(d.tag || 'trackbase').slice(0, 40),
    data: { go: './' }
  };
  event.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  /* always open our own app, never an address that came in the message */
  const target = new URL('./', self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) { if (c.url.startsWith(target) && 'focus' in c) return c.focus(); }
      return self.clients.openWindow(target);
    })
  );
});
