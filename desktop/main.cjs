const {app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {LocalFiles} = require('./files.cjs');
const {pickByPath} = require('./path-picker.cjs');
const {documentExtensions, isAbsolutePath, isDocument, launchDocuments} = require('./paths.cjs');
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const windowIcon = isWindows
  ? path.join(app.isPackaged ? path.join(process.resourcesPath, 'desktop') : __dirname, 'icon.ico')
  : undefined;
const APP_URL = 'review-app://workspace/index.html';
const validWorkspace = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const workspaceUrl = id => id ? APP_URL + '?hr-workspace=' + id : APP_URL;
protocol.registerSchemesAsPrivileged([{scheme: 'review-app', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);

const workspaces = new Map();
const pending = [];
let files, initialized = false, quitRequested = false;
const profile = app.commandLine.getSwitchValue('user-data-dir');
const testing = process.env.HTML_REVIEW_DESKTOP_TEST === '1' && (!app.isPackaged || path.isAbsolute(profile));
if (testing && !app.isPackaged && process.env.HTML_REVIEW_TEST_DATA) app.setPath('userData', process.env.HTML_REVIEW_TEST_DATA);
app.setName('HTML Review');
if (profile && path.isAbsolute(profile)) app.setPath('userData', profile);
if (isWindows) app.setAppUserModelId('org.htmlreview.desktop');
const appArguments = argv => argv.slice(app.isPackaged ? 1 : 2);
const startupDocuments = launchDocuments(appArguments(process.argv), process.cwd());
const available = state => state && !state.window.isDestroyed();
const activeWorkspace = (focused = BrowserWindow.getFocusedWindow()) =>
  workspaces.get(focused?.id) || workspaces.get(focused?.getParentWindow()?.id) || [...workspaces.values()][0];
const identifier = () => randomBytes(16).toString('hex');
const activate = state => { if (!testing) { state.window.show(); state.window.focus(); } };

function trusted(event) {
  const state = workspaces.get(BrowserWindow.fromWebContents(event.sender)?.id);
  return available(state) && event.sender === state.window.webContents &&
    event.senderFrame === event.sender.mainFrame && event.senderFrame?.url?.split('#')[0] === state.url ? state : null;
}

async function deliver(state) {
  if (!available(state) || !state.ready || !state.opening || state.delivering) return;
  state.delivering = true;
  try {
    const item = state.opening;
    const descriptor = typeof item === 'string' ? await files.grant(item, 'file') : item;
    if (available(state)) state.window.webContents.send('desktop:open', descriptor);
  } catch (error) {
    if (available(state)) await dialog.showMessageBox(state.window, {type: 'error', message: '无法打开文档', detail: error.message});
  } finally {
    state.opening = null;
    state.delivering = false;
  }
}

function routeOpen(filename, bootstrap) {
  if (!isDocument(filename)) return;
  const focused = activeWorkspace();
  const vacant = state => available(state) && (state === bootstrap || state.ready) && !state.occupied && !state.opening;
  const state = vacant(focused) ? focused : [...workspaces.values()].find(vacant) || createWindow(identifier());
  state.opening = filename;
  state.occupied = true;
  activate(state);
  void deliver(state);
}

function external(url) {
  try { if (['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url).catch(() => {}); } catch (_) {}
}

function action(name, focused) {
  const state = activeWorkspace(focused) || createWindow();
  if (state.ready) state.window.webContents.send('desktop:action', name);
  else state.actions.push(name);
}

function edit(name, focused) {
  if (focused && !workspaces.has(focused.id)) focused.webContents[name]();
  else action(name, focused);
}

function createWindow(id = null, restore = false) {
  const url = workspaceUrl(id);
  const window = new BrowserWindow({width: 1380, height: 920, minWidth: 800, minHeight: 600, show: !testing,
    backgroundColor: '#f7f7f5', title: 'HTML Review', icon: windowIcon,
    webPreferences: {preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false}});
  const state = {url, window, ready: false, occupied: false, opening: null, delivering: false, actions: []};
  workspaces.set(window.id, state);
  window.webContents.setWindowOpenHandler(({url}) => { external(url); return {action: 'deny'}; });
  window.webContents.on('will-navigate', (event, destination) => { if (destination !== url) { event.preventDefault(); external(destination); } });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('will-prevent-unload', async () => {
    const {response} = await dialog.showMessageBox(window, {type: 'warning', message: '还有内容尚未保存到本机', detail: '请等待自动保存完成，或保存副本后再退出。', buttons: ['继续编辑', '退出'], cancelId: 0, defaultId: 0});
    if (!window.isDestroyed() && response === 1) { window.destroy(); if (quitRequested) app.quit(); }
    else quitRequested = false;
  });
  const windowId = window.id;
  window.on('closed', () => workspaces.delete(windowId));
  window.loadURL(restore && !id ? url + '#hr-continue-workspace' : url);
  return state;
}

async function choosePaths(window, directory = false, multiple = false) {
  const properties = [directory ? 'openDirectory' : 'openFile'];
  if (multiple) properties.push('multiSelections');
  const result = await dialog.showOpenDialog(window, {properties,
    ...(!directory ? {message: isMac ? '选择文档，或按 ⇧⌘G 粘贴文件的绝对路径。' : '选择文档，或在文件名输入框中粘贴文件的绝对路径。',
      filters: [{name: '文档与批注', extensions: documentExtensions}]} : {})});
  return result.canceled ? [] : result.filePaths;
}

async function openWorkspace(parent, id) {
  if (id !== null) {
    if (id !== 'main' && !validWorkspace(id)) throw new Error('无效的工作区。');
    const target = id === 'main' ? null : id;
    const existing = [...workspaces.values()].find(item => item.url === workspaceUrl(target));
    const state = existing || createWindow(target, true);
    activate(state);
    return true;
  }
  const filenames = await choosePaths(parent, false, true);
  const grants = await Promise.allSettled(filenames.map(filename => files.grant(filename, 'file')));
  for (const result of grants) {
    if (result.status === 'rejected') {
      await dialog.showMessageBox(parent, {type: 'error', message: '无法打开文档', detail: result.reason.message});
      continue;
    }
    const state = createWindow(identifier());
    state.opening = result.value;
    state.occupied = true;
  }
  return grants.some(result => result.status === 'fulfilled');
}

// Electron may append switches or reorder argv in the primary instance.
if (!app.requestSingleInstanceLock({filenames: startupDocuments})) app.quit();
else {
  const acceptOpen = filename => initialized ? routeOpen(filename) : pending.push(filename);
  app.on('open-file', (event, filename) => { event.preventDefault(); acceptOpen(filename); });
  app.on('second-instance', (_event, argv, workingDirectory, data) => {
    const filenames = Array.isArray(data?.filenames)
      ? data.filenames.filter(filename => isAbsolutePath(filename) && isDocument(filename))
      : launchDocuments(appArguments(argv), workingDirectory);
    for (const filename of filenames) acceptOpen(filename);
    if (!filenames.length && initialized) activate(activeWorkspace() || createWindow());
  });
  app.whenReady().then(async () => {
    files = new LocalFiles(path.join(app.getPath('userData'), 'local-file-grants.json'));
    await files.load();
    protocol.handle('review-app', async request => {
      const incoming = new URL(request.url);
      const id = incoming.searchParams.get('hr-workspace');
      incoming.hash = '';
      const recognized = incoming.href === APP_URL || validWorkspace(id) && incoming.href === workspaceUrl(id);
      if (!recognized || request.method !== 'GET') return new Response('Not found', {status: 404});
      return new Response(await fs.readFile(path.join(__dirname, '..', 'index.html')), {headers: {'Content-Type': 'text/html; charset=utf-8'}});
    });
    const handle = (channel, handler) => ipcMain.handle(channel, (event, ...args) => {
      const state = trusted(event);
      if (!state) throw new Error('拒绝未经授权的桌面请求。');
      return handler(state, ...args);
    });
    handle('desktop:pick', async ({window}, kind, colors) => {
      if (kind === 'path') return pickByPath(window, files, !testing, colors, windowIcon);
      if (!['file', 'directory'].includes(kind)) throw new Error('无效选择类型。');
      const [filename] = await choosePaths(window, kind === 'directory');
      return filename ? files.grant(filename, kind) : null;
    });
    handle('desktop:open-workspace', ({window}, id) => openWorkspace(window, id));
    handle('desktop:workspace-urls', () => [...workspaces.values()].map(state => state.url));
    handle('desktop:read', (_state, handle) => files.read(handle));
    handle('desktop:list', (_state, handle) => files.list(handle));
    handle('desktop:resolve', (_state, directory, file) => files.resolve(directory, file));
    handle('desktop:same', (_state, first, second) => files.same(first, second));
    handle('desktop:save', async ({window}, bytes, name) => {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 200 * 1024 * 1024 || typeof name !== 'string' || !name || name.length > 255 || /[\/\\\0]/.test(name)) throw new Error('无效的保存内容或文件名。');
      const result = await dialog.showSaveDialog(window, {defaultPath: path.join(app.getPath('documents'), name)});
      if (result.canceled || !result.filePath) return false;
      await fs.writeFile(result.filePath, bytes);
      return true;
    });
    ipcMain.on('desktop:edit', (event, name) => {
      const state = trusted(event);
      if (state && ['undo', 'redo'].includes(name)) state.window.webContents[name]();
    });
    ipcMain.on('desktop:state', (event, occupied) => {
      const state = trusted(event);
      if (state && state.ready) state.occupied = occupied === true || Boolean(state.opening);
    });
    ipcMain.on('desktop:ready', (event, occupied) => {
      const state = trusted(event);
      if (!state) return;
      state.ready = true;
      state.occupied = occupied === true || Boolean(state.opening);
      void deliver(state);
      for (const name of state.actions.splice(0)) state.window.webContents.send('desktop:action', name);
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(isMac ? [{label: app.name, submenu: [{role: 'about'}, {type: 'separator'}, {role: 'services'}, {type: 'separator'}, {role: 'hide'}, {role: 'hideOthers'}, {role: 'unhide'}, {type: 'separator'}, {role: 'quit'}]}] : []),
      {label: '文件', submenu: [
        {label: '打开文档…', accelerator: 'CmdOrCtrl+O', click: (_item, focused) => action('open', focused)},
        {label: '在新窗口打开文档…', accelerator: 'CmdOrCtrl+N', click: (_item, focused) => action('open-workspace', focused)},
        {label: '通过路径打开…', accelerator: 'CmdOrCtrl+Alt+O', click: (_item, focused) => action('open-path', focused)},
        {label: '导入文件夹…', accelerator: 'CmdOrCtrl+Shift+O', click: (_item, focused) => action('folder', focused)},
        {label: '保存副本…', accelerator: 'CmdOrCtrl+Shift+S', click: (_item, focused) => action('download', focused)},
        {type: 'separator'}, {role: 'close'}, ...(!isMac ? [{role: 'quit', label: '退出'}] : [])]},
      {label: '编辑', submenu: [{label: '撤销', accelerator: 'CmdOrCtrl+Z', click: (_item, focused) => edit('undo', focused)}, {label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: (_item, focused) => edit('redo', focused)}, {type: 'separator'}, {role: 'cut'}, {role: 'copy'}, {role: 'paste'}, {role: 'selectAll'}]},
      {label: '显示', submenu: [{role: 'resetZoom'}, {role: 'zoomIn'}, {role: 'zoomOut'}, {type: 'separator'}, {role: 'togglefullscreen'}]},
      {label: '窗口', submenu: [{role: 'minimize'}, ...(isMac ? [{role: 'zoom'}, {role: 'front'}] : [])]},
      {label: '帮助', submenu: [
        {label: '使用说明与快捷键', click: (_item, focused) => action('help', focused)},
        ...(!isMac ? [{type: 'separator'}, {role: 'about', label: '关于 HTML Review'}] : [])]}
    ]));
    app.on('web-contents-created', (_event, contents) => {
      contents.session.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
      contents.session.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write');
    });
    pending.push(...startupDocuments);
    initialized = true;
    const primary = createWindow();
    for (const filename of new Set(pending.splice(0))) routeOpen(filename, primary);
    app.on('activate', () => { if (!workspaces.size) createWindow(); });
  }).catch(error => { console.error(error); app.exit(1); });
  app.on('before-quit', () => { quitRequested = true; });
  app.on('window-all-closed', () => { if (!isMac || testing) app.quit(); });
}
