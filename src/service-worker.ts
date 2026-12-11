/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Keeps the app and MediaPipe's runtime and models in Cache Storage, so return visits start
// without downloading ~20 MB again and the app works offline once it has been used.
//
// - MediaPipe files (/mediapipe/…) are cache-first in their own cache, kept across app releases:
//   their URLs are pinned to a tasks-vision version, so they never change in place.
// - The app's own build files are precached on install and served cache-first (their names are
//   hashed per release).
// - Pages are network-first, falling back to the cached app shell offline.
import { build, files, version } from "$service-worker";

const sw = self as unknown as ServiceWorkerGlobalScope;
const APP = `app-${version}`;
const MEDIAPIPE = "mediapipe-tasks-vision-1.3.0";
const SHELL = "/";
const precache = [...build, ...files.filter(f => !f.startsWith("/mediapipe/")), SHELL];

sw.addEventListener("install", event => {
  event.waitUntil(caches.open(APP).then(cache => cache.addAll(precache)).then(() => sw.skipWaiting()));
});

sw.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== APP && key !== MEDIAPIPE) await caches.delete(key);
    await sw.clients.claim();
  })());
});

const inflight = new Map<string, Promise<Response>>();

/** From the cache, else fetched once (concurrent requests share the download) and stored. */
async function cacheFirst(cacheName: string, request: Request): Promise<Response> {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  let pending = inflight.get(request.url);
  if (!pending) {
    pending = fetch(request.url).then(async res => {
      if (res.ok) await cache.put(request.url, res.clone());
      return res;
    }).finally(() => inflight.delete(request.url));
    inflight.set(request.url, pending);
  }
  return (await pending).clone();
}

sw.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith("/mediapipe/")) {
    event.respondWith(cacheFirst(MEDIAPIPE, request));
  } else if (precache.includes(url.pathname) && request.mode !== "navigate") {
    event.respondWith(cacheFirst(APP, request));
  } else if (request.mode === "navigate") {
    // Network first so a new release shows up; the cached shell when offline (it's an SPA,
    // so the shell serves every route).
    event.respondWith(fetch(request).catch(async () => (await caches.match(SHELL, { cacheName: APP })) ?? Response.error()));
  }
});
