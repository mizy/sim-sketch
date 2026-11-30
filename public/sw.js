// The build manifest includes the hashed JS, CSS and geometry kernel. Cache the entire release together.
const prefix = 'sim-sketch-shell-' + self.registration.scope + '::';
const cacheName = prefix + '__RELEASE__';
const indexUrl = new URL('index.html', self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch('./asset-manifest.json', {cache:'reload'});
    if (!response.ok) throw new Error('无法获取离线清单');
    const manifest = await response.json();
    const paths = new Set(['index.html','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','maskable.png']);
    for (const entry of Object.values(manifest)) {
      paths.add(entry.file);
      for (const file of [...(entry.css ?? []), ...(entry.assets ?? [])]) paths.add(file);
    }
    const cache = await caches.open(cacheName);
    await cache.addAll([...paths].map(path => new Request(new URL(path, self.registration.scope), {cache:'reload'})));
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.origin + url.pathname;
  const target = request.mode === 'navigate' && (path === self.registration.scope || path === indexUrl) ? indexUrl : request;
  event.respondWith(caches.match(target, {cacheName, ignoreVary: true}).then(cached => cached || fetch(request)));
});
self.addEventListener('message', event => {
  if (event.data === 'activate-update') event.waitUntil(self.skipWaiting());
});
