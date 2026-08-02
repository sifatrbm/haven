// Haven — service worker. Caches the entire app shell so it works fully
// offline (airplane mode, no signal, etc.) after the first visit.
//
// Bump CACHE_VERSION whenever any shipped file changes so clients pick up
// the update instead of serving a stale cached copy. The monthly security
// review task checks this file's freshness as part of its audit.
const CACHE_VERSION = 'haven-v2';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './js/crypto.js',
  './js/db.js',
  './js/charts.js',
  './js/qrsync.js',
  './js/vendor/qrcode-generator.js',
  './js/vendor/jsQR.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

// Cache-first for the app shell (it's a local-only app — nothing here goes
// stale server-side), falling back to network, falling back to the cached
// index.html for navigations so the app still opens with zero connectivity.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.ok && event.request.url.startsWith(self.location.origin)) {
          const clone = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        if (event.request.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});
