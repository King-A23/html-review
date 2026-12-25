// Real interactions around the document bar and the two separate sidebar switches.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {ensureBackup, revealCommand} from './backup-ui.mjs';
import {waitPreviewLayout} from './preview-layout.mjs';

const url = new URL('../index.html', import.meta.url).href;
const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH || undefined});
const temp = await mkdtemp(join(tmpdir(), 'review-redesign-'));
const errors = [];
const page = await browser.newPage({viewport:{width:1512,height:850},reducedMotion:'reduce'});
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(8000);
const byId = id => page.locator('#' + id);
const click = id => byId(id).click();
const frame = page.frameLocator('#preview-frame');
const ready = () => page.locator('#preview-frame[aria-busy=false]').waitFor();
const filename = 'example-2024-' + '数据库原理与应用实验报告'.repeat(8) + '.html';
const source = '<meta charset="UTF-8"><h1>实验报告</h1><p>请引用这一段。</p><img src="missing.png"><div style="height:3000px"></div>';

async function checkBar(width) {
  await page.setViewportSize({width,height:850});
  const compact = width <= 760;
  await page.waitForFunction(compact => Boolean(document.querySelector('#mobile-tools #reading-tools')) === compact, compact);
  // The sidebar can resize on a later observer tick without changing mobile mode.
  await waitPreviewLayout(page);
  const box = await byId('preview-frame').boundingBox();
  assert.equal(box.y, compact ? 56 : 68, 'preview position at ' + width);
  assert.equal(await byId('sidebar-toggle').isVisible(), !compact);
  assert.equal(await byId('settings-button').isVisible(), !compact);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const selector of ['#source-name','#warnings summary','#workflow-details-toggle','#stage-action>button']) {
    const bounds = await page.locator(selector).boundingBox();
    assert(bounds && bounds.x>=0 && bounds.width>0 && bounds.x+ bounds.width<=width && bounds.y>=0 && bounds.y+bounds.height<=box.y,selector+' at '+width);
  }
  for (const [toggle,panel] of [['#warnings summary','.warning-panel'],['#workflow-details-toggle','#workflow-details'],['#backup-menu summary','.backup-panel']]) {
    await page.locator(toggle).click();
    const bounds = await page.locator(panel).boundingBox();
    assert(bounds && bounds.x>=0 && bounds.x+bounds.width<=width && bounds.y+bounds.height<=850,panel+' at '+width);
    if (panel==='.backup-panel') assert.equal(await byId('file-full-name').innerText(),filename);
    assert.deepEqual(await byId('preview-frame').boundingBox(),box);
    await page.keyboard.press('Escape');
    await page.locator(panel).waitFor({state:'hidden'});
    assert(await page.locator(toggle).evaluate(node=>node===document.activeElement));
  }
}

try {
  await page.goto(url);
  await page.evaluate(() => localStorage.setItem('html-review.appearance','invalid-theme'));
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-appearance'),'night');
  await click('settings-button');
  await page.locator('[name=appearance][value=night]').check();
  await page.keyboard.press('Escape');
  await byId('file-input').setInputFiles({name:filename,mimeType:'text/html',buffer:Buffer.from(source)});
  await ready();
  assert(await page.locator('#warnings summary').isVisible());
  assert(await byId('composer-content').isVisible());
  assert(await byId('annotation-search-toggle').isHidden());
  assert(await byId('annotation-filter-trigger').isHidden());
  const editor = byId('comment-input');
  await editor.focus();
  for (let i=1;i<=5;i++) {
    await page.keyboard.insertText('连续输入第' + i + '条');
    if (i%2) await click('save-button');
    else await page.keyboard.press('Control+Enter');
    assert.equal(await page.locator('.annotation-card').count(),i);
    assert(await editor.evaluate(node=>node===document.activeElement && !node.value));
    assert.equal(await byId('composer-toggle').getAttribute('aria-expanded'),'true');
    assert(await byId('annotation-list').evaluate(list=>list.scrollTop+list.clientHeight>=list.scrollHeight-1));
  }
  for (const width of [1512,1280,1024,900,761,760,600,390,320]) await checkBar(width);
  await (await revealCommand(page,'settings-button')).click();
  await page.locator('#settings-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await click('mobile-write');
  await editor.fill('手机连续输入');
  await click('save-button');
  assert(await editor.evaluate(node=>node===document.activeElement && !node.value));
  await click('mobile-reading');
  await checkBar(1280);
  await page.locator('[data-mode=element]').click();
  await frame.locator('p').click();
  await byId('target-preview').waitFor();
  await page.locator('[data-intent=discussion]').click();
  await editor.fill('请确认实验环境。');
  const target = await byId('target-text').textContent();
  const oldHeight = (await byId('annotation-list').boundingBox()).height;
  await click('composer-toggle');
  assert(await byId('composer-content').isHidden());
  assert(await byId('handoff-button').isDisabled());
  assert((await byId('annotation-list').boundingBox()).height>oldHeight+100);
  await click('annotation-search-toggle');
  await byId('annotation-search').fill('连续输入');
  await click('annotation-next');
  await click('annotation-search-toggle');
  await click('sidebar-toggle');
  await click('sidebar-rail-toggle');
  await click('settings-button');
  await page.locator('[name=appearance][value=folio]').check();
  await page.keyboard.press('Escape');
  assert(await byId('composer-content').isHidden());
  await byId('autosave-state').filter({hasText:'已保存'}).waitFor();
  await page.reload();
  await ready();
  assert(await byId('composer-content').isHidden());
  await click('composer-toggle');
  assert.equal(await editor.inputValue(),'请确认实验环境。');
  assert.equal(await byId('target-text').textContent(),target);
  assert.equal(await page.locator('[data-intent=discussion]').getAttribute('aria-pressed'),'true');
  await click('save-button');
  assert.equal(await page.locator('.annotation-card').count(),7);
  assert.equal(await page.locator('[data-mode=element]').getAttribute('aria-pressed'),'true');
  assert(await byId('save-button').isDisabled());
  assert(await byId('target-preview').isHidden());
  await click('composer-toggle');
  await ensureBackup(page);
  const download = page.waitForEvent('download');
  await click('download-button');
  const recipient = await browser.newPage();
  const copy = join(temp,'recipient.review.html');
  await (await download).saveAs(copy);
  await recipient.goto(pathToFileURL(copy).href);
  await recipient.locator('#preview-frame[aria-busy=false]').waitFor({timeout:8000});
  assert.equal(await recipient.locator('html').getAttribute('data-appearance'),'night');
  assert(await recipient.locator('#composer-content').isVisible());
  await recipient.close();
  // Dark chrome must not leak into the slide. A fit-to-window slide should
  // occupy the pane even on first load, before any resize or zoom action.
  const slides = await browser.newPage({viewport:{width:1280,height:850}});
  slides.on('pageerror', error => errors.push(error.message));
  await slides.addInitScript(()=>{ if (window === top) localStorage.setItem('html-review.appearance','night'); });
  await slides.goto(url);
  await slides.locator('#file-input').setInputFiles('examples/presentations/review.pptx');
  await slides.locator('#pptx-preview[aria-busy=false]').waitFor();
  await slides.waitForFunction(()=>document.querySelector('.pptx-canvas').clientWidth>700,null,{timeout:6000});
  assert.equal(await slides.locator('.pptx-canvas').evaluate(el=>getComputedStyle(el).colorScheme),'light');
  for (const width of [1280,390,320]) {
    await slides.setViewportSize({width,height:850});
    const toolbar = await slides.locator('.pptx-toolbar').boundingBox();
    assert(toolbar.y<=52 && toolbar.x+toolbar.width<=width);
    assert((await slides.locator('.pptx-viewport').boundingBox()).height>600);
  }
  await slides.close();
  assert.deepEqual(errors,[]);
  console.log('PASS single bar at nine widths, five consecutive saves, mobile editing, local fold preference, target and draft restoration, independent copy');
} finally {
  await browser.close();
  await rm(temp,{recursive:true,force:true});
}
