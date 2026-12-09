import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPWA } from '../app/pwa.js';
import { UPDATE_PREFERENCES_KEY } from '../app/update-preferences.js';
import { memoryCaches } from './helpers/cache-storage.mjs';
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
test('lifecycle scheduler deduplicates, throttles, pauses hidden timers and recovers from offline/errors', async t => {
  const elements = new Map();
  const element = id => { if (!elements.has(id)) elements.set(id, Object.assign(new EventTarget(), { hidden: false, textContent: '' })); return elements.get(id); };
  const document = Object.assign(new EventTarget(), { hidden: false, documentElement: { lang: 'en' }, getElementById: element,
    querySelector: selector => ({ content: selector.includes('gomoku-build') ? '123456789abc' : '0.1.0' }) });
  const window = new EventTarget(), serviceWorker = new EventTarget();
  let calls = 0, registrations = 0, release, fail = false, held = false;
  const registration = Object.assign(new EventTarget(), {
    update: async () => { calls++; if (fail) throw Error('network'); if (held) await new Promise(resolve => { release = resolve; }); },
    waiting: null, installing: null,
  });
  serviceWorker.register = async (url, options) => { assert.equal(url, '/sw.js'); assert.equal(options.updateViaCache, 'none'); if (++registrations === 1) throw Error('initial network failure'); return registration; };
  const storage = { getItem: () => null };
  for (const [key, value] of Object.entries({ document, window, navigator: { serviceWorker, onLine: true }, isSecureContext: true, caches: memoryCaches(), localStorage: storage, sessionStorage: storage })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const pwa = createPWA({ policy: { startupDelay: 100, throttle: 30000, interval: 300000 } });
  t.mock.timers.tick(99); await flush(); assert.equal(calls, 0);
  t.mock.timers.tick(1); await flush(); assert.equal(calls, 0); assert.equal(pwa.status, 'error');
  window.dispatchEvent(new Event('online')); await flush(); assert.equal(registrations, 2); assert.equal(calls, 1);
  for (const event of ['focus','online','pageshow']) window.dispatchEvent(new Event(event));
  document.dispatchEvent(new Event('visibilitychange')); await flush(); assert.equal(calls, 1);
  t.mock.timers.tick(300000); await flush(); assert.equal(calls, 2);
  document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(900000); await flush(); assert.equal(calls, 2);
  document.hidden = false; document.dispatchEvent(new Event('visibilitychange')); await flush(); assert.equal(calls, 3);
  held = true;
  const first = pwa.check({ manual: true }); await flush(); assert.equal(calls, 4);
  const second = pwa.check({ manual: true }); await flush(); assert.equal(calls, 4);
  release(); await Promise.all([first, second]); held = false;
  navigator.onLine = false; await pwa.check({ manual: true }); assert.equal(calls, 4); assert.equal(pwa.status, 'offline');
  navigator.onLine = true; t.mock.timers.tick(30001); window.dispatchEvent(new Event('online')); await flush(); assert.equal(calls, 5);
  fail = true; await pwa.check({ manual: true }); assert.equal(pwa.status, 'error');
  fail = false; await pwa.check({ manual: true }); assert.equal(pwa.status, 'latest');
  window.dispatchEvent(new Event('pagehide')); t.mock.timers.tick(300000); await flush(); assert.equal(calls, 7);
  window.dispatchEvent(new Event('pageshow')); await flush(); assert.equal(calls, 8);
});
