'use strict';

// Incrémenter cette constante à chaque déploiement (§16) pour forcer le
// renouvellement du cache chez les clients déjà installés.
var CACHE_VERSION = 'v3';
var CACHE_NAME = 'artisans-os-' + CACHE_VERSION;

var FILES_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  './data.js',
  './dates.js',
  './money.js',
  './parser.js',
  './store.js',
  './copilot.js',
  './icons.js',
  './app.js',
  './fonts/inter-latin-400-normal.woff2',
  './fonts/inter-latin-500-normal.woff2',
  './fonts/inter-latin-600-normal.woff2',
  './fonts/inter-latin-700-normal.woff2',
  './favicon.svg',
  './apple-touch-icon.png',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) { return cache.addAll(FILES_TO_CACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (key) { return key !== CACHE_NAME; })
            .map(function (key) { return caches.delete(key); })
        );
      })
      .then(function () { return self.clients.claim(); })
  );
});

// Cache-first : on sert le cache immédiatement si disponible, sinon le réseau,
// et on met à jour le cache en tâche de fond pour la prochaine visite.
self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then(function (cached) {
      var networked = fetch(event.request)
        .then(function (response) {
          if (response && response.status === 200 && response.type === 'basic') {
            var copy = response.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(event.request, copy); });
          }
          return response;
        })
        .catch(function () { return cached; });

      return cached || networked;
    })
  );
});
