import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root='https://example.org/vocofix/';
const listeners={}, cache=new Map(), deleted=[];
let online=true;
const ctx={
  self:{location:{href:root+'sw.js'},addEventListener:(k,v)=>listeners[k]=v,clients:{claim(){}},skipWaiting(){}},
  URL,Request,Response,
  caches:{
    open:async()=>({async addAll(requests){for(const r of requests){
      const path=new URL(r.url).pathname.slice('/vocofix/'.length);
      cache.set(r.url,fs.readFileSync('public/'+path,'utf8'));
    }}}),
    keys:async()=>['vocofix-app-v36','vocofix-app-v155','other-app'],
    delete:k=>deleted.push(k),match:async k=>cache.get(k)
  },
  fetch:async(url,options)=>{if(!online)throw Error();return {ok:true,url:url.href,mode:options.cache}}
};
vm.runInNewContext(fs.readFileSync('public/sw.js','utf8'),ctx);
for(const key of ['install','activate'])await new Promise(resolve=>listeners[key]({waitUntil:resolve}));
assert.deepEqual(deleted,['vocofix-app-v36']);
const open=path=>new Promise(resolve=>listeners.fetch({request:{method:'GET',mode:'navigate',url:root+path},respondWith:resolve}));
for(const path of ['','?v=108','?v=123','index.html?v=119']){
 const res=await open(path);
 assert.ok(res.url.endsWith('?v=155'));assert.equal(res.mode,'no-store');
}
assert.ok((await open('?v=155')).url.endsWith('?v=155'));
online=false;
assert.match(await open('?v=108'),/data-build="155"/);
console.log('Old launch URLs, newer releases, offline shell and scoped cache cleanup passed');
