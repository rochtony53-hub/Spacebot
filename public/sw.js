/* SpaceBot : service worker minimal (installation PWA + page de secours hors ligne).
   Les appels /api, /media, /p et /sitemap ne sont jamais interceptes. */
const CACHE = 'spacebot-shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/icon-192.png', '/icon-96.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (/^\/(api|media|p)\//.test(url.pathname) || url.pathname === '/sitemap.xml') return;
  // reseau d'abord (toujours a jour), cache en secours
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok && (SHELL.includes(url.pathname) || req.mode === 'navigate')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? '/' : req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req.mode === 'navigate' ? '/' : req).then((r) => r || new Response('Hors ligne', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })))
  );
});
