// Profile downloads are handled by iOS. A click is only an attempt, not proof
// that the download or installation succeeded; keep the manual steps visible.
export function setupWebClipInstall({ isIOS }) {
  const $ = id => document.getElementById(id);
  const dialog = $('webclip-dialog');
  $('webclip-install').hidden = !isIOS;
  if (!isIOS) return;
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const safari = /Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
  const needsSafari = standalone || !safari;
  $('webclip-download').hidden = needsSafari;
  $('webclip-open-safari').hidden = !needsSafari;
  $('webclip-safari-help').hidden = !needsSafari;
  const key = 'vn-gomoku-webclip-install-pending';
  const pending = value => { try { if (value) sessionStorage.setItem(key, '1'); else sessionStorage.removeItem(key); } catch { /* Private storage can be unavailable. */ } };
  const show = () => { if (!dialog.open) dialog.showModal(); };
  $('webclip-install').onclick = show;
  $('webclip-download').addEventListener('click', () => {
    pending(true);
    $('webclip-status').textContent = 'Sau khi cho phép tải, mở Cài đặt để cài profile. Nếu đã hủy hoặc không thấy hồ sơ, bạn có thể tải lại.';
    $('webclip-download').textContent = 'Tải lại profile';
    $('webclip-guide').focus({ preventScroll: true });
    $('webclip-guide').scrollIntoView({ block: 'nearest' });
  });
  dialog.addEventListener('close', () => pending(false));
  let backdropPressed = false;
  const outside = event => {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  dialog.addEventListener('pointerdown', event => { backdropPressed = outside(event); });
  dialog.addEventListener('click', event => {
    if (backdropPressed && outside(event)) dialog.close();
    backdropPressed = false;
  });
  dialog.addEventListener('pointercancel', () => { backdropPressed = false; });
  let resume = false;
  try { resume = sessionStorage.getItem(key) === '1'; } catch { /* Optional resume. */ }
  if (new URL(location.href).searchParams.get('install') === 'webclip' || resume) show();
}
