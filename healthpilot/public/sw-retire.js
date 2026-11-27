/* Served as /sw.js on the OLD address only (deploy/change-domain.sh).
 * The old service worker loads pages network-first, so online visitors already get the
 * "we've moved" page; this replacement just deletes the old offline copy and removes
 * itself, so nothing stale is left behind. Saved data (localStorage) is untouched:
 * moved.html still needs it to carry the data across. */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
  })());
});
