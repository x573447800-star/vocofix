const CACHE_NAME = 'vocofix-app-v142';
const CORE_ASSETS = [
  './index.html?v=142',
  './check30.html?v=142',
  './check30.js?v=142',
  './layout.css?v=128',
  './studio.css?v=123',
  './manifest.json?v=142',
  './voco-icon.svg?v=128',
  './apple-touch-icon.png?v=128',
  './icon-192.png?v=128',
  './icon-512.png?v=128',
  './app.js?v=142',
  './practice-audio.js?v=142',
  './mic.js?v=142',
  './take-pair.js?v=142',
  './i18n.js?v=142',
  './practice.css?v=142',
  './privacy.html',
  './vocal-acoustics.js?v=142',
  './coach-engine.js?v=142',
  './suno-features.js?v=142',
  './piano-keyboard.js?v=142',
  './voloco-studio.js?v=142',
  './yin-pitch.js?v=142',
];

const shell = new URL(CORE_ASSETS[0],self.location.href);
const scope = new URL('./',self.location.href);
const assets = new Set(CORE_ASSETS.map(path=>new URL(path,scope).href));
self.addEventListener('install', event => {
  event.waitUntil((async()=>{
    const cache = await caches.open(CACHE_NAME);
    // Never activate a partially downloaded build.
    await cache.addAll([...assets].map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(k=>k.startsWith('vocofix-app-v') && k!==CACHE_NAME).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req=event.request;
  if(req.method!=='GET') return;
  const url=new URL(req.url);
  if(url.origin!==scope.origin) return;
  if(req.mode==='navigate' && [scope.pathname,shell.pathname].includes(url.pathname)) {
    // Old home-screen shortcuts may still contain a previous release number.
    if(!(Number(url.searchParams.get('v'))>=142)) url.searchParams.set('v','142');
    event.respondWith((async()=>{
      try {
        const res=await fetch(url,{cache:'no-store'});
        if(res.ok) return res;
      } catch {}
      return (await caches.match(shell.href,{cacheName:CACHE_NAME})) || Response.error();
    })());
  } else if(req.mode==='navigate' && url.pathname===new URL('./check30.html',scope).pathname) {
    // An existing classroom QR has no version query. Keep it usable offline too.
    event.respondWith((async()=>{
      try {
        const res=await fetch(req,{cache:'no-store'});
        if(res.ok)return res;
      }catch{}
      return (await caches.match(new URL('./check30.html?v=142',scope).href,{cacheName:CACHE_NAME})) || Response.error();
    })());
  } else if(assets.has(req.url)) {
    event.respondWith(caches.match(req,{cacheName:CACHE_NAME}).then(hit=>hit || fetch(req)));
  }
});
