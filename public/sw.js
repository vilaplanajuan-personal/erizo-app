/* Erizo — service worker mínimo: red primero; sin conexión, el último dato guardado. */
const CACHE = 'erizo-v2';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'index.html', 'styles.css', 'app.js'])).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const NET_WAIT_MS = 4000;

// Copia guardada, marcada para que la página avise "sin conexión".
function fromCache(res) {
  const h = new Headers(res.headers);
  h.set('x-erizo-cache', '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // Red primero, pero con conexión lenta no esperamos más de NET_WAIT_MS si hay copia.
      const net = fetch(r)
        .then((res) => {
          if (res.status === 200) cache.put(r, res.clone());
          return res;
        })
        .catch(() => null);
      const first = await Promise.race([net, new Promise((ok) => setTimeout(() => ok(undefined), NET_WAIT_MS))]);
      if (first) return first;
      const hit = await cache.match(r);
      if (hit) return fromCache(hit);
      if (first === undefined) {
        const late = await net; // sin copia: esperamos a la red
        if (late) return late;
      }
      if (r.mode === 'navigate') {
        const home = await cache.match('index.html');
        if (home) return fromCache(home);
      }
      return Response.error();
    })(),
  );
});
