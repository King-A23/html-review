import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {chromium} from 'playwright';
import {openAnnotationData} from './backup-ui.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = name => path.join(root, 'examples/presentations', name + '.pptx');
const browser = await chromium.launch({headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  await page.addInitScript(() => { window.showOpenFilePicker = undefined; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(10000);
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  await page.locator('#file-input').setInputFiles(fixture('review'));
  const preview = page.locator('#pptx-preview');
  const waitReady = () => page.locator('#pptx-preview[aria-busy=false]:visible').waitFor();
  await waitReady();

  await page.locator('#document-nav-button').click();
  await page.locator('#document-search').fill('华东 · 第三季度');
  await page.locator('#document-search-results button').filter({hasText:'180'}).click();
  await preview.locator('.pptx-surface [data-hr-pptx-chart-hit]').first().waitFor();
  assert.equal(await preview.locator('.pptx-page-number').inputValue(), '3');

  await preview.getByRole('button', {name: '幻灯片', exact: true}).click();
  await preview.locator('.pptx-thumbnail-preview [data-hr-pptx-slide]').first().waitFor();
  await preview.getByRole('button', {name: '2 · 资源计划'}).click();
  await preview.locator('.pptx-surface td').filter({hasText: /^150$/}).waitFor();
  await preview.getByRole('button', {name: '幻灯片', exact: true}).click();
  await page.locator('[data-mode=element]').click();

  const getData = async () => {
    await openAnnotationData(page);
    const data = JSON.parse(await page.locator('#data-preview').textContent());
    await page.getByRole('button', {name: '关闭批注数据'}).click();
    await page.locator('#data-dialog').waitFor({state: 'hidden'});
    return data;
  };
  const save = async description => {
    await page.locator('#comment-input').fill(description);
    await page.locator('#save-button').click();
    return (await getData()).annotations.at(-1).target;
  };
  const show = async number => {
    const field = preview.getByRole('spinbutton', {name: '幻灯片页码'});
    await field.fill(String(number));
    await field.press('Enter');
    await field.blur();
  };

  await preview.locator('.pptx-surface td').filter({hasText: /^150$/}).click();
  await page.locator('#target-text').filter({hasText: /^150$/}).waitFor();
  const cell = await save('核对华东第二季度');
  assert.equal(cell.pptx.sub.type, 'cell');

  await show(3);
  const chart = preview.locator('.pptx-surface [data-hr-pptx-chart-hit]');
  await chart.first().waitFor();
  let chartTarget;
  for (let index = 0; index < await chart.count(); index++) {
    const mark = chart.nth(index);
    if (!(await mark.getAttribute('data-hr-pptx-object')).includes(':point:')) continue;
    const box = await mark.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    if ((await page.locator('#target-text').textContent())?.includes('180')) {
      chartTarget = await save('核对华东第三季度');
      break;
    }
  }
  assert.equal(chartTarget?.pptx.sub.type, 'chart-point');
  const chartPoint = chart.first();
  const chartBounds = await chartPoint.boundingBox();
  await page.mouse.click(chartBounds.x + chartBounds.width / 2, chartBounds.y + chartBounds.height / 2);
  await page.locator('#parent-target').click();
  await page.locator('#target-text').filter({hasText: /^华东$|^华南$/}).waitFor();


  await show(4);
  const picture = preview.locator('.pptx-surface [data-hr-pptx-object]').filter({has: page.locator('image, img')});
  await picture.first().waitFor();
  await picture.first().click();
  const selectedPicture = await save('替换方案图片');
  assert.equal(selectedPicture.pptx.object.type, 'picture');
  assert.match(selectedPicture.pptx.object.preview, /^data:image\/png;base64,/);

  await preview.locator('.pptx-surface').getByText('评估', {exact: true}).click();
  const grouped = await save('修改组合内评估形状');
  assert(grouped.pptx.object.path.length >= 3);

  const connector = preview.locator('.pptx-surface [data-hr-pptx-object="slide:4/8"]');
  const midpoint = await connector.locator('.pptx-connector-hit').evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return {x: point.x, y: point.y};
  });
  await page.mouse.click(midpoint.x, midpoint.y);
  assert.equal((await save('调整组合连接线')).pptx.object.type, 'connector');

  await page.locator('#document-nav-button').click();
  await page.locator('#document-search').fill('先进行渠道调研');
  await page.locator('#document-search-results button').click();
  await page.locator('#document-nav-dialog').waitFor({state: 'hidden'});
  await preview.locator('.pptx-surface').getByText('先进行渠道调研。', {exact: true}).waitFor();
  await show(4);
  await picture.first().waitFor();

  await page.locator('[data-mode=region]').click();
  const canvas = await preview.locator('.pptx-canvas').boundingBox();
  await page.mouse.move(canvas.x + 12, canvas.y + 14);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 147, canvas.y + 97, {steps: 6});
  await page.mouse.up();
  const region = await save('检查左上区域');
  assert.equal(region.kind, 'region');
  assert(region.pptx.rect.every(value => value >= 0 && value <= 1));

  const before = await getData();
  const result = {format: 'html-review-results', schemaVersion: 1, batchId: 'pptx-object-review', results: before.annotations.slice(0, 3).map(annotation => ({
    id: annotation.id, revision: annotation.revision, annotationUpdatedAt: annotation.updatedAt, status: 'resolved', summary: '已修改'
  }))};
  await page.locator('#results-input').setInputFiles({name: 'review.review-results.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(result))});
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#reload-preview').click();
  await (await chooser).setFiles({name: 'review.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: await readFile(fixture('returned'))});
  await waitReady();

  for (const [comment, changed, image] of [
    ['核对华东第二季度', '165', false],
    ['核对华东第三季度', '195', false],
    ['替换方案图片', null, true]
  ]) {
    const annotation = page.locator('.annotation-card').filter({hasText: comment});
    await annotation.locator('[data-action=select]').click();
    if (image) {
      const previous = page.locator('#location-original img');
      const current = page.locator('#location-candidates img');
      await current.waitFor();
      assert.notEqual(await previous.getAttribute('src'), await current.getAttribute('src'));
    } else {
      await page.locator('#location-candidates').filter({hasText: changed}).waitFor();
    }
    await page.locator('[data-close="location-dialog"]').click();
  }
  assert.deepEqual(errors, []);
  console.log('PASS PPTX thumbnails, object selection, nested groups, normalized regions and returned table, chart and picture comparisons');
} finally {
  await browser.close();
}
