'use strict';

const SHELL_CACHE = 'score-mantra-shell-v3';
const DATA_CACHE = 'score-mantra-data-v3';
const SHELL = [
  '/',
  '/scorer',
  '/admin',
  '/api-docs.html',
  '/overlay/scorebar',
  '/overlay/batsman',
  '/overlay/lastballs',
  '/overlay/boundary',
  '/overlay/target',
  '/overlay/toss',
  '/overlay/summary',
  '/overlay/result',
  '/overlay/player',
  '/css/app.css',
  '/js/common.js',
  '/js/overlays.js',
  '/api/server/socket.io/socket.io.js',
  '/favicon.svg',
  '/favicon.png',
  '/assets/logo.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/apple-touch-icon.png',
  '/og-image.png',
  '/manifest.webmanifest'
];
const CACHEABLE_API = /^\/api\/(matches|config|theme|teams|players|series|leaderboard|points|external\/score|auth\/me)(\/|$)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function cacheFirst(request) {
  return caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response && response.ok) {
      const copy = response.clone();
      caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  }));
}

function networkFirst(request, data) {
  return fetch(request).then((response) => {
    if (response && response.ok) {
      const copy = response.clone();
      caches.open(data ? DATA_CACHE : SHELL_CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  }).catch(() => caches.match(request, { ignoreSearch: true }).then((cached) => {
    if (cached) return cached;
    if (data) {
      return new Response(JSON.stringify({ offline: true }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return caches.match('/').then((home) => home || Response.error());
  }));
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, false));
    return;
  }

  if (CACHEABLE_API.test(url.pathname)) {
    event.respondWith(networkFirst(request, true));
    return;
  }

  event.respondWith(cacheFirst(request));
});
