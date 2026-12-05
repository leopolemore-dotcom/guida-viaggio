// Service worker della guida Vietnam: il sito resta consultabile offline.
// Pagina: prima la rete (così arrivano gli aggiornamenti), poi la cache.
// Leaflet e tile della mappa: prima la cache, poi la rete.
const VERSIONE = 'vn-v1';
const BASE = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSIONE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSIONE && k !== 'vn-tile').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((r) => {
      if (r.ok) {
        const copia = r.clone();
        caches.open(VERSIONE).then((c) => c.put(req.mode === 'navigate' ? './index.html' : req, copia));
      }
      return r;
    }).catch(() => caches.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true })));
    return;
  }
  if (url.hostname === 'unpkg.com' || url.hostname.endsWith('tile.openstreetmap.org')) {
    e.respondWith(caches.open('vn-tile').then((c) => c.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }))));
  }
  // API (meteo, cambio, foglio): l'app tiene le sue copie in localStorage.
});
