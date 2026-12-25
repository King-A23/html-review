import {clickCommand} from './backup-ui.mjs';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright';
import {openFromSystem, windows} from './desktop-test-support.mjs';

// Playwright quotes its Windows shell arguments. Normalize the app directory
// so a trailing backslash cannot escape the closing quote.
const root = path.resolve(process.env.HTML_REVIEW_TEST_DESKTOP || fileURLToPath(new URL('../',import.meta.url)));
const directory = await mkdtemp(path.join(tmpdir(),'html-review-multi-desktop-'));
const files = await Promise.all(['甲', '乙', '丙', '丁', '戊'].map(async name => {
  const folder = path.join(directory,name);
  await mkdir(folder);
  const filename = path.join(folder,'同名报告.html');
  await writeFile(filename,'<h1>报告 ' + name + '</h1>');
  return filename;
}));
const profile = path.join(directory, 'profile');
let application;
try {
  application = await electron.launch({args:[root,'--user-data-dir=' + profile,files[0]],env:{...process.env,HTML_REVIEW_DESKTOP_TEST:'1'}});
  const page = await application.firstWindow();
  await page.waitForURL('review-app://workspace/index.html');
  const document = (scope,name) => scope.frameLocator('#preview-frame').getByText('报告 ' + name, {exact:true});
  const byTitle = async pages => new Map(await Promise.all(pages.map(async scope => {
    const heading = scope.frameLocator('#preview-frame').locator('h1');
    return [await heading.textContent(),scope];
  })));
  const waitSaved = scope => scope.locator('#autosave-state').filter({hasText:'本机已保存'}).waitFor();
  const draft = scope => scope.locator('#comment-input');
  await document(page,'甲').waitFor();
  await draft(page).fill('甲的草稿'); await waitSaved(page);
  const opened = [];
  application.on('window', item => opened.push(item));

  await application.evaluate(({dialog}, paths) => {
    dialog.showOpenDialog = async (_window, options) => {
      if (!options.properties.includes('multiSelections')) throw new Error('未提供多选');
      return {canceled:false,filePaths:paths};
    };
  }, files.slice(1,3));
  await clickCommand(page, 'workspaces-button');
  await page.locator('#workspaces-dialog[data-motion=open]').waitFor();
  await page.locator('#new-workspace').click();
  while (opened.length < 2) await application.waitForEvent('window');
  const selected = await byTitle(opened.slice(0,2));
  const second = selected.get('报告 乙');
  const third = selected.get('报告 丙');
  assert.ok(second && third);
  await draft(second).fill('乙的草稿'); await waitSaved(second);
  await draft(third).fill('丙的草稿'); await waitSaved(third);
  assert.equal(await draft(page).inputValue(),'甲的草稿');
  assert.equal(await draft(second).inputValue(),'乙的草稿');
  assert.equal(await draft(third).inputValue(),'丙的草稿');
  const priorId = new URL(second.url()).searchParams.get('hr-workspace');
  assert.match(priorId,/^[a-f0-9]{32}$/);
  await clickCommand(second, 'workspaces-button');
  await second.locator('#workspaces-dialog[data-motion=open]').waitFor();
  const primaryEntry = second.locator('#saved-workspaces a[data-workspace-id=main]').filter({hasText:'已打开，点击切换'});
  await primaryEntry.click();
  assert.equal(application.windows().length, 3);
  await application.evaluate(({BrowserWindow}, url) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL()===url).close(),second.url());
  await clickCommand(page, 'workspaces-button');
  await page.locator('#workspaces-dialog[data-motion=open]').waitFor();
  const restoring = application.waitForEvent('window');
  await page.locator('#saved-workspaces a[data-workspace-id="'+priorId+'"]').click();
  const restored = await restoring;
  await document(restored,'乙').waitFor();
  assert.equal(await draft(restored).inputValue(),'乙的草稿');

  await application.evaluate(({BrowserWindow}, url) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).close(),page.url());
  await clickCommand(third, 'workspaces-button');
  await third.locator('#workspaces-dialog[data-motion=open]').waitFor();
  const openingPrimary = application.waitForEvent('window');
  await third.locator('#saved-workspaces a[data-workspace-id=main]').click();
  const restoredPrimary = await openingPrimary;
  await document(restoredPrimary,'甲').waitFor();
  assert.equal(await draft(restoredPrimary).inputValue(),'甲的草稿');

  // System opens can deliver several files before any resulting renderer is ready.
  await openFromSystem(application, files.slice(3), {profile, source: root, cwd: directory});
  while (opened.length < 6) await application.waitForEvent('window');
  const system = await byTitle(opened.slice(4,6));
  assert.ok(system.has('报告 丁') && system.has('报告 戊'));
  await document(restoredPrimary,'甲').waitFor();
  assert.equal(await draft(restoredPrimary).inputValue(),'甲的草稿');
  assert.equal(await application.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().every(window=>!window.isVisible())),true);
  console.log(`PASS 多文档桌面：同名文档多选、独立草稿和恢复，${windows ? 'Windows 单实例' : 'Finder'} 批量打开均在隐藏窗口通过。`);
} finally {
  if (application) {
    await application.evaluate(({BrowserWindow})=>{for(const window of BrowserWindow.getAllWindows())window.destroy();}).catch(()=>{});
    await application.close();
  }
  await rm(directory,{recursive:true,force:true});
}
