/* Service worker de Cercles : l'app s'ouvre même sans réseau.
   Les données ne passent jamais par ici : elles restent dans le stockage du téléphone. */
const CACHE = 'cercles-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'graph.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('cercles-v') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// réseau d'abord (dernière version), cache en secours hors connexion
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
