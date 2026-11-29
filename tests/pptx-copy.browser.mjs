import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {chromium} from 'playwright';
import {ensureBackup} from './backup-ui.mjs';

const root = new URL('../', import.meta.url);
const tool = new URL('index.html', root).href;
const original = new URL('examples/presentations/review.pptx', root);
const returned = new URL('examples/presentations/returned.pptx', root);
const directory = await mkdtemp(join(tmpdir(), 'pptx-offline-copy-'));
const opinion = '恢复后核对验收标准。';
let browser;
try {
  browser = await chromium.launch({headless: true});
  const context = await browser.newContext({acceptDownloads: true, offline: true});
  const errors = [];
  async function open(url = tool) {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(url);
    return page;
  }
  async function importFile(page, path) {
    await page.locator('#file-input').setInputFiles(path);
  }
  async function download(page, format, name) {
    await ensureBackup(page);
    await page.locator('#export-format').selectOption(format);
    await ensureBackup(page);
    const event = page.waitForEvent('download');
    await page.locator('#download-button').click();
    const path = join(directory, name);
    await (await event).saveAs(path);
    return path;
  }
  async function checkOriginalNote(page) {
    await page.locator('#pptx-preview[aria-busy=false]:visible').waitFor();
    await page.locator('.annotation-comment').getByText(opinion, {exact: true}).waitFor();
    assert.equal(await page.locator('#annotation-count').textContent(), '1');
  }
  const first = await open();
  await importFile(first, original.pathname);
  await first.locator('#pptx-preview[aria-busy=false]:visible').waitFor();
  await first.locator('[data-mode=page]').click();
  await first.locator('#page-select').selectOption('6');
  await first.locator('#comment-input').fill(opinion);
  await first.locator('#save-button').click();
  await checkOriginalNote(first);

  const light = await download(first, 'annotations', 'slides.review.json');
  const full = await download(first, 'gzip', 'slides.review.html.gz');
  const data = JSON.parse(await readFile(light, 'utf8'));
  assert.equal(data.schemaVersion, 4);
  assert.equal(data.source.base64, undefined);
  assert.equal(data.annotations[0].target.pptx.slide.index, 6);

  const paired = await open();
  await importFile(paired, light);
  await paired.locator('#pair-source').waitFor();
  await importFile(paired, returned.pathname);
  await paired.locator('#status').filter({hasText: /不匹配|不一致/}).waitFor();
  assert(await paired.locator('#pair-source').isVisible());
  await importFile(paired, original.pathname);
  await checkOriginalNote(paired);
  assert(await paired.locator('#pair-source').isHidden());
  const reexport = JSON.parse(await readFile(await download(paired, 'annotations', 'paired.review.json'), 'utf8'));
  assert.deepEqual(reexport.annotations, data.annotations);

  const offline = join(directory, 'reopened.review.html');
  await writeFile(offline, gunzipSync(await readFile(full)));
  const copied = await open(pathToFileURL(offline).href);
  await checkOriginalNote(copied);
  await copied.locator('[data-mode=browse]').click();
  await copied.locator('#comment-input').fill('解压后继续批注');
  await copied.locator('#save-button').click();
  assert.equal(await copied.locator('#annotation-count').textContent(), '2');
  assert.deepEqual(errors, []);
  console.log('PPTX lightweight JSON pairs against matching source and offline gzip copy continues editing.');
} finally {
  await browser?.close();
  await rm(directory, {recursive: true, force: true});
  console.log('PROCESS_CLEANUP_COMPLETE');
}
