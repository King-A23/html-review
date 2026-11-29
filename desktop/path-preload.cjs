const {ipcRenderer} = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('form');
  const field = document.getElementById('path');
  const error = document.getElementById('error');
  const submit = form.querySelector('[type=submit]');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const message = await ipcRenderer.invoke('path:submit', field.value);
      if (message) {
        error.textContent = message;
        field.setAttribute('aria-invalid', 'true');
        field.focus();
      }
    } finally { submit.disabled = false; }
  });
  field.addEventListener('input', () => {
    field.removeAttribute('aria-invalid');
    error.textContent = '';
  });
  document.querySelector('[type=button]').onclick = () => window.close();
  document.addEventListener('keydown', event => { if (event.key === 'Escape') window.close(); });
});
