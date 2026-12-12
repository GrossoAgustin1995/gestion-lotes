const V = '__VERSION__';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const save = (req, r) => { if (r && (r.ok || r.type === 'opaque')) { const c = r.clone(); caches.open(V).then(x => x.put(req, c)); } return r; };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    // La app: se abre al instante la copia guardada en el teléfono (sirve sin señal o con señal muy débil)
    // y en segundo plano se baja la versión nueva para la próxima vez. Si no hay copia, se va a la red.
    const net = fetch(e.request).then(r => save(e.request, r));
    e.waitUntil(net.catch(() => { }));
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || net.catch(() => caches.match('index.html'))));
  } else if (u.host.endsWith('fonts.googleapis.com') || u.host.endsWith('fonts.gstatic.com')) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(x => save(e.request, x))));
  }
});
