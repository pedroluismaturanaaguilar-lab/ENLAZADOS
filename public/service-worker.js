// Estrategia: SIEMPRE se intenta primero la red (asi nunca se queda una version vieja del sitio)
// y solo si no hay conexion se usa la copia guardada.
const CACHE_NAME = 'enlazados-v10';
const ARCHIVOS_BASE = ['/', '/css/style.css', '/css/temporadas.css', '/css/enlazados.css', '/js/temporadas.js', '/js/app.js', '/manifest.json', '/logo-enlazados.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ARCHIVOS_BASE)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((n) => Promise.all(n.filter((x) => x !== CACHE_NAME).map((x) => caches.delete(x)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // API, sockets, archivos subidos y panel admin: nunca desde cache
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/admin')) return;
  event.respondWith(
    fetch(req).then((resp) => {
      if (resp && resp.ok) { const copia = resp.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copia)); }
      return resp;
    }).catch(() => caches.match(req).then((c) => c || caches.match('/')))
  );
});
