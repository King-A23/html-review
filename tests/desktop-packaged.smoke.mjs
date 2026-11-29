import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'html-review-packaged-'));
const executablePath = process.env.HTML_REVIEW_PACKAGED_PATH || path.join(root, 'dist/desktop/mac-arm64/HTML Review.app/Contents/MacOS/HTML Review');
let application;
try {
  application = await electron.launch({executablePath, args: [`--user-data-dir=${temporary}`, path.join(root, 'examples/demo.html')],
    env: {...process.env, HTML_REVIEW_DESKTOP_TEST: '1'}});
  const page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('dialog', dialog => {void dialog.dismiss().catch(() => {});});
  const state = await application.evaluate(({app, BrowserWindow}) => ({packaged: app.isPackaged, profile: app.getPath('userData'), visible: BrowserWindow.getAllWindows()[0].isVisible()}));
  assert.equal(state.packaged, true);
  assert.equal(state.profile, temporary);
  assert.equal(state.visible, false);
  await page.frameLocator('#preview-frame').locator('h1').waitFor();
  assert.equal(page.url(), 'review-app://workspace/index.html');
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  const opening = application.waitForEvent('window');
  await application.evaluate(({Menu}) => Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '通过路径打开…').click());
  const prompt = await opening;
  const fixture = path.join(temporary, '路径 测试.html');
  await fs.writeFile(fixture, '<h1>Packaged path import</h1>');
  await prompt.getByLabel('文件绝对路径').fill(fixture);
  await prompt.getByRole('button', {name:'打开', exact:true}).click();
  await page.frameLocator('#preview-frame').getByText('Packaged path import', {exact:true}).waitFor();
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  page.removeAllListeners('dialog');
  page.on('dialog', dialog => {void dialog.accept().catch(() => {});});
  await page.locator('#comment-input').fill('草稿应保留');
  await application.evaluate(({dialog}) => {
    dialog.showOpenDialog = async () => ({canceled: true, filePaths: []});
  });
  await page.locator('#open-button').click();
  await page.locator('#status').filter({hasText:'已取消选择'}).waitFor({state:'attached'});
  assert.equal(await page.locator('#comment-input').inputValue(), '草稿应保留');
  const pptx = path.join(root, 'examples/presentations/review.pptx');
  const finderWindow = application.waitForEvent('window');
  await application.evaluate(({app}, filename) => {app.emit('open-file', {preventDefault() {}}, filename);}, pptx);
  const found = await finderWindow;
  await found.locator('#pptx-preview[aria-busy="false"]:visible').waitFor();
  await found.locator('#document-type').filter({hasText:'PPTX'}).waitFor();
  assert.match(found.url(), /^review-app:\/\/workspace\/index\.html\?hr-workspace=/);
  assert.equal(await page.locator('#comment-input').inputValue(), '草稿应保留');
  assert.equal(page.url(), 'review-app://workspace/index.html');
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  await application.close();
  application = null;
  console.log('Packaged .app: isolated profile, startup document import, absolute-path import, native PPTX open, cancelled picker, sandbox and clean exit passed.');
} finally {
  if (application) {
    await application.evaluate(({BrowserWindow}) => {for (const window of BrowserWindow.getAllWindows()) window.destroy();}).catch(() => {});
    await application.close();
  }
  await fs.rm(temporary, {recursive: true, force: true});
}
