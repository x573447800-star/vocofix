const CACHE_NAME = 'vocofix-app-v124';
const CORE_ASSETS = [
  './index.html?v=124',
  './layout.css?v=124',
  './studio.css?v=123',
  './manifest.json?v=124',
  './voco-icon.svg?v=123',
  './apple-touch-icon.png?v=123',
  './icon-192.png?v=123',
  './icon-512.png?v=123',
  './app.js?v=124',
  './take-pair.js?v=107',
  './i18n.js?v=121',
  './coach-engine.js?v=102',
  './suno-features.js?v=121',
  './piano-keyboard.js?v=121',
  './voloco-studio.js?v=121',
  './yin-pitch.js?v=13',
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
    if(!(Number(url.searchParams.get('v'))>=124)) url.searchParams.set('v','124');
    event.respondWith((async()=>{
      try {
        const res=await fetch(url,{cache:'no-store'});
        if(res.ok) return res;
      } catch {}
      return (await caches.match(shell.href,{cacheName:CACHE_NAME})) || Response.error();
    })());
  } else if(assets.has(req.url)) {
    event.respondWith(caches.match(req,{cacheName:CACHE_NAME}).then(hit=>hit || fetch(req)));
  }
});
