import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {openAnnotationData, revealCommand} from './backup-ui.mjs';

const browser = await chromium.launch({headless: true});
const app = new URL('../index.html', import.meta.url);
try {
  const page = await browser.newPage({viewport: {width: 1360, height: 960}, reducedMotion: 'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(app.href);
  await page.locator('#open-button').waitFor();
  await page.locator('#file-input').setInputFiles({
    name: 'discussion.html', mimeType: 'text/html',
    buffer: Buffer.from('<!doctype html><meta charset="utf-8"><h1>交付计划</h1><p id="scope">先邀请两个小组。</p>')
  });
  const preview = page.frameLocator('#preview-frame');
  await preview.locator('#scope').waitFor();
  await page.locator('[data-mode=element]').click();
  await preview.locator('#scope').click();
  await page.locator('[data-intent=discussion]').click();
  await page.locator('#comment-input').fill('两个小组够吗？');
  await page.getByRole('button', {name: '保存讨论', exact: true}).click();
  const discussion = page.locator('.annotation-card');
  await discussion.filter({hasText: '讨论 · 待回复'}).waitFor();
  assert.equal(await discussion.locator('[data-action=status]').count(), 0);

  const exportRecord = async () => {
    await openAnnotationData(page);
    const data = JSON.parse(await page.locator('#data-preview').textContent());
    await page.getByRole('button', {name: '关闭批注数据'}).click();
    return data.annotations[0];
  };
  const original = await exportRecord();
  assert.equal(original.intent, 'discussion');
  assert.equal(original.target.selector, '#scope');
  const summary = '两个小组足够试跑，正式评估可加第三组。';
  const response = {format: 'html-review-results', schemaVersion: 1, batchId: 'discussion-ui-reply', results: [{
    id: original.id, revision: original.revision, annotationUpdatedAt: original.updatedAt, status: 'replied', summary
  }]};
  const resultFile = {
    name: 'discussion.review-results.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(response))
  };
  await page.locator('#results-input').setInputFiles(resultFile);
  await discussion.filter({hasText: '讨论 · 已回复'}).waitFor();
  await page.locator('#annotation-filter').selectOption('replied');
  assert.equal(await discussion.count(), 1);
  await page.locator('#annotation-filter').selectOption('discussion');
  await (await revealCommand(page, 'annotation-search')).fill('正式评估');
  assert.equal(await discussion.count(), 1);
  await (await revealCommand(page, 'annotation-search')).fill('');

  await page.setViewportSize({width: 390, height: 844});
  await page.locator('#mobile-annotations').click();
  await discussion.getByRole('button', {name: '追问', exact: true}).click();
  await page.locator('#comment-input').fill('第三组应该怎么选？');
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已保存'));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#autosave-state').textContent.includes('已恢复'));
  await page.locator('#mobile-write').click();
  await page.getByRole('button', {name: '保存追问'}).waitFor();
  assert.equal(await page.locator('#comment-input').inputValue(), '第三组应该怎么选？');
  assert.equal(await page.locator('[data-mode=element]').isDisabled(), true);
  await page.getByRole('button', {name: '保存追问'}).click();

  await page.setViewportSize({width: 1360, height: 960});
  const next = await exportRecord();
  assert.equal(next.comment, original.comment);
  assert.equal(next.revision, original.revision + 1);
  assert.deepEqual(next.target, original.target);
  assert.deepEqual(next.replies.map(message => [message.author, message.text]), [['agent', summary], ['user', '第三组应该怎么选？']]);
  await page.locator('#undo-button').click();
  assert.equal((await exportRecord()).replies.length, 1);
  await page.locator('#redo-button').click();
  assert.deepEqual((await exportRecord()).replies, next.replies);
  await discussion.getByRole('button', {name: '编辑', exact: true}).click();
  await page.locator('#comment-input').fill('试跑需要几个小组？');
  await page.getByRole('button', {name: '更新讨论', exact: true}).click();
  const edited = await exportRecord();
  assert.equal(edited.comment, '试跑需要几个小组？');
  assert.deepEqual(edited.replies, next.replies);
  assert.deepEqual(errors, []);
  console.log('PASS Mobile follow-up, recovered draft, undo/redo, anchored discussion edit and reply search');
} finally {
  await browser.close();
  console.log('PROCESS_CLEANUP_COMPLETE');
}
