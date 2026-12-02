// Service worker: makes the app open offline.
//
// On install it saves the app files. After that, every same-origin request is
// answered from the saved copy straight away while a fresh copy is fetched in
// the background, so updates appear the next time the app is opened.

const CACHE = 'sketchpad-v1';
const PRECACHE = [
  './',
  'index.html',
  'style.css',
  'src/app.js',
  'src/strokes.js',
  'src/palette.js',
  'src/guides.js',
  'src/tools.js',
  'src/pencil.js',
  'src/brush.js',
  'src/export.js',
  'src/storage.js',
  'src/view.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      const refresh = fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => undefined);
      if (cached) {
        event.waitUntil(refresh);
        return cached;
      }
      return (await refresh) || Response.error();
    }),
  );
});
