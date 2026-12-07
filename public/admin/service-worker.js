const CACHE_ADMIN = 'enlazados-admin-v1';
const ARCHIVOS_ADMIN = ['/admin/', '/admin/index.html', '/admin/manifest.json', '/admin/css/admin.css', '/admin/js/admin.js', '/css/enlazados.css', '/logo-enlazados.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_ADMIN).then((cache) => cache.addAll(ARCHIVOS_ADMIN)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('enlazados-admin-') && key !== CACHE_ADMIN).map((key) => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener('fetch', (event) => {
  const req = event.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/uploads/')) return;
  event.respondWith(fetch(req).then((resp) => {
    if (resp.ok) caches.open(CACHE_ADMIN).then((cache) => cache.put(req, resp.clone()));
    return resp;
  }).catch(() => caches.match(req).then((cached) => cached || caches.match('/admin/'))));
});
