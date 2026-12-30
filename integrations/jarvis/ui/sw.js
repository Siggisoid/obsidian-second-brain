// Jarvis stays on the phone. This keeps the window on the device and hands every question to the PC;
// while the PC cannot be reached, away.js answers in its place.
import { adopt, answer, seen, unsent } from "./away.js";

const FILES = ["/", "/core.js", "/orb.js", "/shape.js", "/ear.js", "/map.js", "/way.js", "/wake.js", "/icon.png", "/manifest.json"];
const MAP = ["/hands/maplibre-gl.js", "/hands/maplibre-gl.css"]; // only there after setup_jarvis.py
const SHELL = "jarvis-window", KEPT = ["/memory", "/names"];
const store = async () => { const cache = await caches.open(SHELL); await cache.addAll(FILES); await cache.addAll(MAP).catch(() => {}); };

let isHome = null, askedAt = 0, asking = null;
async function ask() {
  for (let tries = isHome ? 2 : 1; tries; tries--) { // one lost answer on the train is not yet a PC that is off
    try {
      const res = await fetch("/events", { signal: AbortSignal.timeout(3500) });
      if (res.ok) { await seen(await res.json()); await unsent((talks) => fetch("/away", { method: "POST", body: JSON.stringify({ talks }) })); return true; }
    } catch { /* the next try, or away */ }
  }
  return false;
}
function home() {
  if (asking) return isHome === false ? Promise.resolve(false) : asking; // away nobody waits for a PC that is off
  if (isHome !== null && Date.now() - askedAt < (isHome ? 4000 : 10000)) return Promise.resolve(isHome);
  asking = ask().then((is) => { isHome = is; askedAt = Date.now(); asking = null; return is; });
  return isHome === false ? Promise.resolve(false) : asking;
}

async function serve(request, path) {
  if (await home()) {
    const given = path === "/connect" && request.method === "POST" ? await request.clone().text() : "";
    try {
      const res = await fetch(request);
      if (res.ok && KEPT.includes(path)) await (await caches.open(SHELL)).put(path, res.clone());
      if (res.ok && given && !(await res.clone().json()).problem) await adopt(JSON.parse(given)).catch(() => {}); // the AI connected on this device thinks here too
      if (res.status !== 502 && res.status !== 504) return res; // these say: the PC is on, Jarvis is not
    } catch (err) {
      if (request.signal.aborted || request.method !== "GET") throw err;
    }
    isHome = false; askedAt = Date.now();
  }
  return KEPT.includes(path) && await caches.match(path, { cacheName: SHELL }) || answer(path, request);
}

self.oninstall = (event) => { self.skipWaiting(); event.waitUntil(store().then(() => caches.open(SHELL)).then((cache) => cache.addAll(KEPT).catch(() => {}))); };
self.onactivate = (event) => event.waitUntil(self.clients.claim());
self.onfetch = (event) => {
  const { request } = event, { origin, pathname } = new URL(request.url);
  if (origin !== location.origin) return;
  if (request.method === "GET" && [...FILES, ...MAP].includes(pathname)) { // at once from the device; the next start has what is new on the PC
    if (pathname === "/") event.waitUntil(home().then((is) => is && store()).catch(() => {}));
    event.respondWith(caches.match(pathname, { cacheName: SHELL }).then((kept) => kept || fetch(request)));
    return;
  }
  event.respondWith(serve(request, pathname));
};
