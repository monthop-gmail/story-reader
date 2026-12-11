// service worker — เก็บตัวแอปไว้ใช้ออฟไลน์ (scripts/build.mjs ใส่ VERSION และรายการไฟล์ให้ตอน build)
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = 'shell-' + VERSION;
const RUNTIME = 'runtime-v1'; // cmaps / ฟอนต์มาตรฐานของ pdf.js — โหลดเมื่อใช้แล้วเก็บไว้

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })));
    // ติดตั้งครั้งแรก (ยังไม่มีเวอร์ชันเก่า) ใช้งานได้ทันที
    if (!self.registration.active) self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./', { cacheName: SHELL }).then((r) => r || fetch(req)));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && /\/vendor\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\//.test(url.pathname)) {
      const copy = res.clone();
      caches.open(RUNTIME).then((c) => c.put(req, copy));
    }
    return res;
  })());
});
