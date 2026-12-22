const CACHE_NAME = 'vocofix-app-v158';
const CORE_ASSETS = [
  './index.html?v=158',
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
  './app.js?v=158',
  './practice-audio.js?v=145',
  './mic.js?v=145',
  './take-pair.js?v=145',
  './i18n.js?v=156',
  './practice.css?v=157',
  './privacy.html',
  './vocal-acoustics.js?v=145',
  './coach-engine.js?v=146',
  './suno-features.js?v=157',
  './piano-keyboard.js?v=158',
  './voloco-studio.js?v=157',
  './yin-pitch.js?v=145',
];

const shell = new URL(CORE_ASSETS[0],self.location.href);
const scope = new URL('./',self.location.href);
const assets = new Set(CORE_ASSETS.map(path=>new URL(path,scope).href));
// 启动提速：网络与本机缓存同时抢跑，网络超过该时长就先显示缓存，避免慢网下长时间白屏
const NAV_TIMEOUT_MS = 1200;
function raceNavigation(event, request, cachedUrl) {
  const network = fetch(request,{cache:'no-store'}).then(res=>res.ok?res:null).catch(()=>null);
  event.waitUntil(network);
  return (async()=>{
    const timer = new Promise(resolve=>setTimeout(()=>resolve('timeout'),NAV_TIMEOUT_MS));
    const first = await Promise.race([network,timer]);
    if(first && first!=='timeout') return first;
    const hit = await caches.match(cachedUrl,{cacheName:CACHE_NAME});
    if(hit) return hit;
    return (await network) || Response.error();
  })();
}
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
    if(!(Number(url.searchParams.get('v'))>=158)) url.searchParams.set('v','158');
    event.respondWith(raceNavigation(event,url,shell.href));
  } else if(req.mode==='navigate' && url.pathname===new URL('./check30.html',scope).pathname) {
    // An existing classroom QR has no version query. Keep it usable offline too.
    event.respondWith(raceNavigation(event,req,new URL('./check30.html?v=152',scope).href));
  } else if(assets.has(req.url)) {
    event.respondWith(caches.match(req,{cacheName:CACHE_NAME}).then(hit=>hit || fetch(req)));
  }
});
