import { UPDATE_PREFERENCES_KEY, normalizePreferences, readUpdatePreferences, saveUpdatePreferences, syncDownloadPolicy, allowManualDownload } from './update-preferences.js';
export const DEFAULT_UPDATE_POLICY = Object.freeze({ interval: 5 * 60_000, throttle: 30_000, startupDelay: 1500, automatic: true });
export const AUTOMATIC_UPDATE_KEY = 'vn-gomoku-automatic-updates';
export const MESSAGES = {
  vi: {
    ready: 'Phiên bản mới đã sẵn sàng', detail: 'Ván cờ của bạn sẽ được giữ nguyên.', now: 'Cập nhật ngay',
    checking: 'Đang kiểm tra cập nhật…', latest: 'Bạn đang sử dụng phiên bản mới nhất.',
    offline: 'Không có kết nối Internet.', error: 'Không thể kiểm tra cập nhật. Vui lòng thử lại.',
    info: 'Thông tin ứng dụng', infoUpdate: 'Thông tin ứng dụng — Có bản cập nhật mới',
    check: 'Kiểm tra cập nhật', available: 'Phiên bản có sẵn',
    blocked: 'Hãy đóng các tab Cờ Caro Việt Nam cũ khác rồi thử lại.', saving: 'Chưa lưu được ván cờ. Vui lòng thử lại.',
    automatic: 'Tự động cập nhật', automaticHelp: 'Tự áp dụng khi mở lại ứng dụng, thắng ván hoặc bắt đầu ván mới. Khi tắt, vẫn tải sẵn nhưng không tự tải lại lúc đang mở. Bản đã tải có thể được dùng sau khi đóng toàn bộ ứng dụng.',
    preferenceError: 'Chưa lưu được lựa chọn cập nhật. Vui lòng thử lại.', downloading: 'Đang tải và kiểm tra bản cập nhật…',
    autoApplying: 'Đang tự động cập nhật', manualApplying: 'Đang cập nhật ứng dụng',
    preparing: 'Bước 1/3 · Đợi thao tác hoàn tất và lưu ván cờ…', activating: 'Bước 2/3 · Đang áp dụng phiên bản mới…',
    restarting: 'Bước 3/3 · Đang mở lại ứng dụng…', updated: 'Đã cập nhật ứng dụng', updatedDetail: 'Đang sử dụng phiên bản',
    applyError: 'Chưa cập nhật được ứng dụng', retry: 'Bạn có thể tiếp tục chơi và thử lại trong Thông tin ứng dụng.',
    automaticDownloads: 'Tự động tải bản cập nhật', downloadHelp: 'Khi tắt, chỉ kiểm tra phiên bản mới. Bạn cần tải về trước khi cập nhật. Bản đã tải trước đó vẫn có thể được dùng.',
    requiresDownload: 'Cần bật tự động tải bản cập nhật để sử dụng tự động cập nhật.',
    download: 'Tải bản cập nhật', availableDownload: 'Có phiên bản mới. Hãy tải về trước khi cập nhật.',
    downloadError: 'Chưa tải được bản cập nhật. Vui lòng thử lại.',
  },
  en: {
    ready: 'A new version is ready', detail: 'Your current game will be preserved.', now: 'Update now',
    checking: 'Checking for updates…', latest: 'You are using the latest version.', offline: 'No Internet connection.',
    error: 'Unable to check for updates. Please try again.',
    info: 'App information', infoUpdate: 'App information — Update available', check: 'Check for updates', available: 'Available version',
    blocked: 'Close other older Cờ Caro Việt Nam tabs and try again.', saving: 'Your game could not be saved. Please try again.',
    automatic: 'Automatic updates', automaticHelp: 'Apply on reopening, winning or starting a new game. When off, downloads continue without automatically reloading an open app. A downloaded version may still take effect after all app windows close.',
    preferenceError: 'Could not save your update preference. Please try again.', downloading: 'Downloading and verifying the update…',
    autoApplying: 'Updating automatically', manualApplying: 'Updating the application',
    preparing: 'Step 1/3 · Waiting for your move and saving the game…', activating: 'Step 2/3 · Applying the new version…',
    restarting: 'Step 3/3 · Reopening the application…', updated: 'Application updated', updatedDetail: 'Now using version',
    applyError: 'Application could not be updated', retry: 'You can keep playing and retry in App information.',
    automaticDownloads: 'Automatically download updates', downloadHelp: 'When off, only check for new versions. Download an update before applying it. Previously downloaded versions may still take effect.',
    requiresDownload: 'Enable automatic downloads to use automatic updates.',
    download: 'Download update', availableDownload: 'A new version is available. Download it before updating.',
    downloadError: 'Could not download the update. Please try again.',
  },
};
function message(worker, data, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Worker message timeout')); }, timeout);
    channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data); };
    worker.postMessage(data, [channel.port2]);
  });
}
export function createPWA({ prepare, lock, onError, canOpenUpdate = () => false, policy = {}, updated = false,
  language = document.documentElement.lang } = {}) {
  const config = { ...DEFAULT_UPDATE_POLICY, ...policy };
  const text = MESSAGES[language?.startsWith('en') ? 'en' : 'vi'];
  const build = document.querySelector('meta[name="gomoku-build"]')?.content;
  const currentVersion = document.querySelector('meta[name="gomoku-version"]')?.content;
  const $ = id => document.getElementById(id);
  let registration, pending, checking, starting, lastCheck = -Infinity, timer, applying = false, reloadStarted = false;
  let status = 'latest', opening = true;
  let feedbackTimer, preferences = readUpdatePreferences(config.automatic), preferenceChanging = false;
  let available, manualDownloading = false, installingWorker, downloadProgress;
  const toggle = $('automatic-updates');
  const downloadToggle = $('automatic-downloads');
  function feedback(title, detail, step = null) {
    clearTimeout(feedbackTimer);
    $('update-feedback-title').textContent = title;
    $('update-feedback-detail').textContent = detail;
    $('update-progress').hidden = step === null;
    if (step !== null) $('update-progress').value = step;
    const notice = $('update-feedback');
    notice.hidden = false;
    // Top-layer presentation also stays visible above the win/About dialogs.
    notice.showPopover?.();
    if (step === null) feedbackTimer = setTimeout(() => { notice.hidePopover?.(); notice.hidden = true; }, 6000);
  }
  const showStatus = value => {
    status = value; $('update-status').textContent = text[value] || value;
    $('update-download').hidden = value !== 'downloading';
    if (value === 'downloading') {
      if (downloadProgress) {
        const { completed, total } = downloadProgress;
        $('update-download').max = total;
        $('update-download').value = completed;
        const unit = language?.startsWith('en') ? 'resources' : 'tài nguyên';
        $('update-status').textContent = `${text.downloading} ${completed}/${total} ${unit} · ${Math.floor(completed / total * 100)}%`;
      } else $('update-download').removeAttribute?.('value');
    }
  };
  function receiveProgress(worker, progress) {
    if (worker !== installingWorker || !progress || !Number.isInteger(progress.completed) || !Number.isInteger(progress.total)
      || progress.total < 1 || progress.completed < 0 || progress.completed > progress.total) return;
    if (pending?.worker === worker) return;
    downloadProgress = { completed: progress.completed, total: progress.total };
    if (progress.state === 'failed') {
      manualDownloading = false; renderPending(false); showStatus('downloadError');
    } else showStatus('downloading');
  }
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'UPDATE_DOWNLOAD_PROGRESS') receiveProgress(event.source, event.data);
  });
  for (const [id, key] of [['update-detail','detail'],['check-updates','check'],['about-update','now'],
    ['automatic-updates-label','automatic'], ['automatic-downloads-label','automaticDownloads'],
    ['automatic-downloads-help','downloadHelp'], ['download-update','download']]) $(id).textContent = text[key];
  async function changePreferences(next) {
    if (preferenceChanging || applying) { renderPending(false); return; }
    const previous = preferences;
    preferences = normalizePreferences(next, config.automatic);
    preferenceChanging = true; renderPending(false);
    try { preferences = await saveUpdatePreferences(preferences); }
    catch { preferences = previous; showStatus('preferenceError'); }
    finally { preferenceChanging = false; renderPending(false); }
    // Enabling is a preference change, not permission to reload the current board.
  }
  toggle.onchange = () => changePreferences({ ...preferences, automatic: toggle.checked });
  downloadToggle.onchange = () => changePreferences({ download: downloadToggle.checked, automatic: downloadToggle.checked && preferences.automatic });
  window.addEventListener('storage', event => {
    if (event.key === UPDATE_PREFERENCES_KEY || event.key === AUTOMATIC_UPDATE_KEY || event.key === null) {
      if (event.key === UPDATE_PREFERENCES_KEY && event.newValue !== null) {
        try { preferences = normalizePreferences(JSON.parse(event.newValue), config.automatic); } catch { return; }
      } else if (event.key === AUTOMATIC_UPDATE_KEY) {
        preferences = normalizePreferences({ ...preferences, automatic: event.newValue !== 'false' }, config.automatic);
      } else preferences = readUpdatePreferences(config.automatic);
      renderPending(false);
      void syncDownloadPolicy().catch(() => showStatus('preferenceError'));
    }
  });
  function renderPending(updateStatus = true) {
    const candidate = pending || available;
    $('about-update').hidden = !pending;
    $('download-update').hidden = !available || Boolean(pending);
    $('download-update').disabled = manualDownloading || applying || preferenceChanging;
    $('app-info-badge').hidden = !candidate;
    $('app-info').ariaLabel = $('app-info').title = candidate ? text.infoUpdate : text.info;
    $('update-detail').hidden = !candidate;
    $('about-update').disabled = applying || preferenceChanging;
    toggle.checked = preferences.automatic;
    downloadToggle.checked = preferences.download;
    toggle.disabled = applying || preferenceChanging || !preferences.download;
    downloadToggle.disabled = applying || preferenceChanging;
    $('automatic-updates-help').textContent = preferences.download ? text.automaticHelp : text.requiresDownload;
    $('available-version').textContent = candidate ? `${text.available}: v${candidate.version} (${candidate.build})` : '';
    if (pending && updateStatus) showStatus('ready');
  }
  renderPending(false);
  // Also acknowledge browser-managed activation after all app windows were closed.
  let changedBuild = false;
  try {
    const previous = localStorage.getItem('vn-gomoku-last-seen-build');
    changedBuild = Boolean(previous && build && previous !== build);
    if (build) localStorage.setItem('vn-gomoku-last-seen-build', build);
  } catch {}
  if (updated || changedBuild) feedback(text.updated, `${text.updatedDetail} v${currentVersion}. ${text.detail}`);
  async function hello(worker) {
    if (worker) return message(worker, { type: 'HELLO', build });
  }
  async function inspectWaiting(autoOpen = false) {
    const worker = registration?.waiting;
    if (!worker) return;
    try {
      const info = await hello(worker);
      if (!info.ready || registration.waiting !== worker) return;
      manualDownloading = false;
      pending = { ...info, worker };
      renderPending();
      if (autoOpen && preferences.automatic && !preferenceChanging && canOpenUpdate()) void apply(null, true);
    } catch { /* Worker may have been replaced by a subsequent deployment. */ }
  }
  async function check({ manual = false } = {}) {
    if (!registration) return start();
    if (checking) return checking;
    if (!manual && Date.now() - lastCheck < config.throttle) return;
    if (navigator.onLine === false) { showStatus('offline'); return; }
    lastCheck = Date.now(); showStatus('checking');
    checking = (async () => {
      try {
        if (preferences.download) await registration.update();
        else {
          // Detection is metadata-only. Do not ask the browser to install resources.
          const response = await fetch('/version.json', { cache: 'no-store' });
          if (!response.ok) throw new Error('Version check failed');
          const info = await response.json();
          if (!/^[a-f0-9]{12}$/.test(info.build) || typeof info.version !== 'string' || !info.version) throw new Error('Invalid version metadata');
          available = info.build !== build ? { build: info.build, version: info.version } : null;
        }
        await inspectWaiting();
        renderPending(false);
        if (!pending) showStatus(registration.installing ? 'downloading' : available ? 'availableDownload' : 'latest');
      } catch { showStatus(navigator.onLine === false ? 'offline' : 'error'); }
      finally { checking = null; }
    })();
    return checking;
  }
  async function download() {
    if (manualDownloading || applying || preferenceChanging || !available || pending) return false;
    if (navigator.onLine === false) { showStatus('offline'); return false; }
    manualDownloading = true; renderPending(false); showStatus('downloading');
    try {
      await allowManualDownload(available.build);
      await registration.update();
      await inspectWaiting();
      if (!registration.installing && !pending) throw new Error('No update installed');
      return true;
    } catch {
      manualDownloading = false; renderPending(false); showStatus('downloadError'); return false;
    }
  }
  function visibleCheck() {
    clearInterval(timer);
    if (document.hidden) return;
    void check();
    timer = setInterval(() => { if (!document.hidden) void check(); }, config.interval);
  }
  function reloadOnce() {
    if (reloadStarted) return;
    // A document only reloads for an explicit apply transaction, never just because
    // another client changed the controller. Immutable URLs keep that client working.
    reloadStarted = true;
    location.reload();
  }
  async function apply(intent = null, auto = false) {
    if (!pending || applying || preferenceChanging) return false;
    applying = true; renderPending();
    const target = pending;
    const title = auto ? text.autoApplying : text.manualApplying;
    const began = Date.now();
    let failure = text.retry;
    feedback(title, text.preparing, 1);
    let prepared = false;
    let cancelActivationWait = () => {};
    try {
      // Wait for table animations/gestures, then synchronously freeze input and save.
      prepared = await prepare(intent);
      if (!prepared) { failure = text.saving; showStatus(text.saving); onError?.(text.saving); return false; }
      // A different tab may have turned automatic application off while we waited.
      if (auto && !preferences.automatic) return false;
      feedback(title, text.activating, 2);
      // Record the transaction per tab. A failed/stale activation is never retried
      // automatically after a reload, preventing loops on a broken registration.
      sessionStorage.setItem('vn-gomoku-update', JSON.stringify({ build: target.build, from: build, intent }));
      const worker = target.worker;
      const activated = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { worker.removeEventListener('statechange', changed); reject(new Error('Activation timeout')); }, 15000);
        cancelActivationWait = () => { clearTimeout(timeout); worker.removeEventListener('statechange', changed); };
        function changed() {
          if (worker.state === 'activated' || worker.state === 'redundant') {
            clearTimeout(timeout); worker.removeEventListener('statechange', changed);
            worker.state === 'activated' ? resolve() : reject(new Error('Update replaced'));
          }
        }
        worker.addEventListener('statechange', changed); changed();
      });
      // Always handle activation rejection, including when ACTIVATE is declined.
      activated.catch(() => {});
      if (worker.state !== 'activated') {
        const response = await message(worker, { type: 'ACTIVATE' });
        if (!response.ok) { failure = text.blocked; showStatus(text.blocked); onError?.(text.blocked); return false; }
      }
      await activated;
      const active = await message(registration.active, { type: 'INFO' });
      if (!active.ready) throw new Error('Active cache unavailable');
      sessionStorage.setItem('vn-gomoku-update', JSON.stringify({ build: active.build, from: build, intent }));
      feedback(title, text.restarting, 3);
      // Give the notice time to be read, even when activation is nearly instant.
      await new Promise(resolve => setTimeout(resolve, Math.max(0, 1200 - (Date.now() - began))));
      reloadOnce(); return true;
    } catch { showStatus('error'); return false; }
    finally {
      if (!reloadStarted) {
        try { sessionStorage.removeItem('vn-gomoku-update'); } catch {}
        cancelActivationWait();
        applying = false; lock?.(false); renderPending(false);
        feedback(text.applyError, failure);
      }
    }
  }
  $('about-update').onclick = () => void apply();
  $('download-update').onclick = () => void download();
  $('check-updates').onclick = () => void check({ manual: true });
  async function start() {
    if (!build || !('serviceWorker' in navigator) || !isSecureContext) return;
    if (starting) return starting;
    if (registration) return check();
    starting = (async () => {
      try {
        await syncDownloadPolicy();
        // Reuse the registration: register() itself can start a download even
        // without calling update(), which would bypass the user's preference.
        registration = await navigator.serviceWorker.getRegistration?.('/') || await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
        $('check-updates').disabled = false;
        const identify = () => {
          void hello(navigator.serviceWorker.controller).catch(() => {});
          void hello(registration.active).catch(() => {});
        };
        identify();
        navigator.serviceWorker.addEventListener('controllerchange', identify);
        // Register listeners before inspecting already-waiting/installing workers.
        function installing() {
          const worker = registration.installing;
          if (!worker) return;
          installingWorker = worker; downloadProgress = null;
          showStatus('downloading');
          void message(worker, { type: 'INFO' }).then(info => receiveProgress(worker, info.download)).catch(() => {});
          const changed = () => {
            if (worker !== installingWorker) return;
            if (worker.state === 'installed') { manualDownloading = false; renderPending(false); void inspectWaiting(); if (!registration.waiting) showStatus('latest'); }
            if (worker.state === 'redundant') {
              const failedManual = manualDownloading;
              manualDownloading = false; renderPending(false);
              showStatus(failedManual || preferences.download || status === 'downloadError' ? 'downloadError' : available ? 'availableDownload' : 'latest');
            }
          };
          worker.addEventListener('statechange', changed); changed();
        }
        registration.addEventListener('updatefound', installing); installing();
        let failedReload = false;
        try { failedReload = sessionStorage.getItem('vn-gomoku-update-failed') === build; } catch {}
        await inspectWaiting(opening && !failedReload);
        opening = false;
        visibleCheck();
        // Cleanup only from the active registration; keep pinned clients' generations.
        registration.active?.postMessage({ type: 'CLEANUP' });
      } catch { showStatus(navigator.onLine === false ? 'offline' : 'error'); }
      finally { starting = null; $('check-updates').disabled = false; }
    })();
    return starting;
  }
  document.addEventListener('visibilitychange', visibleCheck);
  window.addEventListener('pageshow', visibleCheck);
  window.addEventListener('focus', visibleCheck);
  window.addEventListener('online', visibleCheck);
  window.addEventListener('offline', () => showStatus('offline'));
  window.addEventListener('pagehide', () => clearInterval(timer));
  // Called after the opening animation. No registration/network work on its path.
  const startTimer = setTimeout(() => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => void start(), { timeout: 2000 });
    else void start();
  }, config.startupDelay);
  return { check, download, apply, safeBoundary(intent = null) { return preferences.automatic && !preferenceChanging ? apply(intent, true) : Promise.resolve(false); },
    get automatic() { return preferences.automatic; }, get automaticDownload() { return preferences.download; },
    get pending() { return pending; }, get status() { return status; }, currentVersion, startTimer };
}
export function consumeUpdateTransaction(build, storage = sessionStorage) {
  let raw;
  try { raw = storage.getItem('vn-gomoku-update'); storage.removeItem('vn-gomoku-update'); } catch { return null; }
  try {
    const transaction = JSON.parse(raw);
    if (transaction && transaction.build !== build) storage.setItem('vn-gomoku-update-failed', build);
    return transaction?.build === build ? transaction : null;
  } catch { return null; }
}
