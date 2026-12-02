const {BrowserWindow} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {isAbsolutePath, isDocument, unquotePath} = require('./paths.cjs');

const promptFile = path.join(__dirname, 'path-picker.html');
const promptURL = pathToFileURL(promptFile).href;

async function grantDocument(files, input) {
  const filename = typeof input === 'string' ? unquotePath(input.trim()) : '';
  if (!isAbsolutePath(filename) || filename.includes('\0')) throw new Error('请输入完整的文件绝对路径。');
  const info = await fs.stat(filename);
  if (!info.isFile()) throw new Error('请选择具体的文档文件。要打开文件夹，请使用「导入文件夹」。');
  if (!isDocument(filename)) throw new Error('支持 HTML、DOCX、PPTX、PDF 和批注 JSON。');
  return files.grant(filename, 'file');
}

// Keep path entry separate from document previews. Only this window can submit a path.
async function pickByPath(parent, files, show, colors, icon) {
  const prompt = new BrowserWindow({parent, modal: true, show: false, width: 530, height: 240,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    title: '通过路径打开', icon, autoHideMenuBar: true,
    webPreferences: {preload: path.join(__dirname, 'path-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false}});
  if (process.platform !== 'darwin') prompt.removeMenu();
  let selection = null;
  const closed = new Promise(resolve => prompt.once('closed', () => resolve(selection)));
  prompt.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  prompt.webContents.on('will-navigate', event => event.preventDefault());
  prompt.webContents.ipc.handle('path:submit', async (event, input) => {
    if (event.senderFrame !== prompt.webContents.mainFrame || event.senderFrame.url !== promptURL) return;
    try {
      selection = await grantDocument(files, input);
      if (!prompt.isDestroyed()) prompt.close();
    } catch (error) {
      if (['ENOENT','ENOTDIR'].includes(error.code)) return '找不到这个文件，请检查路径后重试。';
      if (['EACCES','EPERM'].includes(error.code)) return '没有读取权限，请检查文件权限。';
      return error.message;
    }
  });
  try {
    await prompt.loadFile(promptFile);
    const roles = ['paper', 'surface', 'ink', 'accent', 'control-line'];
    if (Array.isArray(colors) && colors.length === roles.length && colors.every(color => typeof color === 'string' && /^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(color))) {
      await prompt.webContents.insertCSS(':root {' + roles.map((name, i) => '--' + name + ':' + colors[i]).join(';') + '}');
    }
    if (show && !prompt.isDestroyed()) prompt.show();
    return await closed;
  } finally {
    if (!prompt.isDestroyed()) prompt.destroy();
  }
}

module.exports = {pickByPath};
