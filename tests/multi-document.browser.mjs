import {clickCommand} from './backup-ui.mjs';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const directory = await mkdtemp(path.join(tmpdir(), 'html-review-multi-browser-'));
const shell = path.join(directory, 'index.html');
const documents = await Promise.all(['甲', '乙'].map(async name => {
  const folder = path.join(directory, name);
  await mkdir(folder);
  const filename = path.join(folder, '同名报告.html');
  await writeFile(filename, '<h1>报告 ' + name + '</h1>');
  return filename;
}));
const sourceBuild = process.env.HTML_REVIEW_TEST_INDEX || fileURLToPath(new URL('../index.html', import.meta.url));
await writeFile(shell, await readFile(sourceBuild));
const browser = await chromium.launch({headless: true});
try {
  const context = await browser.newContext({acceptDownloads:true});
  const page = await context.newPage();
  const errors = [];
  context.on('page', item => item.on('pageerror', error => errors.push(error.message)));
  page.on('pageerror', error => errors.push(error.message));
  const getDocument = (scope, name) => scope.frameLocator('#preview-frame').getByText('报告 ' + name, {exact:true});
  const saved = scope => scope.locator('#autosave-state').filter({hasText: '本机已保存'}).waitFor();
  const draft = scope => scope.locator('#comment-input');
  const annotation = scope => scope.locator('#annotation-list');
  const dialog = scope => scope.locator('#workspaces-dialog[data-motion=open]');
  const openMulti = async scope => {
    await clickCommand(scope, 'workspaces-button');
    await dialog(scope).waitFor();
  };
  const closeWorkspace = async (tab, observer) => {
    const lockName = 'workspace:' + tab.url();
    await tab.close();
    // Chromium may announce the closed tab before releasing its workspace lock.
    await observer.waitForFunction(async name => {
      const locks = await navigator.locks.query();
      return !locks.held.some(lock => lock.name === name);
    }, lockName);
  };
  const newTab = async (scope, link) => {
    const [next] = await Promise.all([context.waitForEvent('page'), link(scope).click()]);
    await next.waitForLoadState();
    await next.waitForFunction(() => !document.querySelector('#open-button').disabled);
    await scope.locator('#workspaces-dialog').waitFor({state:'hidden'});
    return next;
  };

  await page.goto(pathToFileURL(shell).href);
  await page.locator('#file-input').setInputFiles(documents[0]);
  await getDocument(page, '甲').waitFor();
  await draft(page).fill('甲的意见'); await page.locator('#save-button').click();
  await draft(page).fill('甲的草稿'); await saved(page);
  await openMulti(page);
  const second = await newTab(page, scope => scope.locator('#new-workspace'));
  assert.match(second.url(), /hr-workspace=[a-f0-9]{32}$/);
  assert.equal(await second.evaluate(() => window.opener), null);
  assert.equal(await second.locator('#welcome').isVisible(), true);
  await second.locator('#file-input').setInputFiles(documents[1]);
  await getDocument(second, '乙').waitFor();
  assert.equal(await draft(second).inputValue(), '');
  await draft(second).fill('乙的意见'); await second.locator('#save-button').click();
  await draft(second).fill('乙的草稿'); await saved(second);
  await second.reload(); await getDocument(second, '乙').waitFor();
  assert.equal(await draft(second).inputValue(), '乙的草稿');
  assert.equal(await draft(page).inputValue(), '甲的草稿');
  assert.match(await annotation(page).textContent(), /甲的意见/);
  assert.match(await annotation(second).textContent(), /乙的意见/);

  await openMulti(second);
  const primaryEntry = second.locator('#saved-workspaces [data-workspace-id=main]');
  await primaryEntry.filter({hasText:'已在其他标签页打开'}).waitFor();
  assert.equal(await primaryEntry.evaluate(item => item.tagName), 'SPAN');
  await second.getByRole('button',{name:'关闭多文档'}).click();
  await second.locator('#workspaces-dialog').waitFor({state:'hidden'});
  await openMulti(page);
  const openedEntry = page.locator('#saved-workspaces [data-workspace-id]').filter({hasText:'已在其他标签页打开'});
  assert.equal(await openedEntry.evaluate(item => item.tagName), 'SPAN');
  await page.getByRole('button',{name:'关闭多文档'}).click();
  await page.locator('#workspaces-dialog').waitFor({state:'hidden'});

  const secondaryUrl = second.url();
  await closeWorkspace(second, page);
  await openMulti(page);
  const recovered = await newTab(page, scope => scope.locator('#saved-workspaces a').filter({hasText:'同名报告.html'}));
  assert.equal(recovered.url(), secondaryUrl);
  await getDocument(recovered, '乙').waitFor();
  assert.equal(await draft(recovered).inputValue(), '乙的草稿');
  assert.match(await annotation(recovered).textContent(), /乙的意见/);

  // A portable copy can itself start a fresh review tab at the same local URL.
  await draft(page).fill('');
  await page.locator('#backup-menu summary').click();
  await page.locator('#backup-menu .backup-panel[data-motion=open]').waitFor();
  const download = page.waitForEvent('download');
  await page.locator('#download-button').click();
  const copy = path.join(directory,'review.html');
  await (await download).saveAs(copy);
  const portable = await context.newPage();
  await portable.goto(pathToFileURL(copy).href);
  await getDocument(portable, '甲').waitFor();
  await openMulti(portable);
  const fromCopy = await newTab(portable, scope => scope.locator('#new-workspace'));
  assert.equal(await fromCopy.locator('#welcome').isVisible(), true);
  assert.equal(await fromCopy.locator('.workspace').evaluate(node => node.classList.contains('has-document')), false);
  assert.equal(await fromCopy.locator('#pair-source').isVisible(), false);
  assert.equal(await fromCopy.locator('#reload-preview').isDisabled(), true);
  assert.equal(await fromCopy.evaluate(() => HRSession.load('workspace:' + location.href)), null);
  await closeWorkspace(page, recovered);
  await openMulti(recovered);
  const primary = await newTab(recovered, scope => scope.locator('#saved-workspaces a[data-workspace-id=main]'));
  await getDocument(primary,'甲').waitFor();
  assert.match(await annotation(primary).textContent(), /甲的意见/);
  assert.deepEqual(errors, []);
  console.log('PASS 多文档浏览器：同名文档独立草稿、刷新与跨标签恢复、完整副本可另开工作区。');
} finally {
  await browser.close();
  await rm(directory, {recursive:true,force:true});
}
