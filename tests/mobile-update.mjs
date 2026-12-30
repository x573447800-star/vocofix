import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = 'https://example.org/vocofix/';
const listeners = {}, cache = new Map(), deleted = [], installedUrls = [];
let online = true, netDelayMs = 0;

// 预置一个旧版已缓存的同版本号资产，验证 v200 install 零流量直接复用
cache.set(root + 'layout.css?v=128', fs.readFileSync('public/layout.css', 'utf8'));

const ctx = {
  self: { location: { href: root + 'sw.js' }, addEventListener: (k, v) => listeners[k] = v, clients: { claim() {} }, skipWaiting() {} },
  URL, Request, Response, setTimeout,
  caches: {
    open: async () => ({
      async put(url, val) { cache.set(typeof url === 'string' ? url : url.url, val); },
      async addAll(requests) {
        for (const r of requests) {
          installedUrls.push(r.url);
          const path = new URL(r.url).pathname.slice('/vocofix/'.length);
          cache.set(r.url, fs.readFileSync('public/' + path, 'utf8'));
        }
      },
    }),
    keys: async () => ['vocofix-app-v36', 'vocofix-app-v181', 'vocofix-app-v182', 'vocofix-app-v183', 'vocofix-app-v184', 'vocofix-app-v185', 'vocofix-app-v186', 'vocofix-app-v187', 'vocofix-app-v188', 'vocofix-app-v189', 'vocofix-app-v190', 'vocofix-app-v191', 'vocofix-app-v192', 'vocofix-app-v193', 'vocofix-app-v194', 'vocofix-app-v195', 'vocofix-app-v196', 'vocofix-app-v197', 'vocofix-app-v198', 'vocofix-app-v199', 'vocofix-app-v200', 'vocofix-media-v1', 'other-app'],
    delete: k => deleted.push(k),
    match: async k => cache.get(typeof k === 'string' ? k : k.url),
  },
  fetch: async (url, options) => {
    if (netDelayMs) await new Promise(r => setTimeout(r, netDelayMs));
    if (!online) throw Error();
    return { ok: true, url: url.href || url.url, mode: options?.cache };
  },
};

vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), ctx);
for (const key of ['install', 'activate']) await new Promise(resolve => listeners[key]({ waitUntil: resolve }));

// 1. 只删除旧版本 app 缓存，保留跨版本持久媒体缓存 vocofix-media-v1 与其他站点缓存
assert.deepEqual(deleted, ['vocofix-app-v36', 'vocofix-app-v181', 'vocofix-app-v182', 'vocofix-app-v183', 'vocofix-app-v184', 'vocofix-app-v185', 'vocofix-app-v186', 'vocofix-app-v187', 'vocofix-app-v188', 'vocofix-app-v189', 'vocofix-app-v190', 'vocofix-app-v191', 'vocofix-app-v192', 'vocofix-app-v193', 'vocofix-app-v194', 'vocofix-app-v195', 'vocofix-app-v196', 'vocofix-app-v197', 'vocofix-app-v198', 'vocofix-app-v199']);
// 2. 验证 install 阶段绝不阻塞下载大媒体文件，且零流量复用已有同版本号资源
assert.ok(!installedUrls.some(u => /grand-148\.bin|voice-stage(?:-portrait-182|-[a-z-]+-183b)?\.jpg|stage-grand\.jpg/.test(u)), 'install must not block on large media');
assert.ok(!installedUrls.includes(root + 'layout.css?v=128'), 'existing same-version asset must be reused without refetch');
assert.ok(installedUrls.includes(root+'background-picker.js?v=195'), 'background picker module must install with app shell');

const open = path => new Promise(resolve => listeners.fetch({
  request: { method: 'GET', mode: 'navigate', url: root + path },
  respondWith: resolve,
  waitUntil() {},
}));

for (const path of ['', '?v=108', '?v=123', 'index.html?v=119']) {
  const res = await open(path);
  assert.ok(res.url.endsWith('?v=200'));
  assert.equal(res.mode, 'no-store');
}
assert.ok((await open('?v=200')).url.endsWith('?v=200'));

// 3. 离线回退到本机缓存
online = false;
assert.match(await open('?v=108'), /data-build="200"/);

// 4. 慢网 5 秒下常规打开：约 1.2 秒内先出本机缓存，不长时间白屏
online = true;
netDelayMs = 5000;
const t0 = Date.now();
const slow = await open('');
const waited = Date.now() - t0;
assert.match(slow, /data-build="200"/, 'slow network must fall back to cached shell');
assert.ok(waited >= 1100 && waited < 2000, `cached shell must show within ~1.2s, took ${waited}ms`);

// 5. 显式更新到更高版本（如 ?v=201）：不受 1.2s 截断，直接等待新版返回
netDelayMs = 1500;
const newer = await open('?v=201');
assert.ok(newer.url.endsWith('?v=201'), 'explicit newer version must wait for network instead of stale cache');

console.log(`Incremental SW install, media cache persistence, slow-network cache race (${waited}ms), and explicit upgrade passed`);
process.exit(0);
