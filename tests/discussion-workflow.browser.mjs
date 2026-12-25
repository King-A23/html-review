import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import JSZip from 'jszip';
import {ensureBackup, openAnnotationData, clickCommand} from './backup-ui.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'html-review-discussions-'));
const browser = await chromium.launch({headless:true});
const errors = [];
try {
  const context = await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true,reducedMotion:'reduce'});
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', error=>errors.push(error.message));
  page.on('dialog', dialog=>dialog.accept());
  await page.goto(new URL('../index.html',import.meta.url).href);
  const name = '讨论稿.html', original = '<h1>评审</h1><p id="proposal">先邀请三位用户试用。</p>';
  await page.locator('#file-input').setInputFiles({name,mimeType:'text/html',buffer:Buffer.from(original)});
  const frame=page.frameLocator('#preview-frame');
  await frame.locator('#proposal').waitFor();
  await page.locator('[data-mode=element]').click();
  await frame.locator('#proposal').click();
  await page.locator('[data-intent=discussion]').click();
  await page.locator('#comment-input').fill('应该优先邀请哪类用户？');
  await page.locator('#save-button').click();
  async function data() {
    await openAnnotationData(page);
    const result=JSON.parse(await page.locator('#data-preview').textContent());
    await page.getByRole('button',{name:'关闭批注数据'}).click();
    await page.locator('#data-dialog').waitFor({state:'hidden'});
    return result;
  }
  async function download(action, basename) {
    const wait=page.waitForEvent('download');
    await action();
    const dest=path.join(directory,basename);
    await (await wait).saveAs(dest);
    return dest;
  }
  function result(item,status,summary) {
    return {id:item.id,revision:item.revision,annotationUpdatedAt:item.updatedAt,status,summary,by:'agent'};
  }
  async function importPatch(results,batchId=randomUUID()) {
    const bytes=Buffer.from(JSON.stringify({format:'html-review-results',schemaVersion:1,batchId,results}));
    await page.locator('#results-input').setInputFiles({name:'讨论稿.review-results.json',mimeType:'application/json',buffer:bytes});
    await page.waitForFunction(()=>!document.getElementById('open-button').disabled);
    return batchId;
  }
  const initial=await data(), question=initial.annotations[0];
  assert.equal(question.intent,'discussion');
  assert.equal(question.target.selector,'#proposal');
  await page.locator('#handoff-button').click();
  const zip=await JSZip.loadAsync(await readFile(await download(()=>page.locator('#handoff-export-package').click(),'handoff.zip')));
  assert.equal(JSON.parse(await zip.file('review/annotations.json').async('string')).annotations[0].intent,'discussion');
  assert.match(await zip.file('review/TASK.md').async('string'),/replied/);
  await page.locator('#handoff-show-return').click();
  await page.locator('#return-dialog').waitFor();
  assert(await page.locator('#return-document-step').isHidden());
  await page.locator('[data-close="return-dialog"]').last().click();
  const firstAnswer=result(question,'replied','优先邀请最近申请试用的用户。');
  // A reply returned for the first document must never attach to a different,
  // simultaneously open document with the same file name.
  await clickCommand(page, 'workspaces-button');
  const opening=context.waitForEvent('page');
  await page.locator('#new-workspace').click();
  const second=await opening;
  await second.waitForLoadState();
  await second.waitForFunction(()=>document.getElementById('open-button')?.disabled===false);
  await second.locator('#file-input').setInputFiles({name,mimeType:'text/html',buffer:Buffer.from('<h1>另一份讨论稿</h1>')});
  await second.frameLocator('#preview-frame').getByText('另一份讨论稿').waitFor();
  await second.locator('#results-input').setInputFiles({name:'讨论稿.review-results.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({format:'html-review-results',schemaVersion:1,batchId:randomUUID(),results:[firstAnswer]}))});
  await second.locator('#status').filter({hasText:'批注不存在'}).waitFor();
  assert.equal(await second.locator('#annotation-count').textContent(),'0');
  await second.close();
  const firstBatch=await importPatch([firstAnswer]);
  await page.locator('#workflow-primary').filter({hasText:'查看讨论回复'}).click();
  const card=page.locator('.annotation-card').first();
  await card.locator('.discussion-reply').filter({hasText:firstAnswer.summary}).waitFor();
  assert(await page.locator('#result-review-reload').isHidden());
  await importPatch([firstAnswer],firstBatch);
  assert.equal((await data()).annotations[0].replies.length,1);
  await card.locator('[data-action=select]').click();
  await page.locator('#reading-context').filter({hasText:firstAnswer.summary}).waitFor();
  assert.equal(await frame.locator('#proposal').textContent(),'先邀请三位用户试用。');
  await page.locator('#reading-return').click();
  await card.locator('[data-action=follow-up]').click();
  await page.locator('#comment-input').fill('如果申请人数不足呢？');
  await page.locator('#save-button').click();
  const followup=(await data()).annotations[0];
  assert.deepEqual(followup.target,question.target);
  assert.equal(followup.revision,question.revision+1);
  assert.equal(followup.replies.at(-1).author,'user');
  await page.locator('[data-mode=browse]').click();
  await page.locator('[data-intent=change]').click();
  await page.locator('#comment-input').fill('把标题改为试点方案。');
  await page.locator('#save-button').click();
  const change=(await data()).annotations[1];
  const secondAnswer=result(followup,'replied','可以邀请最近联系过客服的用户。');
  await importPatch([result(change,'resolved','已更新标题。'),secondAnswer]);
  await page.locator('#result-review-reload').waitFor();
  const mixed=await data();
  assert.equal(mixed.annotations[0].status,'open');
  assert.equal(mixed.annotations[0].replies.length,3);
  assert.equal(mixed.annotations[1].status,'resolved');
  await ensureBackup(page);
  await page.locator('#export-format').selectOption('html');
  const copy=await download(()=>page.locator('#download-button').click(),'discussion.review.html');
  await page.goto(pathToFileURL(copy).href);
  await frame.locator('#proposal').waitFor();
  const restored=await data();
  assert.deepEqual(restored.annotations,mixed.annotations);
  assert.equal(restored.source.sha256,initial.source.sha256);
  assert.deepEqual(errors,[]);
  console.log('PASS anchored discussion, handoff, reply-only return, follow-up, mixed batch and offline copy');
} finally {
  await browser.close();
  await rm(directory,{recursive:true,force:true});
}
