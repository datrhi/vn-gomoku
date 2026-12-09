export const UPDATE_PREFERENCES_KEY = 'vn-gomoku-update-preferences';
export const DOWNLOAD_META = 'vn-gomoku-client-leases';
export const DOWNLOAD_POLICY = '/__pwa_download_policy__';
export const downloadPermit = build => `/__pwa_download_permit__/${build}`;

export function normalizePreferences(value, automatic = true) {
  const download = value?.download !== false;
  return { download, automatic: download && (typeof value?.automatic === 'boolean' ? value.automatic : automatic) };
}
export function readUpdatePreferences(automatic = true) {
  try {
    const raw = localStorage.getItem(UPDATE_PREFERENCES_KEY);
    if (raw !== null) return normalizePreferences(JSON.parse(raw), automatic);
    const legacy = localStorage.getItem('vn-gomoku-automatic-updates');
    return normalizePreferences(null, legacy === 'false' ? false : legacy === 'true' ? true : automatic);
  } catch { return normalizePreferences(null, automatic); }
}
function withPreferenceLock(action) {
  return navigator.locks?.request ? navigator.locks.request(UPDATE_PREFERENCES_KEY, action) : action();
}
function policyResponse(preferences) {
  return new Response(JSON.stringify({ automaticDownload: preferences.download }));
}
export function syncDownloadPolicy() {
  return withPreferenceLock(async () => {
    // Read inside the lock so a stale opening tab cannot undo another tab's choice.
    await (await caches.open(DOWNLOAD_META)).put(DOWNLOAD_POLICY, policyResponse(readUpdatePreferences()));
  });
}
export function saveUpdatePreferences(preferences) {
  return withPreferenceLock(async () => {
    const normalized = normalizePreferences(preferences);
    const cache = await caches.open(DOWNLOAD_META);
    const previous = await cache.match(DOWNLOAD_POLICY);
    // Publish the worker gate first. localStorage writes are atomic; restore the
    // previous gate if persistence fails so the UI never promises an unsaved choice.
    await cache.put(DOWNLOAD_POLICY, policyResponse(normalized));
    try { localStorage.setItem(UPDATE_PREFERENCES_KEY, JSON.stringify(normalized)); }
    catch (error) {
      if (previous) await cache.put(DOWNLOAD_POLICY, previous);
      else await cache.delete(DOWNLOAD_POLICY);
      throw error;
    }
    return normalized;
  });
}
export async function allowManualDownload(build) {
  if (!/^[a-f0-9]{12}$/.test(build)) throw new Error('Invalid update build');
  await (await caches.open(DOWNLOAD_META)).put(downloadPermit(build), new Response(String(Date.now() + 10 * 60_000)));
}
