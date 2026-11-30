// Service Worker：離線也能練習。
// 程式與資料：先用快取、背景更新（下次開啟就是新版）；Three.js（CDN）：第一次載入後快取；即時風況不經過這裡。
// 改版時把 VERSION 加一。
const VERSION = 'v18';
const SHELL = `sim-shell-${VERSION}`, CDN = 'sim-cdn-v1';
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'src/audio/audio.js',
  'src/audio/speech.js',
  'src/autopilot/autopilot.js',
  'src/course/route.js',
  'src/course/turnShape.js',
  'src/exam/exam.js',
  'src/exam/geo.js',
  'src/exam/items.js',
  'src/input/controls.js',
  'src/input/gamepad.js',
  'src/input/gyro.js',
  'src/input/keyboard.js',
  'src/input/touch.js',
  'src/main.js',
  'src/net/liveWind.js',
  'src/physics/collision.js',
  'src/physics/engine.js',
  'src/physics/environment.js',
  'src/physics/speed.js',
  'src/physics/vessel.js',
  'src/physics/world.js',
  'src/render/boatModel.js',
  'src/render/environment3d.js',
  'src/render/map2d.js',
  'src/render/scene3d.js',
  'src/render/vr.js',
  'src/sim/runner.js',
  'src/ui/examUi.js',
  'src/ui/feedback.js',
  'src/ui/hud.js',
  'src/ui/gauges.js',
  'src/ui/scoreCard.js',
  'src/util/math.js',
  'src/styles.css',
  'data/boats.json',
  'data/course.json',
  'data/mnemonics.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(FILES);
    try { await (await caches.open(CDN)).add(new Request(THREE_URL, { mode: 'cors' })); } catch { /* 沒網路時下次再抓 */ }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('sim-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.href.startsWith('https://cdn.jsdelivr.net/')) {
    e.respondWith(caches.open(CDN).then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  if (url.origin !== self.location.origin) return; // 即時風況等外部服務直接連網
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('離線中，這個檔案還沒有快取', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
});
