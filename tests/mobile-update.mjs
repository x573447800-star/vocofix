import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root='https://example.org/vocofix/';
const listeners={}, cache=new Map(), deleted=[];
let online=true, netDelayMs=0;
const ctx={
  self:{location:{href:root+'sw.js'},addEventListener:(k,v)=>listeners[k]=v,clients:{claim(){}},skipWaiting(){}},
  URL,Request,Response,setTimeout,
  caches:{
    open:async()=>({async addAll(requests){for(const r of requests){
      const path=new URL(r.url).pathname.slice('/vocofix/'.length);
      cache.set(r.url,fs.readFileSync('public/'+path,'utf8'));
    }}}),
    keys:async()=>['vocofix-app-v36','vocofix-app-v159','other-app'],
    delete:k=>deleted.push(k),match:async k=>cache.get(k)
  },
  fetch:async(url,options)=>{
    if(netDelayMs) await new Promise(r=>setTimeout(r,netDelayMs));
    if(!online)throw Error();
    return {ok:true,url:url.href||url.url,mode:options.cache};
  }
};
vm.runInNewContext(fs.readFileSync('public/sw.js','utf8'),ctx);
for(const key of ['install','activate'])await new Promise(resolve=>listeners[key]({waitUntil:resolve}));
assert.deepEqual(deleted,['vocofix-app-v36']);
const open=path=>new Promise(resolve=>listeners.fetch({request:{method:'GET',mode:'navigate',url:root+path},respondWith:resolve,waitUntil(){}}));
for(const path of ['','?v=108','?v=123','index.html?v=119']){
 const res=await open(path);
 assert.ok(res.url.endsWith('?v=159'));assert.equal(res.mode,'no-store');
}
assert.ok((await open('?v=159')).url.endsWith('?v=159'));
online=false;
assert.match(await open('?v=108'),/data-build="159"/);
// 慢网：网络 5 秒才回应时，约 1.2 秒内就应先显示本机缓存，而不是一直白屏
online=true;netDelayMs=5000;
const t0=Date.now();
const slow=await open('');
const waited=Date.now()-t0;
assert.match(slow,/data-build="159"/,'slow network must fall back to cached shell');
assert.ok(waited>=1100&&waited<2000,`cached shell must show within ~1.2s, took ${waited}ms`);
console.log(`Old launch URLs, newer releases, offline shell, slow-network cache fallback (${waited}ms) and scoped cache cleanup passed`);
process.exit(0);
