import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {ensureBackup} from './backup-ui.mjs';
import {waitPreviewLayout} from './preview-layout.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const appUrl = pathToFileURL(path.join(root, 'index.html')).href;
const output = path.join(root, 'output/playwright/appearance');
const themes = ['night', 'swiss', 'folio', 'atelier', 'proof', 'cut', 'mist'];
const source = path.join(root, 'examples/pages.html');
const pageErrors = [];
const externalRequests = [];
const checks = [];
const screenshots = process.env.APPEARANCE_SCREENSHOTS === '1';

await mkdir(output, {recursive: true});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_PATH ? {executablePath: process.env.BROWSER_PATH} : {})
});
let exportDir;

async function openPage(options = {}) {
  const context = await browser.newContext({
    viewport: {width: 1440, height: 960},
    reducedMotion: 'reduce',
    ...options
  });
  context.setDefaultTimeout(10000);
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    if (/^https?:/i.test(request.url())) externalRequests.push(request.url());
  });
  await page.goto(appUrl);
  await page.waitForFunction(() => !document.querySelector('#open-button').disabled);
  return {context, page};
}

function radio(page, theme) {
  return page.locator(`input[type=radio][name=appearance][value="${theme}"]`);
}

async function appearanceSettings(page) {
  const settings = page.locator('#settings-dialog');
  await page.locator('#settings-button').click();
  await settings.waitFor();
  const link = settings.locator('[data-settings-page=appearance]').first();
  if (await link.isVisible()) await link.click();
  await radio(page, 'swiss').waitFor();
  return settings;
}

async function assertTheme(page, theme) {
  await page.waitForFunction(value => document.documentElement.dataset.appearance === value, theme);
  assert.equal(await page.locator('input[name=appearance]:checked').count(), 1);
  assert(await radio(page, theme).isChecked());
}

async function choose(page, theme) {
  await radio(page, theme).click();
  await assertTheme(page, theme);
}

async function close(page, dialog) {
  await page.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
}

async function screenshot(page, filename) {
  if (screenshots) await page.screenshot({animations: 'disabled', path: path.join(output, filename + '.png')});
}

async function captureSourceStyles(page) {
  return page.frameLocator('#preview-frame').locator('#page-read h2').evaluate(node => {
    const heading = getComputedStyle(node);
    const body = getComputedStyle(document.body);
    return {
      headingText: node.textContent, headingColor: heading.color, headingFont: heading.fontFamily,
      headingWeight: heading.fontWeight, bodyBackground: body.backgroundColor, bodyColor: body.color,
      renderedAppearance: document.documentElement.dataset.appearance ?? null
    };
  });
}

async function readyDocument(page) {
  await page.locator('#preview-frame[aria-busy=false]').waitFor({state: 'visible'});
  await waitPreviewLayout(page);
}

async function save(page, comment) {
  await page.locator('#comment-input').fill(comment);
  await page.locator('#save-button').click();
}

async function assertFits(page, selector, width) {
  const element = page.locator(selector);
  const box = await element.boundingBox();
  assert(box && box.x >= -1 && box.x + box.width <= width + 1, `${selector} fits ${width}px`);
  assert(await element.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
    `${selector} does not need horizontal scrolling at ${width}px`);
}

async function assertPrimaryContrast(page, selector = '#open-button') {
  const ratio = await page.locator(selector).evaluate(node => {
    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    function luminance(color) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      const linearize = component => {
        const srgb = component / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
    }
    const style = getComputedStyle(node);
    // Check the solid fallback and all opaque gradient stops in each theme.
    const backgrounds = [style.backgroundColor, ...(style.backgroundImage.match(/rgb\([^)]+\)/g) ?? [])];
    const ink = luminance(style.color);
    return Math.min(...backgrounds.map(color => {
      const paper = luminance(color);
      return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
    }));
  });
  assert(ratio >= 4.5, `${selector} text contrast must reach 4.5:1 (got ${ratio.toFixed(2)})`);
  return ratio.toFixed(2);
}

async function checkRecoveryBanner() {
  const {page, context} = await openPage();
  try {
    const name = 'report-' + 'long-file-name-'.repeat(12) + '.html';
    const draft = '核对恢复后的批注草稿';
    await page.locator('#file-input').setInputFiles({name, mimeType: 'text/html', buffer: await readFile(source)});
    await readyDocument(page);
    await page.locator('#comment-input').fill(draft);
    await page.locator('#autosave-state[data-phase=saved]').waitFor();
    // Simulate a new launch with saved local data but no tab-specific resume key.
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    const action = page.locator('#recover-session');
    await page.locator('#recover-session:enabled').waitFor();
    assert.equal(await page.locator('#recovery-description bdi').textContent(), name);
    const contrast = {};
    for (const theme of themes) {
      const settings = await appearanceSettings(page);
      await choose(page, theme);
      await close(page, settings);
      await page.mouse.move(1, 1);
      const normal = await assertPrimaryContrast(page, '#recover-session');
      await action.hover();
      const hover = await assertPrimaryContrast(page, '#recover-session');
      await page.mouse.move(1, 1);
      await page.locator('#discard-session').focus();
      await page.keyboard.press('Shift+Tab');
      assert(await action.evaluate(node => node.matches(':focus-visible') && getComputedStyle(node).outlineStyle !== 'none'));
      const focus = await assertPrimaryContrast(page, '#recover-session');
      contrast[theme] = {normal, hover, focus};
    }
    await page.setViewportSize({width: 320, height: 640});
    for (const selector of ['#recovery-banner', '#recover-session', '#discard-session']) await assertFits(page, selector, 320);
    await page.setViewportSize({width: 1440, height: 960});
    await action.press('Enter');
    await readyDocument(page);
    assert.equal(await page.locator('#comment-input').inputValue(), draft);
    checks.push({name: 'Recovery stays legible in all themes and restores the saved draft by keyboard', contrast});
  } finally {
    await context.close();
  }
}

try {
  await checkRecoveryBanner();
  const {page, context} = await openPage();
  const palette = new Set();
  const covers = new Set();
  const contrast = {};
  await assertTheme(page, 'night');
  const keyboardSettings = await appearanceSettings(page);
  for (const [index, theme] of themes.entries()) {
    await radio(page, theme).press('ArrowRight');
    await assertTheme(page, themes[(index + 1) % themes.length]);
  }
  await close(page, keyboardSettings);
  for (const theme of themes) {
    const settings = await appearanceSettings(page);
    await choose(page, theme);
    const thumbnails = await settings.locator('.appearance-choice .sample-page').evaluateAll(images => {
      const sources = images.map(image => getComputedStyle(image).backgroundImage);
      return {unique: new Set(sources).size, embedded: sources.every(s => s.startsWith('url("data:image/webp;'))};
    });
    assert.deepEqual(thumbnails, {unique: themes.length, embedded: true}, 'Every cover has its own thumbnail while ' + theme + ' is active');
    await screenshot(page, theme + '-settings');
    await close(page, settings);
    assert(await page.locator('#settings-button').evaluate(node => node === document.activeElement),
      'Closing appearance settings returns focus to its trigger');
    const background = await page.locator('.app-header').evaluate(node => getComputedStyle(node).backgroundColor);
    palette.add(background);
    const cover = await page.locator('.welcome').evaluate(node => getComputedStyle(node).backgroundImage);
    assert.match(cover, /gradient\(/);
    covers.add(cover);
    const wordmark = await page.locator('.brand strong').evaluate(node => {
      const style = getComputedStyle(node);
      return {family: style.fontFamily, spacing: parseFloat(style.letterSpacing) / parseFloat(style.fontSize)};
    });
    assert.match(wordmark.family, /system-ui/);
    assert(wordmark.spacing >= -.03, 'Brand lettering has room between adjacent strokes');
    contrast[theme] = await assertPrimaryContrast(page);
    await screenshot(page, theme + '-welcome');
  }
  assert.equal(covers.size, themes.length);
  assert.equal(palette.size, themes.length, 'Each theme visibly styles the application header');
  await page.reload();
  await assertTheme(page, themes.at(-1));
  const secondWindow = await context.newPage();
  await secondWindow.goto(appUrl);
  await assertTheme(secondWindow, themes.at(-1));
  const secondSettings = await appearanceSettings(secondWindow);
  await choose(secondWindow, 'atelier');
  await assertTheme(page, 'atelier');
  await close(secondWindow, secondSettings);
  await secondWindow.close();
  checks.push({name: 'All seven themes switch using the keyboard, persist after reload, and sync across tabs', contrast});

  await page.locator('#file-input').setInputFiles(source);
  await readyDocument(page);
  const originalStyles = await captureSourceStyles(page);
  assert.equal(originalStyles.bodyBackground, 'rgb(233, 236, 227)');
  assert.equal(originalStyles.renderedAppearance, null);
  await save(page, '把“具体的反馈”后一句改成可执行的修改建议。');
  await page.locator('[data-mode=element]').click();
  await waitPreviewLayout(page);
  await page.frameLocator('#preview-frame').locator('#page-read blockquote').click();
  await page.locator('#target-text').filter({hasText: '把建议，放回它发生的地方。'}).waitFor();
  await save(page, '这句适合保留为本节引文。');
  await page.locator('[data-mode=browse]').click();
  await page.locator('#autosave-state').filter({hasText: '本机已保存'}).waitFor();
  assert.equal(await page.locator('.annotation-card').count(), 2);
  for (const theme of themes) {
    const settings = await appearanceSettings(page);
    await choose(page, theme);
    await close(page, settings);
    assert.deepEqual(await captureSourceStyles(page), originalStyles, `${theme} leaves document styles intact`);
    assert.equal(await page.locator('.annotation-card').count(), 2);
    await screenshot(page, theme + '-workspace');
    await page.locator('#handoff-button').click();
    const handoff = page.locator('#agent-task-dialog');
    await handoff.waitFor();
    await screenshot(page, theme + '-handoff');
    await close(page, handoff);
  }
  await page.locator('#comment-input').fill('保留正在写的草稿。');
  const settings = await appearanceSettings(page);
  await choose(page, 'folio');
  await close(page, settings);
  assert.equal(await page.locator('#comment-input').inputValue(), '保留正在写的草稿。');
  await page.locator('#comment-input').fill('');
  checks.push('Appearance is isolated from the preview document and annotation records');
  const downloaded = page.waitForEvent('download');
  await ensureBackup(page);
  await page.locator('#download-button').click();
  const download = await downloaded;
  assert.equal(await download.failure(), null);
  exportDir = await mkdtemp(path.join(os.tmpdir(), 'html-review-appearance-'));
  const copy = path.join(exportDir, 'recipient.review.html');
  await download.saveAs(copy);
  const html = await readFile(copy, 'utf8');
  assert.doesNotMatch(html.match(/<html\b[^>]*>/i)?.[0] ?? '', /data-appearance=["'](?:swiss|folio|atelier|proof|night|cut|mist)["']/i);
  const recipient = await browser.newContext();
  const reopened = await recipient.newPage();
  await reopened.goto(pathToFileURL(copy).href);
  await readyDocument(reopened);
  await assertTheme(reopened, 'night');
  assert.deepEqual(await captureSourceStyles(reopened), originalStyles);
  assert.equal(await reopened.locator('.annotation-card').count(), 2);
  await recipient.close();
  await context.close();
  checks.push('Reopened workspace contains the original document and both annotations without the sender appearance');

  const mobile = await openPage({viewport: {width: 320, height: 640}, hasTouch: true, isMobile: true});
  for (const theme of themes) {
    const settings = await appearanceSettings(mobile.page);
    await choose(mobile.page, theme);
    await assertFits(mobile.page, '#settings-dialog', 320);
    assert.equal(await mobile.page.locator('html').evaluate(node => node.scrollWidth), 320);
    if (theme === 'atelier') await screenshot(mobile.page, 'atelier-settings-mobile');
    await close(mobile.page, settings);
    await screenshot(mobile.page, theme + '-welcome-mobile');
  }
  await mobile.page.locator('#file-input').setInputFiles(source);
  await readyDocument(mobile.page);
  await mobile.page.locator('#mobile-write').tap();
  await assertFits(mobile.page, '#review-sidebar', 320);
  await mobile.page.locator('#autosave-state').filter({hasText: '本机已保存'}).waitFor();
  await screenshot(mobile.page, 'mist-workspace-mobile');
  await mobile.context.close();
  checks.push('All theme controls fit at 320px and the mobile annotation panel opens');
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  await writeFile(path.join(output, 'verification.json'),
    JSON.stringify({status: 'PASS', browser: browser.version(), checks, pageErrors, externalRequests}, null, 2));
  console.log(`PASS appearance across ${themes.length} themes in Chromium ${browser.version()}`);
} catch (error) {
  await writeFile(path.join(output, 'verification.json'),
    JSON.stringify({status: 'FAIL', error: error.message, checks, pageErrors, externalRequests}, null, 2));
  throw error;
} finally {
  await browser.close();
  if (exportDir) await rm(exportDir, {recursive: true, force: true});
  console.log('PROCESS_CLEANUP_COMPLETE');
}
