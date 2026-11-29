import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import JSZip from 'jszip';
import {ensureBackup, openAnnotationData} from './backup-ui.mjs';
import {createDocxFixture} from './docx-fixtures.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'html-review-promote-'));
const appUrl = new URL('../index.html', import.meta.url).href;
const source = path.join(directory, '方案.html');
const original = '先邀请三位用户试用。';
const revised = '首轮先邀请五位已报名用户试用。';
const chosen = '方案二：邀请五位已报名用户。';
const responseText = '方案一：维持三位用户。\n' + chosen;
const finalRequest = '采用方案二，把试用人数改为五位，并优先邀请已经报名的用户。';
const documentWith = sentence => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><h1>试点计划</h1><p id="proposal">请先阅读安排。${sentence}试用结束后收集反馈。</p></html>`;
const errors = [];
let browser;

async function data(page) {
  await openAnnotationData(page);
  const record = JSON.parse(await page.locator('#data-preview').textContent());
  await page.getByRole('button', {name: '关闭批注数据'}).click();
  await page.locator('#data-dialog').waitFor({state: 'hidden'});
  return record;
}

async function result(page, annotation, status, summary, extra = {}) {
  const batchId = randomUUID();
  const patch = {
    format: 'html-review-results',
    schemaVersion: 1,
    batchId,
    results: [{
      id: annotation.id,
      revision: annotation.revision,
      annotationUpdatedAt: annotation.updatedAt,
      status,
      summary,
      by: 'agent',
      ...extra
    }]
  };
  await page.locator('#results-input').setInputFiles({
    name: '方案.review-results.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(patch))
  });
  await page.waitForFunction(() => !document.getElementById('open-button').disabled);
  return batchId;
}

async function reload(page, filename) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#reload-preview').click();
  await (await chooser).setFiles(filename);
  await page.waitForFunction(() => !document.getElementById('open-button').disabled);
}

async function download(page, button, filename) {
  const pending = page.waitForEvent('download');
  await page.locator(button).click();
  const destination = path.join(directory, filename);
  await (await pending).saveAs(destination);
  return destination;
}

async function selectText(locator, fragment, notify = false) {
  await locator.evaluate((element, {fragment, notify}) => {
    const text = element.firstChild;
    const start = text.data.indexOf(fragment);
    if (start < 0) throw Error('Missing selection fragment');
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + fragment.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    if (notify) element.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
  }, {fragment, notify});
}

async function chooseHtmlText(page) {
  const paragraph = page.frameLocator('#preview-frame').locator('#proposal');
  await paragraph.waitFor();
  await page.locator('[data-mode=text]').click();
  await selectText(paragraph, original, true);
  await page.locator('#target-text').filter({hasText: original}).waitFor();
  return paragraph;
}

async function chooseDocxParagraph(page) {
  const paragraph = page.frameLocator('#preview-frame').locator('p').filter({hasText: /^重复段落 Duplicate paragraph$/}).nth(1);
  await paragraph.waitFor();
  await page.locator('[data-mode=element]').click();
  await paragraph.click();
  await page.locator('#target-text').filter({hasText: '重复段落 Duplicate paragraph'}).waitFor();
}

async function choosePdfRegion(page) {
  const rendered = page.locator('.pdf-page[data-page-number="1"][data-rendered="true"]');
  await rendered.waitFor();
  await page.locator('[data-mode=element]').click();
  const box = await rendered.boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + 85);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 160, {steps: 8});
  await page.mouse.up();
  await page.locator('#target-kind').filter({hasText: '区域'}).waitFor();
}

async function choosePptxCell(page) {
  const preview = page.locator('#pptx-preview');
  await preview.locator('.pptx-surface').waitFor();
  const field = preview.getByRole('spinbutton', {name: '幻灯片页码'});
  await field.fill('2');
  await field.press('Enter');
  await field.blur();
  await page.locator('[data-mode=element]').click();
  await preview.locator('.pptx-surface td').filter({hasText: /^150$/}).click();
  await page.locator('#target-text').filter({hasText: /^150$/}).waitFor();
}

async function answeredDiscussion(filename, chooseTarget = chooseHtmlText) {
  const page = await browser.newPage({
    viewport: {width: 1440, height: 1000},
    acceptDownloads: true,
    reducedMotion: 'reduce'
  });
  await page.addInitScript(() => { window.showOpenFilePicker = undefined; });
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(appUrl);
  await page.waitForFunction(() => !document.getElementById('open-button').disabled);
  await page.locator('#file-input').setInputFiles(filename);
  const paragraph = await chooseTarget(page);
  await page.locator('[data-intent=discussion]').click();
  await page.locator('#comment-input').fill('试用人数和人选怎么安排更合适？');
  await page.locator('#save-button').click();

  const question = (await data(page)).annotations[0];
  const replyId = await result(page, question, 'replied', responseText);
  await page.locator('#workflow-primary').filter({hasText: '查看讨论回复'}).click();
  const card = page.locator(`[data-annotation-id="${question.id}"]`);
  const reply = card.locator('.discussion-reply').filter({hasText: chosen});
  await reply.waitFor();
  return {page, card, reply, question, replyId, paragraph};
}

async function clickPromote(card, reply) {
  if (!await reply.isVisible()) await card.locator('[data-action=details]').click();
  await reply.locator('[data-action=promote-reply]').click();
}

try {
  browser = await chromium.launch({headless: true});
  await writeFile(source, documentWith(original));
  const {page, card, reply, replyId, question, paragraph} = await answeredDiscussion(source);
  const promote = reply.locator('[data-action=promote-reply]');
  const promotion = page.locator('#promotion-dialog');
  const comment = page.locator('#promotion-comment');
  const save = page.locator('#promotion-save');
  const answered = (await data(page)).annotations[0];
  assert.equal(answered.replies[0].id, replyId);

  await promote.click();
  await promotion.waitFor();
  assert.equal(await comment.inputValue(), responseText);
  await comment.fill('未保存的要求');
  await page.keyboard.press('Escape');
  await promotion.waitFor({state: 'hidden'});
  assert.deepEqual((await data(page)).annotations, [answered]);

  await selectText(reply.locator('p'), chosen);
  await promote.click();
  await promotion.waitFor();
  assert.equal(await comment.inputValue(), chosen);
  await comment.fill('   ');
  assert(await save.isDisabled());
  await comment.fill(finalRequest);
  await page.setViewportSize({width: 390, height: 780});
  assert(await promotion.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await save.click();
  await page.setViewportSize({width: 1440, height: 1000});
  await promotion.waitFor({state: 'hidden'});

  const saved = (await data(page)).annotations;
  assert.equal(saved.length, 2);
  const request = saved.find(item => item.discussionSource?.annotationId === question.id);
  assert(request, 'The discussion has a separate linked change request');
  assert.notEqual(request.id, question.id);
  assert.equal(request.intent ?? 'change', 'change');
  assert.equal(request.status, 'open');
  assert.equal(request.comment, finalRequest);
  assert.deepEqual(request.discussionSource, {annotationId: question.id, replyId});
  assert.deepEqual(request.target, answered.target);
  assert.deepEqual(request.view, answered.view);
  assert.deepEqual(saved.find(item => item.id === question.id), answered);
  assert.match(await paragraph.textContent(), new RegExp(original));

  await page.locator('#undo-button').click();
  assert.deepEqual((await data(page)).annotations, [answered]);
  await page.locator('#redo-button').click();
  assert.deepEqual((await data(page)).annotations, saved);

  await clickPromote(card, reply);
  await promotion.waitFor();
  await comment.fill(finalRequest);
  // An identical confirmed request may be blocked inline or lead to the
  // existing request. In both cases the workspace retains exactly one copy.
  if (await save.isEnabled()) await save.click();
  if (await promotion.isVisible()) await page.keyboard.press('Escape');
  await promotion.waitFor({state: 'hidden'});
  assert.deepEqual((await data(page)).annotations, saved);

  await page.locator('#handoff-button').click();
  const archive = await JSZip.loadAsync(await readFile(await download(page, '#handoff-export-package', '方案.agent-handoff.zip')));
  const handoff = JSON.parse(await archive.file('review/annotations.json').async('string'));
  assert.equal(handoff.annotations.find(item => item.id === request.id).comment, finalRequest);
  assert.equal(handoff.annotations.find(item => item.id === request.id).taskState, 'new');
  assert.equal(handoff.annotations.find(item => item.id === question.id).taskState, 'completed');
  assert.deepEqual(handoff.annotations.find(item => item.id === request.id).discussionSource, request.discussionSource);
  await page.keyboard.press('Escape');
  await page.locator('#agent-task-dialog').waitFor({state: 'hidden'});

  await result(page, request, 'resolved', '已按所选方案修改。', {replacementText: revised});
  await page.locator('#result-review-reload').waitFor();
  await writeFile(source, documentWith(revised));
  await reload(page, source);
  await paragraph.filter({hasText: revised}).waitFor();
  await page.locator('#result-review-start').click();
  await page.locator('#location-dialog').waitFor();
  assert.equal(await page.locator('#location-original').textContent(), original);
  await page.locator('[data-candidate-copy="0"]').filter({hasText: revised}).waitFor();
  assert.equal(await page.locator('[data-candidate-copy="0"]').textContent(), revised);
  await page.locator('#review-current-document').click();
  await page.locator('#location-dialog').waitFor({state: 'hidden'});
  assert.match(await paragraph.textContent(), new RegExp(revised));
  await page.keyboard.press('Escape');
  await ensureBackup(page);
  await page.locator('#export-format').selectOption('html');
  const copy = await download(page, '#download-button', '方案.review.html');
  const restored = await browser.newPage({reducedMotion: 'reduce'});
  restored.setDefaultTimeout(9000);
  await restored.goto(pathToFileURL(copy).href);
  await restored.frameLocator('#preview-frame').locator('#proposal').waitFor();
  const snapshot = (await data(restored)).annotations;
  assert.deepEqual(snapshot.find(item => item.id === question.id), answered);
  const completed = snapshot.find(item => item.id === request.id);
  assert.equal(completed.status, 'resolved');
  assert.deepEqual(completed.discussionSource, request.discussionSource);
  assert.deepEqual(completed.target, request.target);
  const moved = path.join(directory, '移动过的方案.html');
  await writeFile(moved, documentWith(original));
  const changed = await answeredDiscussion(moved);
  const wrapped = documentWith(original)
    .replace('<p id="proposal">', '<aside>新加内容</aside><main><p id="proposal">')
    .replace('</p>', '</p></main>');
  await writeFile(moved, wrapped);
  await reload(changed.page, moved);
  await changed.page.frameLocator('#preview-frame').locator('main #proposal').waitFor();
  await clickPromote(changed.card, changed.reply);
  await changed.page.locator('#promotion-dialog').waitFor();
  const choices = changed.page.locator('#promotion-candidates');
  const candidate = choices.getByRole('radio').first();
  await candidate.waitFor();
  const driftSave = changed.page.locator('#promotion-save');
  assert(await driftSave.isDisabled(), 'A moved target requires an explicit choice');
  await candidate.check();
  await changed.page.locator('#promotion-comment').fill(finalRequest);
  await driftSave.click();
  await changed.page.locator('#promotion-dialog').waitFor({state: 'hidden'});
  const movedAnnotations = (await data(changed.page)).annotations;
  assert.equal(movedAnnotations.length, 2);
  const movedRequest = movedAnnotations.find(item => item.discussionSource?.annotationId === changed.question.id);
  const movedDiscussion = movedAnnotations.find(item => item.id === changed.question.id);
  assert.equal(movedRequest.target.quote.exact, original);
  assert.notDeepEqual(movedRequest.target, movedDiscussion.target);
  assert.deepEqual(movedDiscussion.target, changed.question.target);

  const gone = path.join(directory, '需要重新定位的方案.html');
  await writeFile(gone, documentWith(original));
  const missing = await answeredDiscussion(gone);
  const replacement = '仅向已报名的企业用户开放试用。';
  await writeFile(gone, documentWith(replacement));
  await reload(missing.page, gone);
  await missing.paragraph.filter({hasText: replacement}).waitFor();
  await clickPromote(missing.card, missing.reply);
  await missing.page.locator('#promotion-reselect').waitFor();
  assert(await missing.page.locator('#promotion-save').isDisabled());
  await missing.page.locator('#promotion-comment').fill(finalRequest);
  await missing.page.locator('#promotion-reselect').click();
  await missing.page.locator('#promotion-dialog').waitFor({state: 'hidden'});
  await missing.page.locator('[data-mode=text][aria-pressed=true]').waitFor();
  await selectText(missing.paragraph, replacement, true);
  await missing.page.locator('#target-text').filter({hasText: replacement}).waitFor();
  assert.equal(await missing.page.locator('#comment-input').inputValue(), finalRequest);
  await missing.page.locator('#save-button').click();
  const reselected = (await data(missing.page)).annotations;
  assert.equal(reselected.length, 2);
  const reselectedRequest = reselected.find(item => item.discussionSource?.annotationId === missing.question.id);
  assert.equal(reselectedRequest.target.quote.exact, replacement);
  assert.equal(reselectedRequest.discussionSource.replyId, missing.replyId);
  assert.deepEqual(reselected.find(item => item.id === missing.question.id).target, missing.question.target);
  const docx = path.join(directory, '方案.docx');
  await writeFile(docx, await createDocxFixture());
  const nativeTargets = [
    {type: 'docx', file: docx, choose: chooseDocxParagraph, verify: target => {
      assert.equal(target.kind, 'element');
      assert.match(JSON.stringify(target.docx), /w:p\[5\]/);
    }},
    {type: 'pdf', file: fileURLToPath(new URL('../examples/documents/review.pdf', import.meta.url)), choose: choosePdfRegion, verify: target => {
      assert.equal(target.kind, 'region');
      assert.equal(target.pdf.pages[0].pageNumber, 1);
      assert(target.pdf.pages[0].rects.length);
    }},
    {type: 'pptx', file: fileURLToPath(new URL('../examples/presentations/review.pptx', import.meta.url)), choose: choosePptxCell, verify: target => {
      assert.equal(target.kind, 'element');
      assert.equal(target.pptx.sub.type, 'cell');
    }}
  ];
  for (const native of nativeTargets) {
    const discussion = await answeredDiscussion(native.file, native.choose);
    const before = (await data(discussion.page)).annotations[0];
    native.verify(before.target);
    await clickPromote(discussion.card, discussion.reply);
    await discussion.page.locator('#promotion-dialog').waitFor();
    await discussion.page.locator('#promotion-comment').fill('按回复中的方案修改此处。');
    await discussion.page.locator('#promotion-save').click();
    await discussion.page.locator('#promotion-dialog').waitFor({state: 'hidden'});
    const annotations = (await data(discussion.page)).annotations;
    assert.equal(annotations.length, 2);
    const promoted = annotations.find(item => item.id !== before.id);
    assert.deepEqual(promoted.target, before.target);
    assert.deepEqual(promoted.discussionSource, {annotationId: before.id, replyId: discussion.replyId});
    assert.deepEqual(annotations.find(item => item.id === before.id), before);
    await discussion.page.context().close();
    console.log('PASS ' + native.type.toUpperCase() + ' local annotation and originating discussion survive promotion');
  }
  assert.deepEqual(errors, []);
  console.log('PASS discussion reply selection and confirmation, independent reversible request, handoff, returned text review, portable copy, moved location and manual reselection');
} finally {
  await browser?.close();
  await rm(directory, {recursive: true, force: true});
  console.log('PROCESS_CLEANUP_COMPLETE');
}
