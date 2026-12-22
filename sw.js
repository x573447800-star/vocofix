const CACHE_NAME = 'vocofix-app-v156';
const CORE_ASSETS = [
  './index.html?v=156',
  './voice-stage.jpg',
  './stage-grand.jpg',
  './grand-148.bin',
  './piano-credits.txt',
  './check30.html?v=152',
  './check30.js?v=152',
  './layout.css?v=128',
  './studio.css?v=148',
  './manifest.json?v=152',
  './voco-icon.svg?v=150',
  './apple-touch-icon-150.png',
  './apple-touch-icon.png',
  './icon-192.png?v=150',
  './icon-512.png?v=150',
  './app.js?v=156',
  './practice-audio.js?v=145',
  './mic.js?v=145',
  './take-pair.js?v=145',
  './i18n.js?v=156',
  './i18n.js?v=153',
  './practice.css?v=151',
  './privacy.html',
  './vocal-acoustics.js?v=145',
  './coach-engine.js?v=146',
  './suno-features.js?v=153',
  './piano-keyboard.js?v=156',
  './voloco-studio.js?v=153',
  './yin-pitch.js?v=145',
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
    if(!(Number(url.searchParams.get('v'))>=156)) url.searchParams.set('v','156');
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
      return (await caches.match(new URL('./check30.html?v=152',scope).href,{cacheName:CACHE_NAME})) || Response.error();
    })());
  } else if(assets.has(req.url)) {
    event.respondWith(caches.match(req,{cacheName:CACHE_NAME}).then(hit=>hit || fetch(req)));
  }
});
