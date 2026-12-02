// Service worker: guarda la app y SQLite para que funcione sin conexión.
// Al publicar una versión nueva, cambia VERSION para renovar la caché.
const VERSION = 'atss-v12';
const APP = [
  './', './index.html', './css/app.css', './manifest.webmanifest', './icono.svg',
  './js/app.js', './js/db.js', './js/db.worker.js', './js/config.js', './js/boe.js', './js/cargar-norma.js', './js/proponer.js', './js/cifrado.js', './js/pss.js', './js/extraer-pdf.js', './js/obras.js', './js/visitas.js', './js/acta.js', './js/copia.js',
  './sql/schema.sql', './sql/seed_catalogo.sql',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'www.boe.es') return; // las consultas al BOE no se guardan
  // SQLite del CDN: primero caché (no cambia nunca dentro de una versión fijada).
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(resp => {
      const copia = resp.clone();
      caches.open(VERSION).then(c => c.put(e.request, copia));
      return resp;
    })));
    return;
  }
  // La app: red primero para recoger actualizaciones; sin conexión, caché.
  e.respondWith(fetch(e.request).then(resp => {
    const copia = resp.clone();
    caches.open(VERSION).then(c => c.put(e.request, copia));
    return resp;
  }).catch(() => caches.match(e.request)));
});
