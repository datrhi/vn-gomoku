import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const origin = 'https://spider.test';
const url = key => new URL(typeof key === 'string' ? key : key.url, origin).href;
class Cache {
  entries = new Map();
  async match(key) { return this.entries.get(url(key))?.clone(); }
  async put(key, value) { this.entries.set(url(key), value.clone()); }
  async delete(key) { return this.entries.delete(url(key)); }
  async keys() { return [...this.entries.keys()].map(url => ({ url })); }
}
function storage() {
  const entries = new Map();
  return { async open(key) { if (!entries.has(key)) entries.set(key, new Cache()); return entries.get(key); },
    async keys() { return [...entries.keys()]; }, async delete(key) { return entries.delete(key); } };
}
let source, build, files;
before(async () => {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root });
  source = await readFile(join(root, 'dist/sw.js'), 'utf8');
  build = JSON.parse(await readFile(join(root, 'dist/version.json'))).build;
  files = JSON.parse(source.match(/const FILES = (.*);/)[1]);
});
function worker({ caches = storage(), clients = [], fault = '', corrupt = false, active = null, onFetch } = {}) {
  const handlers = new Map(); let network = 0, activations = 0;
  const self = { location: { origin }, registration: { active }, clients: { matchAll: async () => clients },
    addEventListener: (name, handler) => handlers.set(name, handler), skipWaiting: async () => { activations++; } };
  runInNewContext(source, { self, caches, crypto: webcrypto, URL, Response, Uint8Array, Date,
    fetch: async input => { network++; await onFetch?.(network); const path = typeof input === 'string' ? input : new URL(input.url).pathname;
      if (fault && path.includes(fault)) { if (corrupt) return new Response('wrong build bytes'); throw Error('offline'); }
      try { return new Response(await readFile(join(root, 'dist', path, path.endsWith('/') ? 'index.html' : ''))); } catch { return new Response('missing', { status: 404 }); }
    } });
  return { caches, get network() { return network; }, get activations() { return activations; },
    async event(name, extras = {}) {
      let promise, response;
      handlers.get(name)({ waitUntil: p => { promise = p; }, respondWith: p => { response = p; }, ...extras });
      await promise; return response && await response;
    },
    async message(data, id = 'tab') {
      let reply;
      await this.event('message', { data, source: { id }, ports: [{ postMessage: value => { reply = value; } }] });
      return reply;
    } };
}
test('production worker precaches and validates all resources before waiting; cached shell performs zero fetches', async () => {
  const w = worker(); await w.event('install');
  assert.equal(w.activations, 0);
  const before = w.network;
  const response = await w.event('fetch', { request: { method: 'GET', mode: 'navigate', url: `${origin}/?deal=93` } });
  assert.match(await response.text(), new RegExp(build));
  assert.equal(w.network, before);
  const cache = await w.caches.open(`vn-gomoku-build-${build}`);
  for (const [path] of files) assert(await cache.match(path));
});
test('interrupted download and incorrect deployment bytes remove only the partial generation', async () => {
  for (const corrupt of [false, true]) {
    const caches = storage(); await (await caches.open('vn-gomoku-old')).put('/', new Response('working old shell'));
    const w = worker({ caches, fault: 'gomoku_engine_bg.wasm', corrupt });
    await assert.rejects(w.event('install'));
    assert.equal((await caches.keys()).includes(`vn-gomoku-build-${build}`), false);
    assert.equal(await (await (await caches.open('vn-gomoku-old')).match('/')).text(), 'working old shell');
    assert.equal(w.activations, 0);
  }
});
test('activation refuses incomplete cache and unknown legacy clients; HELLO enables controlled activation', async () => {
  const w = worker({ clients: [{ id: 'tab' }, { id: 'legacy' }] });
  assert.equal((await w.message({ type: 'ACTIVATE' })).reason, 'incomplete');
  await w.event('install');
  await w.message({ type: 'HELLO', build });
  assert.equal((await w.message({ type: 'ACTIVATE' })).reason, 'legacy-client');
  await w.message({ type: 'HELLO', build }, 'legacy');
  assert.equal((await w.message({ type: 'ACTIVATE' })).ok, true);
  assert.equal(w.activations, 1);
  await (await w.caches.open(`vn-gomoku-build-${build}`)).delete(files[0][0]);
  assert.equal((await w.message({ type: 'ACTIVATE' })).reason, 'incomplete');
});
test('cleanup retains pinned clients and bounds unused generations; missing old resources fail closed', async () => {
  const w = worker({ clients: [{ id: 'tab' }] }); await w.event('install');
  const old = '111111111111'; await w.message({ type: 'HELLO', build: old });
  const cache = await w.caches.open(`vn-gomoku-build-${old}`);
  await cache.put(`/builds/${old}/cores/gomoku_engine_bg.wasm`, new Response('old wasm'));
  for (let i = 0; i < 5; i++) {
    await (await w.caches.open(`vn-gomoku-build-00000000000${i}`)).put(`/__pwa_ready__/00000000000${i}`, new Response(JSON.stringify({ installed: i })));
  }
  await w.event('activate');
  const names = await w.caches.keys();
  assert(names.includes(`vn-gomoku-build-${old}`));
  assert(names.filter(name => name.startsWith('vn-gomoku-build-')).length <= 4);
  const before = w.network;
  const response = await w.event('fetch', { request: { method: 'GET', mode: 'cors', url: `${origin}/builds/${old}/cores/gomoku_engine_bg.wasm` } });
  assert.equal(await response.text(), 'old wasm');
  const missing = await w.event('fetch', { request: { method: 'GET', mode: 'cors', url: `${origin}/builds/${old}/missing.js` } });
  assert.equal(missing.status, 503); assert.equal(w.network, before);
});


test('automatic-download gate blocks browser-triggered installs with zero resource requests; manual permission is exact and one-shot', async () => {
  const caches = storage(), meta = await caches.open('vn-gomoku-client-leases');
  await meta.put('/__pwa_download_policy__', new Response(JSON.stringify({ automaticDownload: false })));
  const w = worker({ caches, active: {} });
  await assert.rejects(w.event('install'), /requires user action/);
  assert.equal(w.network, 0);
  assert.equal((await caches.keys()).some(key => key.startsWith('vn-gomoku-build-')), false);
  await meta.put('/__pwa_download_permit__/111111111111', new Response(String(Date.now() + 60000)));
  await assert.rejects(w.event('install'), /requires user action/);
  assert.equal(w.network, 0);
  await meta.put(`/__pwa_download_permit__/${build}`, new Response(String(Date.now() - 1)));
  await assert.rejects(w.event('install'), /requires user action/);
  await meta.put(`/__pwa_download_permit__/${build}`, new Response(String(Date.now() + 60000)));
  await w.event('install');
  assert.equal(w.network, files.length);
  assert.equal(await meta.match(`/__pwa_download_permit__/${build}`), undefined);
  const retry = worker({ caches, active: {} });
  await assert.rejects(retry.event('install'), /requires user action/);
  assert.equal(retry.network, 0);
  assert.equal((await w.message({ type: 'INFO' })).ready, true);
});

test('initial offline installation is permitted with automatic update downloads disabled', async () => {
  const caches = storage();
  await (await caches.open('vn-gomoku-client-leases')).put('/__pwa_download_policy__', new Response(JSON.stringify({ automaticDownload: false })));
  const w = worker({ caches }); await w.event('install');
  assert.equal(w.network, files.length);
});

test('turning off automatic downloads interrupts subsequent resource requests and removes the incomplete generation', async () => {
  const caches = storage(), meta = await caches.open('vn-gomoku-client-leases');
  const w = worker({ caches, active: {}, onFetch: async count => {
    if (count === 2) await meta.put('/__pwa_download_policy__', new Response(JSON.stringify({ automaticDownload: false })));
  } });
  await assert.rejects(w.event('install'), /download disabled/);
  assert.equal(w.network, 2);
  assert.equal((await caches.keys()).includes(`vn-gomoku-build-${build}`), false);
});

test('verified download progress is monotonic, ends ready only after complete cache, and preserves policy through cleanup', async () => {
  const messages = [], caches = storage(), meta = await caches.open('vn-gomoku-client-leases');
  await meta.put('/__pwa_download_policy__', new Response(JSON.stringify({ automaticDownload: true })));
  const w = worker({ caches, clients: [{ id: 'tab', postMessage: data => messages.push(data) }] });
  await w.event('install');
  assert.equal(messages[0].completed, 0);
  assert.equal(messages.at(-1).state, 'ready');
  assert.equal(messages.at(-1).completed, files.length);
  assert(messages.every((item, i) => item.total === files.length && item.completed >= (messages[i-1]?.completed || 0)));
  const info = await w.message({ type: 'INFO' });
  assert.equal(info.download.completed, files.length);
  assert.equal(info.ready, true);
  await w.message({ type: 'HELLO', build }); await w.event('activate');
  assert.equal((await (await meta.match('/__pwa_download_policy__')).json()).automaticDownload, true);
  const failedMessages = [];
  const failure = worker({ clients: [{ id: 'tab', postMessage: data => failedMessages.push(data) }], fault: 'gomoku_engine_bg.wasm' });
  await assert.rejects(failure.event('install'));
  assert.equal(failedMessages.at(-1).state, 'failed');
  assert.equal(failedMessages.some(item => item.state === 'ready'), false);
});

test('Web Clip download bypasses offline navigation shell and is excluded from precache', async () => {
  const w = worker();
  const response = await w.event('fetch', {
    request: { method: 'GET', mode: 'navigate', url: origin + '/vn-gomoku.mobileconfig' }
  });
  assert.equal(response, undefined); // Browser handles the actual profile response.
  assert(!files.some(([path]) => path.endsWith('.mobileconfig')));
});
