// Guarda la app completa de una sola versión, para que nunca se mezclen archivos.
const CACHE = 'lector-v8';               // subir junto con VERSION de app.js en cada cambio
const APP = ['./', 'index.html', 'app.js', 'worker.js', 'unrar.wasm', 'manifest.webmanifest', 'prexius-192.png', 'prexius-512.png', 'favicon.png', 'logo.svg'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('lector-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => clients.claim())
));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
