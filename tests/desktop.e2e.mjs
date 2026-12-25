import {clickCommand} from './backup-ui.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright';
import {openFromSystem, windows} from './desktop-test-support.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'html-review-desktop-'));
const data = path.join(temporary, 'profile');
const document = path.join(temporary, 'native.html');
const output = path.join(temporary, 'native.review.html');
let application;
const errors = [];
async function launch(args = []) {
  application = await electron.launch({args: [root, '--user-data-dir=' + data, ...args], env: {...process.env, HTML_REVIEW_DESKTOP_TEST: '1'}});
  const page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => window.HRDesktop && window.HRLocalFiles && document.querySelector('#open-button'));
  return page;
}
async function picker(filename, canceled = false) {
  await application.evaluate(({dialog}, {filename, canceled}) => { dialog.showOpenDialog = async () => ({canceled, filePaths: [filename]}); }, {filename, canceled});
}
try {
  await fs.writeFile(document, '<!doctype html><html><body><h1 id="heading">Native document</h1><p>Offline review</p><script>window.nativeLeak=typeof window.HRDesktop+":"+typeof require</script></body></html>');
  let page = await launch();
  assert.equal(page.url(), 'review-app://workspace/index.html');
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  const preferences = await application.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  await page.locator('#settings-button').click();
  await page.getByRole('radio', {name:'图录'}).check();
  await page.getByRole('button', {name:'关闭设置'}).click();
  const accent = await page.locator('html').evaluate(node => getComputedStyle(node).getPropertyValue('--accent').trim());
  const named = path.join(temporary, '中文 空格 #1.html');
  await fs.copyFile(document, named);
  const promptFrom = async open => {
    const next = application.waitForEvent('window');
    await open();
    const prompt = await next;
    await prompt.getByLabel('文件绝对路径').waitFor();
    return prompt;
  };
  const prompt = await promptFrom(() => page.getByRole('button', {name: '通过路径打开'}).click());
  await prompt.waitForFunction(value => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === value, accent);
  const field = prompt.getByLabel('文件绝对路径');
  for (const [invalid, expected] of [['relative.html', '绝对路径'], [path.join(temporary, '未找到.html'), '找不到'], [temporary, '导入文件夹'], [path.join(root, 'LICENSE'), '支持 HTML']]) {
    await field.fill(invalid);
    await field.press('Enter');
    await prompt.getByRole('alert').getByText(expected, {exact:false}).waitFor();
  }
  await field.fill('"' + named + '"');
  await field.press('Enter');
  await page.waitForFunction(name => document.querySelector('#status').textContent.includes('已打开 ' + name), path.basename(named));
  await page.frameLocator('#preview-frame').getByText('Native document', {exact:true}).waitFor();
  await fs.writeFile(named, '<h1>Path reload</h1>');
  await page.locator('#reload-preview').click();
  await page.frameLocator('#preview-frame').getByText('Path reload', {exact:true}).waitFor();
  page.on('dialog', dialog => dialog.accept());
  const canceled = await promptFrom(() => application.evaluate(({Menu}) => Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '通过路径打开…').click()));
  await canceled.keyboard.down('Escape');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已取消选择'));
  assert.equal(await page.frameLocator('#preview-frame').locator('h1').textContent(), 'Path reload');
  await picker(document);
  await clickCommand(page, 'open-button');
  await page.frameLocator('#preview-frame').locator('h1').waitFor();
  await page.frameLocator('#preview-frame').getByText('Native document', {exact:true}).waitFor();
  assert.equal(await page.frameLocator('#preview-frame').locator('body').evaluate(() => window.nativeLeak), 'undefined:undefined');
  await page.locator('#comment-input').fill('Desktop persisted annotation');
  await page.locator('#save-button').click();
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  await application.evaluate(({dialog}, output) => {dialog.showSaveDialog = async () => ({canceled: false, filePath: output});}, output);
  await application.evaluate(({Menu}) => Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '保存副本…').click());
  await page.waitForFunction(() => !document.querySelector('#download-button').disabled);
  // Wait for completion of the asynchronous native write without timing assumptions.
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('副本'));
  const saved = await fs.readFile(output, 'utf8');
  assert.ok(saved.includes('Desktop persisted annotation'));
  await application.close(); application = null;
  page = await launch();
  await page.locator('#recover-session').click();
  await page.frameLocator('#preview-frame').locator('h1').waitFor();
  assert.ok(await page.locator('#annotation-list').textContent().then(text => text.includes('Desktop persisted annotation')));
  await fs.writeFile(document, '<!doctype html><h1>Changed on disk</h1><p>Offline review</p>');
  await page.locator('#reload-preview').click();
  await page.frameLocator('#preview-frame').getByText('Changed on disk', {exact: true}).waitFor();
  page.on('dialog', dialog => dialog.accept());
  await picker(document, true);
  await clickCommand(page, 'open-button');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已取消选择'));
  assert.equal(await page.frameLocator('#preview-frame').locator('h1').textContent(), 'Changed on disk');
  // Cancelling native save must preserve dirty state and must not report success.
  await application.evaluate(({dialog}) => {dialog.showSaveDialog = async () => ({canceled: true});});
  await application.evaluate(({Menu}) => Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '保存副本…').click());
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已取消保存'));
  await picker(path.join(root, 'examples/with-assets'));
  await application.evaluate(({Menu}) => Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '导入文件夹…').click());
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已打开 index.html'));
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  assert.ok(await page.evaluate(async () => {
    try {await window.HRDesktop.read({token: 'unissued', relative: ''}); return false;} catch (_) {return true;}
  }));
  // System opens use a trusted renderer without replacing the active workspace.
  const systemOpen = async filename => {
    const [next] = await Promise.all([
      application.waitForEvent('window'),
      openFromSystem(application, [filename], {profile: data, source: root, cwd: path.dirname(filename)})
    ]);
    next.on('pageerror', error => errors.push(error.message));
    return next;
  };
  const docx = await systemOpen(path.join(root, 'examples/documents/review.docx'));
  await docx.locator('#status').filter({hasText:'已打开 review.docx'}).waitFor({state:'attached', timeout:30000});
  await docx.frameLocator('#preview-frame').locator('body').waitFor();
  const pdf = await systemOpen(path.join(root, 'examples/documents/review.pdf'));
  await pdf.waitForFunction(() => document.querySelector('#pdf-preview canvas') !== null, null, {timeout: 30000});
  assert.equal(page.url(), 'review-app://workspace/index.html');
  assert.match(pdf.url(), /review-app:\/\/workspace\/index\.html\?hr-workspace=/);
  assert.deepEqual(errors, []);
  await fs.mkdir(path.join(root, 'test-results'), {recursive: true});
  await pdf.screenshot({path: path.join(root, 'test-results', windows ? 'desktop-windows.png' : 'desktop-macos.png')});
  console.log('Desktop: native open/save/cancel, sandbox isolation, HTML/DOCX/PDF, persistent annotations and system open passed.');
} finally {
  if (application) {
    await application.evaluate(({BrowserWindow}) => {for (const window of BrowserWindow.getAllWindows()) window.destroy();}).catch(() => {});
    await application.close();
  }
  await fs.rm(temporary, {recursive: true, force: true});
}
