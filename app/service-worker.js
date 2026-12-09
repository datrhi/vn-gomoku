/* Constants replaced by build-modern.mjs. No runtime network shell writes. */
const BUILD = '__BUILD__';
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = `vn-gomoku-build-${BUILD}`;
const META = 'vn-gomoku-client-leases';
const SHELL = `/builds/${BUILD}/`;
const READY = `/__pwa_ready__/${BUILD}`;
const leaseURL = id => `/__pwa_client__/${id}`;
const DOWNLOAD_POLICY = '/__pwa_download_policy__';
const DOWNLOAD_PERMIT = `/__pwa_download_permit__/${BUILD}`;
const download = { completed: 0, total: FILES.length, state: 'idle' };
async function reportDownload(state = 'downloading') {
  download.state = state;
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    try { client.postMessage?.({ type: 'UPDATE_DOWNLOAD_PROGRESS', build: BUILD, version: VERSION, ...download }); }
    catch { /* A closing window must not fail an otherwise valid installation. */ }
  }
}
async function automaticDownloadAllowed() {
  const policy = await (await caches.open(META)).match(DOWNLOAD_POLICY);
  return !policy || (await policy.json()).automaticDownload !== false;
}
async function complete() {
  const cache = await caches.open(CACHE);
  if (!await cache.match(READY)) return false;
  const keys = new Set((await cache.keys()).map(key => new URL(key.url).pathname));
  return FILES.every(([url]) => keys.has(url));
}
self.addEventListener('install', event => event.waitUntil((async () => {
  const meta = await caches.open(META);
  const permit = await meta.match(DOWNLOAD_PERMIT);
  const manual = permit && Number(await permit.text()) > Date.now();
  await meta.delete(DOWNLOAD_PERMIT); // A permit authorizes one attempt for this exact build.
  const firstInstall = !self.registration.active;
  const allowed = async () => firstInstall || manual || await automaticDownloadAllowed();
  // Reject browser-initiated updates before fetching any application resources.
  // The initial offline installation remains essential even with updates disabled.
  if (!await allowed()) throw new Error('Update download requires user action');
  const cache = await caches.open(CACHE);
  try {
    await reportDownload();
    await cache.put('/__pwa_staging__', new Response(String(Date.now())));
    // Sequential downloads bound concurrency and peak memory. Integrity verification
    // runs on the worker thread before the complete generation is published.
    for (const [url, digest] of FILES) {
      if (!await allowed()) throw new Error('Automatic update download disabled');
      const response = await fetch(url, { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw new Error(`Precache failed: ${url}`);
      const bytes = await response.clone().arrayBuffer();
      const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (actual !== digest) throw new Error(`Build integrity failed: ${url}`);
      await cache.put(url, response);
      download.completed++;
      await reportDownload();
    }
    if (!await allowed()) throw new Error('Automatic update download disabled');
    await cache.put(READY, new Response(JSON.stringify({ build: BUILD, version: VERSION, installed: Date.now() })));
    await reportDownload('ready');
  } catch (error) {
    await caches.delete(CACHE);
    await reportDownload('failed');
    throw error;
  }
  // Updates stay waiting; first installation activates through the browser lifecycle.
})()));
async function cleanup() {
  const meta = await caches.open(META);
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const live = new Set(clients.map(client => client.id));
  const pinned = new Set([CACHE]);
  for (const client of clients) {
    const lease = await meta.match(leaseURL(client.id));
    // A legacy/frozen/unidentified client may still require any previous generation.
    if (!lease) return;
    pinned.add(`vn-gomoku-build-${(await lease.json()).build}`);
  }
  for (const key of await meta.keys()) {
    const path = new URL(key.url).pathname;
    if (path.startsWith('/__pwa_client__/') && !live.has(path.split('/').at(-1))) await meta.delete(key);
    if (path.startsWith('/__pwa_download_permit__/')) {
      const permit = await meta.match(key);
      if (permit && Number(await permit.text()) <= Date.now()) await meta.delete(key);
    }
  }
  const unused = [];
  for (const name of await caches.keys()) {
    if (!name.startsWith('vn-gomoku-') || name === META || pinned.has(name)) continue;
    const ready = await (await caches.open(name)).match(`/__pwa_ready__/${name.slice('vn-gomoku-build-'.length)}`);
    // Incomplete caches may belong to a concurrently installing worker. Installation
    // failure removes them; never delete them from another lifecycle event.
    if (name.startsWith('vn-gomoku-build-') && !ready) {
      const staging = await (await caches.open(name)).match('/__pwa_staging__');
      if (staging && Date.now() - Number(await staging.text()) > 24 * 60 * 60_000) await caches.delete(name);
      continue;
    }
    unused.push({ name, time: ready ? (await ready.json()).installed : 0 });
  }
  unused.sort((a, b) => b.time - a.time);
  for (const { name } of unused.slice(2)) await caches.delete(name);
}
self.addEventListener('activate', event => event.waitUntil(cleanup()));
// No clients.claim(): first install does not take over a page mid-startup.
self.addEventListener('message', event => {
  const reply = data => event.ports[0]?.postMessage(data);
  event.waitUntil((async () => {
    if (event.data?.type === 'HELLO' && event.source?.id && /^[a-f0-9]{12}$/.test(event.data.build)) {
      await (await caches.open(META)).put(leaseURL(event.source.id), new Response(JSON.stringify({ build: event.data.build })));
      reply({ build: BUILD, version: VERSION, ready: await complete(), download });
    } else if (event.data?.type === 'INFO') {
      reply({ build: BUILD, version: VERSION, ready: await complete(), download });
    } else if (event.data?.type === 'ACTIVATE') {
      if (!await complete()) { reply({ ok: false, reason: 'incomplete' }); return; }
      const meta = await caches.open(META);
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Legacy pages unconditionally reload on controllerchange. Wait until those
      // clients close instead of interrupting their games during migration.
      for (const client of clients) {
        if (!await meta.match(leaseURL(client.id))) { reply({ ok: false, reason: 'legacy-client' }); return; }
      }
      reply({ ok: true });
      await self.skipWaiting();
    } else if (event.data?.type === 'CLEANUP') {
      await cleanup(); reply({ ok: true });
    }
  })());
});
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Profile downloads must reach the server, never the offline HTML shell.
  if (url.pathname === '/vn-gomoku.mobileconfig') return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(SHELL)) || new Response('Application cache unavailable. Reopen online.', { status: 503 });
    })());
  } else if (url.pathname === '/manifest.webmanifest') {
    // Keep the installed manifest URL stable so OS metadata can evolve. Its
    // versioned cached contents reference immutable icons and need no network.
    event.respondWith((async () => (await (await caches.open(CACHE)).match(`/builds/${BUILD}/manifest.webmanifest`))
      || new Response('Manifest unavailable', { status: 503 }))());
  } else if (url.pathname.startsWith('/builds/')) {
    event.respondWith((async () => {
      const build = url.pathname.split('/')[2];
      const hit = await (await caches.open(`vn-gomoku-build-${build}`)).match(request);
      if (hit) return hit;
      // Never redirect a missing old module to deployment HTML or newer code.
      return new Response('Build resource unavailable', { status: 503 });
    })());
  }
});
