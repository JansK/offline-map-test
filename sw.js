// Keeps the app itself, plus map fonts and icons, available with no connection.
// Map tiles are stored separately by the page in IndexedDB.
const CACHE = "offline-map-v1";
const SHELL = [
  "./", "./index.html", "./manifest.json", "./icon.svg",
  "./vendor/maplibre-gl.js", "./vendor/maplibre-gl.css",
  "./vendor/pmtiles.js", "./vendor/basemaps.js"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return; // map archive reads go straight to the network
  const url = new URL(req.url);

  // Fonts and icons: saved copy first.
  if (url.hostname === "protomaps.github.io") {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  // The app's own files: network first so updates show, saved copy when offline.
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true })
      .then(hit => hit || caches.match("./index.html"))));
  }
});
