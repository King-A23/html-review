// Apply the local preference before first paint, including when opening a shared copy.
(function () {
  'use strict';
  const key = 'html-review.appearance';
  const themes = new Set(['swiss', 'folio', 'atelier', 'proof', 'night', 'cut', 'mist']);
  const controls = () => document.querySelectorAll('input[name="appearance"]');
  function apply(value) {
    const theme = themes.has(value) ? value : 'night';
    document.documentElement.dataset.appearance = theme;
    for (const radio of controls()) radio.checked = radio.value === theme;
  }
  let saved;
  try { saved = localStorage.getItem(key); } catch (_) { /* Private viewing can disable storage. */ }
  apply(saved);
  document.addEventListener('DOMContentLoaded', () => {
    apply(document.documentElement.dataset.appearance);
    for (const radio of controls()) radio.addEventListener('change', () => {
      if (!radio.checked) return;
      apply(radio.value);
      try { localStorage.setItem(key, radio.value); } catch (_) { /* Keep this window's choice. */ }
    });
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
