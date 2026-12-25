import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {openFromSystem, windows} from './desktop-test-support.mjs';
import {clickCommand, ensureBackup} from './backup-ui.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'html-review-packaged-'));
const executablePath = process.env.HTML_REVIEW_PACKAGED_PATH || path.join(root, 'dist/desktop', windows
  ? 'win-unpacked/HTML Review.exe'
  : 'mac-arm64/HTML Review.app/Contents/MacOS/HTML Review');
const profileArgument = '--user-data-dir=' + temporary;
const windowsOnArm = windows && [process.env.PROCESSOR_ARCHITEW6432, process.env.PROCESSOR_ARCHITECTURE]
  .some(architecture => architecture?.toUpperCase() === 'ARM64');
const windowTimeout = windowsOnArm ? 90000 : 30000;
const waitSaved = page => page.locator('#autosave-state').filter({hasText: '本机已保存'}).waitFor();
const menuClick = (application, menu, label) => application.evaluate(({Menu}, {menu, label}) => {
  Menu.getApplicationMenu().items.find(item => item.label === menu).submenu.items.find(item => item.label === label).click();
}, {menu, label});
const launch = args => electron.launch({executablePath, args: [profileArgument, ...args], cwd: temporary, timeout: windowTimeout,
  env: {...process.env, HTML_REVIEW_DESKTOP_TEST: '1'}});
async function openWindow(application, filename) {
  let processState = 'running';
  try {
    const [opened] = await Promise.all([
      application.waitForEvent('window', {timeout: windowTimeout}),
      openFromSystem(application, [filename], {profile: temporary, cwd: temporary, timeout: windowTimeout}).then(() => {
        processState = windows ? 'exited successfully' : 'open event emitted';
      })
    ]);
    opened.setDefaultTimeout(windowTimeout);
    return opened;
  } catch (error) {
    console.error('Packaged document open failed:', {filename, executablePath, processState, windowTimeout});
    const snapshot = await Promise.race([
      application.evaluate(({app, BrowserWindow}) => ({
        profile: app.getPath('userData'),
        systemOpenEvents: globalThis.packagedSmokeOpenEvents,
        windows: BrowserWindow.getAllWindows().map(window => ({
          id: window.id, visible: window.isVisible(), title: window.getTitle(), url: window.webContents.getURL()
        }))
      })).catch(snapshotError => snapshotError.message),
      delay(5000, 'Electron did not respond to the snapshot request', {ref: false})
    ]);
    console.error('Packaged document open snapshot:', JSON.stringify(snapshot));
    throw error;
  }
}
let application;
try {
  const startup = path.join(temporary, '命令行 启动.html');
  await fs.copyFile(path.join(root, 'examples/demo.html'), startup);
  application = await launch(windows ? ['--log-file=ignored.html', path.basename(startup)] : [startup]);
  const page = await application.firstWindow();
  page.setDefaultTimeout(windowsOnArm ? windowTimeout : 15000);
  if (windows) {
    await application.evaluate(({app}) => {
      const events = globalThis.packagedSmokeOpenEvents = [];
      app.prependListener('second-instance', (_event, argv, workingDirectory, data) => {
        events.push({argv, workingDirectory, data});
      });
    });
  }
  page.on('dialog', dialog => {void dialog.dismiss().catch(() => {});});
  const state = await application.evaluate(({app, BrowserWindow}) => ({
    packaged: app.isPackaged,
    arch: process.arch,
    profile: app.getPath('userData'),
    visible: BrowserWindow.getAllWindows()[0].isVisible()
  }));
  assert.equal(state.packaged, true);
  assert.equal(state.profile, temporary);
  assert.equal(state.visible, false);
  await page.frameLocator('#preview-frame').locator('h1').waitFor();
  assert.equal(page.url(), 'review-app://workspace/index.html');
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  const opening = application.waitForEvent('window');
  await menuClick(application, '文件', '通过路径打开…');
  const prompt = await opening;
  const fixture = path.join(temporary, '路径 测试.html');
  await fs.writeFile(fixture, '<h1>Packaged path import</h1>');
  await prompt.getByLabel('文件绝对路径').fill(windows ? '"' + fixture + '"' : fixture);
  await prompt.getByRole('button', {name:'打开', exact:true}).click();
  await page.frameLocator('#preview-frame').getByText('Packaged path import', {exact:true}).waitFor();
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  page.removeAllListeners('dialog');
  page.on('dialog', dialog => {void dialog.accept().catch(() => {});});
  await page.locator('#comment-input').fill('草稿应保留');
  await application.evaluate(({dialog}) => {
    dialog.showOpenDialog = async () => ({canceled: true, filePaths: []});
  });
  await clickCommand(page, 'open-button');
  await page.locator('#status').filter({hasText:'已取消选择'}).waitFor({state:'attached'});
  assert.equal(await page.locator('#comment-input').inputValue(), '草稿应保留');
  const pptx = path.join(temporary, '中文 演示.pptx');
  await fs.copyFile(path.join(root, 'examples/presentations/review.pptx'), pptx);
  const found = await openWindow(application, pptx);
  await found.locator('#pptx-preview[aria-busy="false"]:visible').waitFor();
  await ensureBackup(found);
  await found.locator('#document-type').filter({hasText:'PPTX'}).waitFor();
  await found.keyboard.press('Escape');
  assert.match(found.url(), /^review-app:\/\/workspace\/index\.html\?hr-workspace=/);
  assert.equal(await page.locator('#comment-input').inputValue(), '草稿应保留');
  assert.equal(page.url(), 'review-app://workspace/index.html');
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  if (windows) {
    assert.equal(state.arch, 'x64');
    const menu = await application.evaluate(({Menu}) => Object.fromEntries(Menu.getApplicationMenu().items.map(item =>
      [item.label, item.submenu.items.map(child => ({label: child.label, role: child.role, accelerator: child.accelerator}))])));
    const roles = Object.values(menu).flatMap(items => items.map(item => item.role));
    for (const role of ['services', 'hide', 'hideothers', 'unhide', 'front', 'zoom']) {
      assert.ok(!roles.some(value => value?.toLowerCase() === role), role);
    }
    assert.ok(menu['文件'].some(item => item.role === 'quit'));
    assert.ok(menu['帮助'].some(item => item.role === 'about' || item.label === '关于 HTML Review'));
    for (const [label, key] of [['打开文档…', 'O'], ['在新窗口打开文档…', 'N'], ['保存副本…', 'Shift+S']]) {
      const accelerator = menu['文件'].find(item => item.label === label)?.accelerator;
      assert.match(accelerator, new RegExp('^(CmdOrCtrl|CommandOrControl|Ctrl|Control)[+]' + key.replace('+', '[+]') + '$', 'i'));
    }
    assert.equal(await page.locator('.welcome-shortcut [data-mod-key]').textContent(), 'Ctrl');

    const docx = path.join(temporary, '中文 文档.docx');
    const pdf = path.join(temporary, '中文 页面.pdf');
    const annotations = path.join(temporary, '中文 批注.review.json');
    await fs.copyFile(path.join(root, 'examples/documents/review.docx'), docx);
    await fs.copyFile(path.join(root, 'examples/documents/review.pdf'), pdf);
    const word = await openWindow(application, docx);
    await word.frameLocator('#preview-frame').locator('body').waitFor();
    await ensureBackup(word);
    await word.locator('#document-type').filter({hasText: 'WORD'}).waitFor();
    await word.keyboard.press('Escape');
    const pdfPage = await openWindow(application, pdf);
    await pdfPage.locator('#pdf-preview canvas').first().waitFor();

    await word.locator('#comment-input').fill('Windows 打包版批注');
    await word.locator('#save-button').click();
    await word.locator('#annotation-list').getByText('Windows 打包版批注', {exact: true}).waitFor({state: 'attached'});
    await waitSaved(word);
    const copy = path.join(temporary, '中文 完整副本.review.html');
    await application.evaluate(({dialog}, filename) => {
      dialog.showSaveDialog = async () => ({canceled: false, filePath: filename});
    }, copy);
    await ensureBackup(word);
    await word.locator('#download-button').click();
    await word.locator('#status').filter({hasText: '已生成下载副本'}).waitFor({state: 'attached'});
    assert.match(await fs.readFile(copy, 'utf8'), /Windows 打包版批注/);
    await application.evaluate(({dialog}, filename) => {
      dialog.showSaveDialog = async () => ({canceled: false, filePath: filename});
    }, annotations);
    await ensureBackup(word);
    await word.locator('#export-format').selectOption('annotations');
    await ensureBackup(word);
    await word.locator('#download-button').click();
    await word.locator('#status').filter({hasText: '已导出批注 JSON'}).waitFor({state: 'attached'});
    assert.equal(JSON.parse(await fs.readFile(annotations, 'utf8')).annotations[0].comment, 'Windows 打包版批注');

    const paired = await openWindow(application, annotations);
    await paired.locator('#pair-source').waitFor();
    await application.evaluate(({dialog}, filename) => {
      dialog.showOpenDialog = async () => ({canceled: false, filePaths: [filename]});
    }, docx);
    await paired.locator('#pair-source-button').click();
    await paired.locator('#annotation-list').getByText('Windows 打包版批注', {exact: true}).waitFor({state: 'attached'});
    await waitSaved(paired);
    assert.equal(application.windows().length, 5);
    assert.equal(await page.locator('#comment-input').inputValue(), '草稿应保留');
  }
  await application.close();
  application = null;
  if (windows) {
    application = await launch([]);
    const restored = await application.firstWindow();
    await restored.locator('#recover-session').click();
    await restored.frameLocator('#preview-frame').getByText('Packaged path import', {exact:true}).waitFor();
    assert.equal(await restored.locator('#comment-input').inputValue(), '草稿应保留');
    await waitSaved(restored);
    await application.close();
    application = null;
  }
  console.log(windows
    ? 'Packaged .exe: isolated profile, startup and second-instance imports, HTML/DOCX/PPTX/PDF/JSON, quoted path, menu, save and recovery passed.'
    : 'Packaged .app: isolated profile, startup document import, absolute-path import, native PPTX open, cancelled picker, sandbox and clean exit passed.');
} finally {
  if (application) {
    await application.evaluate(({BrowserWindow}) => {for (const window of BrowserWindow.getAllWindows()) window.destroy();}).catch(() => {});
    await application.close();
  }
  await fs.rm(temporary, {recursive: true, force: true});
}
