// Service worker : l'app s'ouvre même sans réseau (réseau d'abord, copie locale en secours).
const CACHE = 'pointage-v3';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './logic.js', './store.js', './calendar.js', './sheet.js',
  './export-pdf.js', './manifest.json', './icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const fresh = await fetch(event.request);
      if (fresh.ok) {
        const cache = await caches.open(CACHE);
        cache.put(event.request, fresh.clone());
      }
      return fresh;
    } catch {
      return (await caches.match(event.request, { ignoreSearch: true })) || caches.match('./index.html');
    }
  })());
});
