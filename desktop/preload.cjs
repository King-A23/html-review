const {contextBridge, ipcRenderer} = require('electron');
if (process.isMainFrame) {
  if (process.platform === 'win32') {
    // The desktop shell serves the same HTML as the offline browser release.
    window.addEventListener('DOMContentLoaded', () => {
      const help = document.getElementById('shortcuts-dialog');
      if (help) {
        for (const key of help.querySelectorAll('kbd')) {
          if (key.textContent === '⇧') key.textContent = 'Shift';
        }
        const note = help.querySelector('.keyboard-note');
        if (note) note.textContent = '输入框内保留原生输入、撤销、复制与查找。范围切换仅在输入框外生效。';
      }
      const status = document.getElementById('copy-agent-status');
      if (status) new MutationObserver(() => {
        if (status.textContent.includes('Ctrl / ⌘')) status.textContent = status.textContent.replace('Ctrl / ⌘', 'Ctrl');
      }).observe(status, {childList: true});
    });
  }
  const subscribe = (channel, callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
  contextBridge.exposeInMainWorld('HRDesktop', Object.freeze({
    pickFile: () => ipcRenderer.invoke('desktop:pick', 'file'),
    pickByPath: () => {
      const style = getComputedStyle(document.documentElement);
      const colors = ['--paper', '--surface', '--ink', '--accent', '--control-line'].map(name => style.getPropertyValue(name).trim());
      return ipcRenderer.invoke('desktop:pick', 'path', colors);
    },
    pickDirectory: () => ipcRenderer.invoke('desktop:pick', 'directory'),
    read: handle => ipcRenderer.invoke('desktop:read', handle),
    list: handle => ipcRenderer.invoke('desktop:list', handle),
    resolve: (directory, file) => ipcRenderer.invoke('desktop:resolve', directory, file),
    same: (first, second) => ipcRenderer.invoke('desktop:same', first, second),
    save: (bytes, name) => ipcRenderer.invoke('desktop:save', bytes, name),
    onOpen: callback => subscribe('desktop:open', callback),
    onAction: callback => subscribe('desktop:action', callback),
    edit: name => ipcRenderer.send('desktop:edit', name),
    openWorkspaceUrls: () => ipcRenderer.invoke('desktop:workspace-urls'),
    openWorkspace: id => ipcRenderer.invoke('desktop:open-workspace', id),
    state: occupied => ipcRenderer.send('desktop:state', occupied),
    ready: occupied => ipcRenderer.send('desktop:ready', occupied)
  }));
}
