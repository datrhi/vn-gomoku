document.getElementById('splash-retry').onclick = () => location.reload();
try {
  await import('./app.js');
  document.body.removeAttribute('aria-busy');
  document.getElementById('splash').remove();
} catch (error) {
  document.getElementById('splash-status').textContent = 'Chưa mở được bàn cờ. Hãy thử lại.';
  document.getElementById('splash-retry').hidden = false;
  console.error(error);
}
