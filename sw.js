// VocoFix PWA Service Worker — Network-First + 离线全功能兜底缓存
const CACHE_NAME = 'vocofix-app-v36';
const CORE_ASSETS = [
  './',
  './index.html',
  './studio.css?v=123',
  './manifest.json?v=123',
  './voco-icon.svg?v=123',
  './apple-touch-icon.png?v=123',
  './icon-192.png?v=123',
  './icon-512.png?v=123',
  './app.js?v=123',
  './take-pair.js?v=107',
  './i18n.js?v=121',
  './coach-engine.js?v=102',
  './suno-features.js?v=121',
  './piano-keyboard.js?v=121',
  './voloco-studio.js?v=121',
  './yin-pitch.js?v=13',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // 仅拦截同源 GET 请求；放行 POST、/api/ 与外部表单回传请求
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});
