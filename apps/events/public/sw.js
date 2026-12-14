// Runout service worker. Its one job: keep an installed app usable when the
// venue wifi drops or the phone reloads the page with no signal.
//
// - Hashed build files (/_next/static) never change, so they are cached for good.
// - Everything else is network first, so a new deploy always wins when online,
//   with the last good copy as the fallback when the network fails or stalls.
// - Other origins (the database) are left alone, and so is our own API under
//   /api/: its answers are never cached or replayed (the server also sends
//   Cache-Control: no-store), so a director never sees an old save result
//   and the uptime monitor's health check is always live.

const CACHE = "runout-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add("/"))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

// Venue wifi more often stalls than fails. Past this, a saved copy is shown
// and the network reply, if it ever comes, only refreshes the cache.
const NETWORK_WAIT_MS = 3000;

async function networkFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  // A page that was never opened online falls back to the start screen, which still lists saved events.
  const saved = (await cache.match(request)) ?? (request.mode === "navigate" ? await cache.match("/") : undefined);

  const network = fetch(request).then((response) => {
    if (response.ok) cache.put(request, response.clone());
    return response;
  });
  if (!saved) return network;

  // Keep the worker alive until the slow reply has been cached or has failed.
  event.waitUntil(network.catch(() => {}));
  const gaveUp = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS));
  try {
    return (await Promise.race([network, gaveUp])) ?? saved;
  } catch {
    return saved;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith(url.pathname.startsWith("/_next/static/") ? cacheFirst(request) : networkFirst(event));
});
