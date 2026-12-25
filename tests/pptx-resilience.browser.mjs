import {clickCommand} from './backup-ui.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import JSZip from 'jszip';

const totalPages = 110;
const sample = await readFile(new URL('../examples/presentations/review.pptx', import.meta.url));
const fixture = (name, buffer) => ({name, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer});

async function largePresentation() {
  const archive = await JSZip.loadAsync(sample);
  const presentation = await archive.file('ppt/presentation.xml').async('string');
  const relations = await archive.file('ppt/_rels/presentation.xml.rels').async('string');
  const types = await archive.file('[Content_Types].xml').async('string');
  const slide = await archive.file('ppt/slides/slide6.xml').async('string');
  const slideRelationships = await archive.file('ppt/slides/_rels/slide6.xml.rels').async('string');
  const pages = Array.from({length: totalPages - 6}, (_, i) => i + 7);
  const slideType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide';
  archive.file('ppt/presentation.xml', presentation.replace('</p:sldIdLst>', pages.map(i =>
    '<p:sldId id="' + (300 + i) + '" r:id="rIdLarge' + i + '"/>').join('') + '</p:sldIdLst>'));
  archive.file('ppt/_rels/presentation.xml.rels', relations.replace('</Relationships>', pages.map(i =>
    '<Relationship Id="rIdLarge' + i + '" Type="' + slideType + '" Target="slides/slide' + i + '.xml"/>').join('') + '</Relationships>'));
  archive.file('[Content_Types].xml', types.replace('</Types>', pages.map(i =>
    '<Override PartName="/ppt/slides/slide' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>').join('') + '</Types>'));
  for (const i of pages) {
    archive.file('ppt/slides/slide' + i + '.xml', slide.replace('先完成小范围试点。', '长文稿验证页 ' + i));
    archive.file('ppt/slides/_rels/slide' + i + '.xml.rels', slideRelationships);
  }
  return archive.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'});
}

const browser = await chromium.launch({headless: true});
try {
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(new URL('../index.html', import.meta.url).href);
  const choose = file => page.locator('#file-input').setInputFiles(file);
  const status = page.locator('#status');
  const preview = page.locator('#pptx-preview');
  const draft = page.locator('#comment-input');

  await choose(fixture('演示.pptx', sample));
  await preview.locator('[data-hr-pptx-slide]').waitFor();
  await page.locator('[data-mode=browse]').click();
  await draft.fill('保存的幻灯片意见');
  await page.locator('#save-button').click();
  await draft.fill('保留尚未提交的草稿');

  const encrypted = Buffer.from(sample);
  const central = encrypted.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));
  assert(central > 0, 'ZIP fixture has a central directory');
  encrypted.writeUInt16LE(encrypted.readUInt16LE(central + 8) | 1, central + 8);
  const incomplete = await JSZip.loadAsync(sample);
  incomplete.remove('ppt/presentation.xml');
  const cases = [
    ['加密.pptx', encrypted, /损坏|受保护|加密/],
    ['压缩结构截断.pptx', sample.subarray(0, 50), /损坏|ZIP|压缩/],
    ['缺少演示入口.pptx', await incomplete.generateAsync({type: 'nodebuffer'}), /结构|损坏|缺少/],
  ];
  for (const [name, bytes, message] of cases) {
    await choose(fixture(name, bytes));
    await status.filter({hasText: message}).waitFor();
    assert.equal(await draft.inputValue(), '保留尚未提交的草稿');
    assert.match(await page.locator('#annotation-list').textContent(), /保存的幻灯片意见/);
    assert.equal(await preview.locator('[data-hr-pptx-slide]').count(), 1);
  }
  await page.evaluate(() => {
    window.showOpenFilePicker = () => new Promise(resolve => {window.settleLatePptxPicker = resolve;});
  });
  await clickCommand(page, 'open-button');
  await page.locator('#cancel-conversion').filter({hasText:'取消选择'}).click();
  await status.filter({hasText:'已取消选择'}).waitFor({state:'attached'});
  await page.evaluate(() => window.settleLatePptxPicker([]));
  assert.equal(await draft.inputValue(), '保留尚未提交的草稿');
  assert.match(await page.locator('#annotation-list').textContent(), /保存的幻灯片意见/);

  await choose(fixture('长文稿.pptx', await largePresentation()));
  await page.locator('#page-select option[value="110"]').waitFor({state: 'attached'});
  await page.locator('#pptx-preview[aria-busy=false]').waitFor();
  await page.locator('[data-mode=page]').click();
  for (const index of [110,109,108,110]) {
    await page.locator('#page-select-trigger').click();
    await page.getByRole('option', {name: new RegExp('^' + index + ' ·')}).click();
    await preview.getByText('长文稿验证页 ' + index, {exact: true}).waitFor();
    assert.equal(await preview.locator('[data-hr-pptx-slide]').count(), 1);
  }
  assert.deepEqual(pageErrors, []);
  console.log('PPTX: invalid/encrypted package errors preserve review and draft; cancelled picker ignores late completion; 110-slide deck flips without accumulating slide DOM.');
} finally {
  await browser.close();
  console.log('PROCESS_CLEANUP_COMPLETE');
}
