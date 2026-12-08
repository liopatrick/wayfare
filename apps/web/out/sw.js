/*
 * Wayfare service worker (template). scripts/build-sw.mjs replaces the two placeholders below and
 * writes the result to out/sw.js. Tests run this exact file in a sandbox.
 *
 * Strategy: precache every page and asset of one build under a versioned cache, then serve
 * cache-first. Because the whole build is cached together, pages and their JS chunks always match.
 * Same-origin GET requests are handled. Cross-origin requests are ignored, with one exception: map
 * files from MAP_HOSTS are answered from the user's saved-map cache when present. Calls to weather,
 * geocoding and exchange-rate APIs are never intercepted or cached (the app handles those failing offline).
 */
const VERSION = "080fc3d4b595";
const PRECACHE = [["/404.html","/404.html"],["/_next/static/Zqnx6UdLTrZvxeYp2DMgB/_buildManifest.js","/_next/static/Zqnx6UdLTrZvxeYp2DMgB/_buildManifest.js"],["/_next/static/Zqnx6UdLTrZvxeYp2DMgB/_ssgManifest.js","/_next/static/Zqnx6UdLTrZvxeYp2DMgB/_ssgManifest.js"],["/_next/static/chunks/146-15afd890a77f6fda.js","/_next/static/chunks/146-15afd890a77f6fda.js"],["/_next/static/chunks/1dd3208c-4b472f08243208d9.js","/_next/static/chunks/1dd3208c-4b472f08243208d9.js"],["/_next/static/chunks/301-c7c8aaf7b526f87e.js","/_next/static/chunks/301-c7c8aaf7b526f87e.js"],["/_next/static/chunks/528-83d0c517b44e57e8.js","/_next/static/chunks/528-83d0c517b44e57e8.js"],["/_next/static/chunks/576-479d5e4b136916cd.js","/_next/static/chunks/576-479d5e4b136916cd.js"],["/_next/static/chunks/593-d2898089dd9e8894.js","/_next/static/chunks/593-d2898089dd9e8894.js"],["/_next/static/chunks/816.e84cbe6fd9b1370e.js","/_next/static/chunks/816.e84cbe6fd9b1370e.js"],["/_next/static/chunks/app/_not-found/page-909b75cfdb891045.js","/_next/static/chunks/app/_not-found/page-909b75cfdb891045.js"],["/_next/static/chunks/app/import/page-15c85ccc04302e9f.js","/_next/static/chunks/app/import/page-15c85ccc04302e9f.js"],["/_next/static/chunks/app/layout-d33a15c56781dcd7.js","/_next/static/chunks/app/layout-d33a15c56781dcd7.js"],["/_next/static/chunks/app/new/page-72ad2c8e16859be0.js","/_next/static/chunks/app/new/page-72ad2c8e16859be0.js"],["/_next/static/chunks/app/page-ce87f74b09ff809e.js","/_next/static/chunks/app/page-ce87f74b09ff809e.js"],["/_next/static/chunks/app/trip/page-c998a134cd831f53.js","/_next/static/chunks/app/trip/page-c998a134cd831f53.js"],["/_next/static/chunks/b597d67a.72965f70fc1a78cd.js","/_next/static/chunks/b597d67a.72965f70fc1a78cd.js"],["/_next/static/chunks/ca883fb8-0343c8bd7a845a92.js","/_next/static/chunks/ca883fb8-0343c8bd7a845a92.js"],["/_next/static/chunks/framework-3664cab31236a9fa.js","/_next/static/chunks/framework-3664cab31236a9fa.js"],["/_next/static/chunks/main-app-d7885cf614345da6.js","/_next/static/chunks/main-app-d7885cf614345da6.js"],["/_next/static/chunks/main-e961e67c1dab6e71.js","/_next/static/chunks/main-e961e67c1dab6e71.js"],["/_next/static/chunks/pages/_app-10a93ab5b7c32eb3.js","/_next/static/chunks/pages/_app-10a93ab5b7c32eb3.js"],["/_next/static/chunks/pages/_error-2d792b2a41857be4.js","/_next/static/chunks/pages/_error-2d792b2a41857be4.js"],["/_next/static/chunks/polyfills-42372ed130431b0a.js","/_next/static/chunks/polyfills-42372ed130431b0a.js"],["/_next/static/chunks/webpack-c0407dee576dad08.js","/_next/static/chunks/webpack-c0407dee576dad08.js"],["/_next/static/css/274af7b638ec18ea.css","/_next/static/css/274af7b638ec18ea.css"],["/_next/static/css/fbc79b82cd5a86af.css","/_next/static/css/fbc79b82cd5a86af.css"],["/icons/apple-touch-icon.png","/icons/apple-touch-icon.png"],["/icons/icon-192.png","/icons/icon-192.png"],["/icons/icon-512.png","/icons/icon-512.png"],["/import.html","/import"],["/index.html","/"],["/manifest.webmanifest","/manifest.webmanifest"],["/maplibre/maplibre-gl-worker.mjs","/maplibre/maplibre-gl-worker.mjs"],["/new.html","/new"],["/trip.html","/trip"]]; // [[fetchUrl, cacheKey], ...]
const PREFIX = "wayfare-";
const CACHE = PREFIX + VERSION;
const NOT_FOUND_PAGE = "/404.html";
// Map data the user chose to save offline. It lives in its own cache, deliberately NOT prefixed with
// "wayfare-", so shipping a new app version never deletes saved maps. The page fills it (see lib/offlineMap.ts);
// the worker only reads it, and falls through to the network for anything not saved.
const MAP_CACHE = "wf-map-v1";
const MAP_HOSTS = ["tiles.openfreemap.org"];

self.addEventListener("install", (event) => {
  // No skipWaiting here: a page that is already open keeps the build it loaded until the user
  // accepts the update, so it can never request a chunk from a cache that was deleted.
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // The only cross-origin requests we touch are map files, and only to serve ones the user saved.
    if (MAP_HOSTS.includes(url.hostname)) event.respondWith(savedMapOrNetwork(req));
    return;
  }
  // Next's client router asks for RSC payloads; offline it falls back to a full page load, which we serve below.
  if (url.searchParams.has("_rsc")) return;
  if (req.mode === "navigate") {
    event.respondWith(navigate(url));
    return;
  }
  event.respondWith(cacheFirst(req));
});

async function precache() {
  const cache = await caches.open(CACHE);
  // All-or-nothing: if any file fails, install fails and the previous version keeps serving.
  await Promise.all(
    PRECACHE.map(async ([url, key]) => {
      const res = await fetch(url, { cache: "reload" });
      if (!res.ok) throw new Error("Precache failed for " + url + " (" + res.status + ")");
      await cache.put(key, await unredirect(res));
    }),
  );
}

// A navigation can't be answered with a response that followed a redirect, and hosts often redirect
// /new.html to /new, so rebuild such responses.
async function unredirect(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

function pageKey(pathname) {
  let p = pathname;
  if (p.endsWith("/index.html")) p = p.slice(0, -"/index.html".length) || "/";
  else if (p.endsWith(".html") && p !== NOT_FOUND_PAGE) p = p.slice(0, -".html".length);
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p || "/";
}

async function navigate(url) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(pageKey(url.pathname)); // query string (e.g. ?id=) is ignored: one page serves every trip
  if (hit) return hit;
  try {
    return await fetch(url.href);
  } catch {
    return (await cache.match(NOT_FOUND_PAGE)) || Response.error();
  }
}

async function savedMapOrNetwork(req) {
  const cache = await caches.open(MAP_CACHE);
  const hit = await cache.match(req.url, { ignoreVary: true });
  return hit || fetch(req);
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(new URL(req.url).pathname);
  return hit || fetch(req);
}
