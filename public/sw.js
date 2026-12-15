/*
 * Pursuit's service worker. It exists so phones can install the app and show a page when there is no network.
 * It caches ONLY the offline page and the app icons: never pages, API answers or anything else, because those hold lead
 * data and phones get shared and lost. Every other request goes to the network untouched.
 */
const CACHE = "pursuit-shell-v1";
const SHELL = ["/offline.html", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  // Page loads only: try the network, and show the offline page when it fails. Nothing is stored.
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(async () => (await caches.match("/offline.html")) || Response.error()));
});
