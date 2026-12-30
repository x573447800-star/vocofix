const BUILD_VERSION = 199;
const CACHE_NAME = 'vocofix-app-v199';
const MEDIA_CACHE = 'vocofix-media-v1';

// 首屏核心壳资产：install 时优先从旧缓存零流量复用同版本号文件，只下载本次真正变更的极少数文件
const CORE_ASSETS = [
  './index.html?v=199',
  './layout.css?v=128',
  './studio.css?v=148',
  './practice.css?v=199',
  './manifest.json?v=152',
  './voco-icon.svg?v=150',
  './app.js?v=199',
  './background-picker.js?v=195',
  './practice-audio.js?v=162',
  './mic.js?v=178',
  './take-pair.js?v=178',
  './i18n.js?v=199',
  './vocal-acoustics.js?v=145',
  './coach-engine.js?v=146',
  './suno-features.js?v=192',
  './piano-keyboard.js?v=199',
  './voloco-studio.js?v=192',
  './yin-pitch.js?v=145',
];

// 大体积媒体与子页资产：跨版本持久化于 vocofix-media-v1，不阻塞新版 SW 安装，首次访问自动缓存
const MEDIA_ASSETS = [
  './grand-148.bin',
  './instruments-181.png',
  './voice-stage.jpg',
  './voice-stage-portrait-182.jpg',
  './voice-stage-female-gold-183b.jpg',
  './voice-stage-female-violet-183b.jpg',
  './voice-stage-male-amber-183b.jpg',
  './voice-stage-male-blue-183b.jpg',
  './voice-stage-male-red-183b.jpg',
  './stage-grand.jpg',
  './piano-credits.txt',
  './check30.html?v=165',
  './check30.js?v=165',
  './apple-touch-icon-150.png',
  './apple-touch-icon.png',
  './icon-192.png?v=150',
  './icon-512.png?v=150',
  './pricing.html',
  './terms.html',
  './privacy.html',
];

const shell = new URL(CORE_ASSETS[0], self.location.href);
const scope = new URL('./', self.location.href);
const coreSet = new Set(CORE_ASSETS.map(path => new URL(path, scope).href));
const mediaSet = new Set(MEDIA_ASSETS.map(path => new URL(path, scope).href));

// 启动提速：常规打开时网络与本机缓存同时抢跑，网络超过 1.2 秒就先显示缓存
const NAV_TIMEOUT_MS = 1200;
function raceNavigation(event, request, cachedUrl, forceNetwork = false) {
  const network = fetch(request, { cache: 'no-store' }).then(res => (res.ok ? res : null)).catch(() => null);
  event.waitUntil(network);
  return (async () => {
    if (forceNetwork) {
      return (await network) || (await caches.match(cachedUrl)) || Response.error();
    }
    const timer = new Promise(resolve => setTimeout(() => resolve('timeout'), NAV_TIMEOUT_MS));
    const first = await Promise.race([network, timer]);
    if (first && first !== 'timeout') return first;
    const hit = (await caches.match(cachedUrl, { cacheName: CACHE_NAME })) || (await caches.match(cachedUrl));
    if (hit) return hit;
    return (await network) || Response.error();
  })();
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = [...coreSet];
    const toFetch = [];
    for (const url of urls) {
      // 同版本号文件直接从旧缓存复用，避免国内慢网重复下载未变更资源导致升级超时卡死
      const existing = url === shell.href ? null : await caches.match(url);
      if (existing) {
        if (typeof cache.put === 'function') await cache.put(url, existing.clone ? existing.clone() : existing);
      } else {
        toFetch.push(url);
      }
    }
    if (toFetch.length) {
      await cache.addAll(toFetch.map(url => new Request(url, { cache: 'reload' })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k.startsWith('vocofix-app-v') && k !== CACHE_NAME)
        .map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin) return;

  if (req.mode === 'navigate' && [scope.pathname, shell.pathname].includes(url.pathname)) {
    const reqVer = Number(url.searchParams.get('v')) || 0;
    const forceNewer = reqVer > BUILD_VERSION;
    if (reqVer < BUILD_VERSION) url.searchParams.set('v', String(BUILD_VERSION));
    event.respondWith(raceNavigation(event, url, shell.href, forceNewer));
  } else if (req.mode === 'navigate' && url.pathname === new URL('./check30.html', scope).pathname) {
    event.respondWith(raceNavigation(event, req, new URL('./check30.html?v=165', scope).href, false));
  } else if (coreSet.has(req.url)) {
    event.respondWith(
      caches.match(req, { cacheName: CACHE_NAME }).then(hit => hit || fetch(req))
    );
  } else if (mediaSet.has(req.url)) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok) {
        try {
          const mediaCache = await caches.open(MEDIA_CACHE);
          if (typeof mediaCache.put === 'function') await mediaCache.put(req, res.clone ? res.clone() : res);
        } catch {}
      }
      return res;
    })());
  }
});
