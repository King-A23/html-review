/* Unified workflow regression: real uploads/downloads, clipboard boundaries and recovery.
 * node tests/workflow.browser.mjs — screenshots in output/playwright/workflow.
 */
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import JSZip from 'jszip';
import {createDocxFixture} from './docx-fixtures.mjs';
import {writePdfFixture} from './pdf-fixtures.mjs';
import {ensureBackup, clickCommand, revealCommand} from './backup-ui.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(path.join(os.tmpdir(),'html-review-workflow-'));
const output=path.join(root,'output/playwright/workflow');await mkdir(output,{recursive:true});
const server=createServer(async(_request,response)=>{try{response.setHeader('Content-Type','text/html; charset=utf-8');response.end(await readFile(path.join(root,'index.html')));}catch(error){response.statusCode=500;response.end(error.message);}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}/`;
let browser,step='initialization';const checks=[],errors=[],externalRequests=[];
const ready=page=>page.waitForFunction(()=>!document.getElementById('open-button').disabled);
async function stage(page,expected){await page.waitForFunction(value=>document.getElementById('result-review').dataset.stage===value,expected);assert.equal(await page.locator('#result-review').getAttribute('data-stage'),expected);}
async function shot(page,name){await page.evaluate(async()=>{await Promise.race([Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))),new Promise(resolve=>setTimeout(resolve,700))]);});await page.screenshot({path:path.join(output,name+'.png'),fullPage:true});}
async function download(page,action,name){const [event]=await Promise.all([page.waitForEvent('download'),action()]);const destination=path.join(temp,name);await event.saveAs(destination);return destination;}
async function backup(page,format,name){await ensureBackup(page);await page.locator('#export-format').selectOption(format);return download(page,()=>page.locator('#download-button').click(),name);}
async function annotations(page){return JSON.parse(await readFile(await backup(page,'annotations',randomUUID()+'.json'),'utf8'));}
async function saveWhole(page,comment){await page.locator('[data-mode=browse]').click();await page.locator('#comment-input').fill(comment);await page.locator('#save-button').click();await ready(page);}
async function reload(page,source,button='#reload-preview'){const event=page.waitForEvent('filechooser');await page.locator(button).click();await(await event).setFiles(source);await ready(page);}
async function patch(page,type,index=0){const data=await annotations(page),a=data.annotations[index];const file=path.join(temp,type+'-results.json');await writeFile(file,JSON.stringify({format:'html-review-results',schemaVersion:1,batchId:randomUUID(),results:[{id:a.id,revision:a.revision||1,annotationUpdatedAt:a.updatedAt,status:'resolved',summary:'已完成本条修改，请复核正文。',by:'agent'}]}));return file;}
async function importResults(page,file){await page.locator('#results-input').setInputFiles(file);await ready(page);}
async function newWorkspace(type){const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000}});await context.addInitScript(()=>{window.showOpenFilePicker=undefined;window.showDirectoryPicker=undefined;window.__clipboardFails=false;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{if(window.__clipboardFails)throw new Error('simulated denied clipboard');window.__copied=text;}}});});const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(type+': '+error.message));page.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(url))externalRequests.push(request.url());});page.on('dialog',dialog=>dialog.accept());await page.goto(url);await ready(page);return {context,page};}
async function sourceFile(type){const file=path.join(temp,'审阅文档.'+type);if(type==='html')await writeFile(file,'<!doctype html><meta charset="utf-8"><h1>经营报告</h1><p>需要修改的原始正文。</p>');else if(type==='docx')await writeFile(file,await createDocxFixture());else await writePdfFixture(file);return file;}
async function changeSource(type,file){if(type==='html')await writeFile(file,'<!doctype html><meta charset="utf-8"><h1>经营报告</h1><p>修改后的新正文，已经补充说明。</p>');else if(type==='pdf')await writePdfFixture(file,'changed');else{const zip=await JSZip.loadAsync(await readFile(file));zip.file('word/document.xml',(await zip.file('word/document.xml').async('string')).replace('<w:body>','<w:body><w:p><w:r><w:t>修改后的新正文</w:t></w:r></w:p>'));await writeFile(file,await zip.generateAsync({type:'nodebuffer'}));}}
try{
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})});
 for(const type of ['html','docx','pdf']){
  step=type+' initial workflow';const {context,page}=await newWorkspace(type),source=await sourceFile(type);await page.locator('#file-input').setInputFiles(source);await ready(page);await stage(page,'annotate');assert.equal(await page.locator('#workflow-primary').textContent(),'写第一条意见');await clickCommand(page, 'workflow-primary');assert(await page.locator('#comment-input').evaluate(node=>document.activeElement===node));
  await saveWhole(page,'请改好正文，保留本次审阅记录。');await stage(page,'handoff');assert.equal(await page.locator('#workflow-primary').textContent(),'交给 agent');
  await backup(page,'annotations',type+'-backup.json');await stage(page,'handoff');await backup(page,'html',type+'-backup.html');await stage(page,'handoff');checks.push(type+': ordinary JSON/HTML backups do not prepare handoff');
  await page.locator('#handoff-button').click();await page.evaluate(()=>window.__clipboardFails=true);await page.locator('#copy-agent-text').click();assert.match(await page.locator('#copy-agent-status').textContent(),/按 Ctrl/);await page.locator('[data-close="agent-task-dialog"]').click();await stage(page,'handoff');
  await page.locator('#handoff-button').click();await page.evaluate(()=>window.__clipboardFails=false);await page.locator('#copy-agent-text').click();await page.locator('[data-close="agent-task-dialog"]').click();await stage(page,'prepared');assert.match(await page.locator('#result-review-title').textContent(),/材料已准备好/);assert.match(await page.locator('#result-review-help').textContent(),/不会自动发送/);await shot(page,type+'-prepared');checks.push(type+': clipboard failure/success and honest material readiness');
  await saveWhole(page,'下一轮新意见：再补充一段说明。');await stage(page,'handoff');await page.locator('#handoff-button').click();const packageFile=await download(page,()=>page.locator('#handoff-export-package').click(),type+'-handoff.zip');const zip=await JSZip.loadAsync(await readFile(packageFile));assert(zip.file('review/TASK.md'));assert(zip.file('review/annotations.json'));await page.locator('[data-close="agent-task-dialog"]').click();await stage(page,'prepared');checks.push(type+': new opinion requires next handoff; ZIP prepares material');
  await clickCommand(page, 'workflow-return');assert.equal(await page.locator('#return-document-name').textContent(),path.basename(source));assert.match(await page.locator('#return-results-name').textContent(),/\.review-results\.json$/);const body=await page.locator('#return-dialog').textContent();assert.match(body,/正文才会更新/);assert.match(body,/不会修改正文/);await shot(page,type+'-return-files');await page.locator('#return-dialog [data-close]').first().click();
  step=type+' JSON-first return';const result=await patch(page,type);await importResults(page,result);await stage(page,'read-return');assert(await page.locator('#result-review-reload').isVisible());assert(await page.locator('#result-review-start').isHidden());await shot(page,type+'-json-first');
  await page.locator('#undo-button').click();assert.notEqual(await page.locator('#result-review').getAttribute('data-stage'),'read-return');await clickCommand(page, 'workflow-return');assert.match(await page.locator('#return-results-state').textContent(),/尚未/);await page.locator('#return-dialog [data-close]').first().click();await page.locator('#redo-button').click();await stage(page,'read-return');checks.push(type+': JSON-first routes to document; result import undo/redo restores workflow');
  await changeSource(type,source);await reload(page,source,'#result-review-reload');await stage(page,'review');assert.match(await page.locator('#result-review-title').textContent(),/新版本/);await shot(page,type+'-review');assert.equal((await annotations(page)).annotations[0].status,'resolved');
  await reload(page,source);await stage(page,'review');assert.match(await page.locator('#result-review-title').textContent(),/内容没有变化/);checks.push(type+': changed/unchanged document reads reported honestly');
  step=type+' draft failures';await page.locator('[data-mode=browse]').click();await page.locator('#comment-input').fill('这是一条必须保留的草稿。');const bad=path.join(temp,type+'-broken.json');await writeFile(bad,'{bad JSON');await importResults(page,bad);assert.equal(await page.locator('#comment-input').inputValue(),'这是一条必须保留的草稿。');assert.match(await page.locator('#status').textContent(),/不是有效 JSON/);
  await page.evaluate(()=>{window.showOpenFilePicker=async()=>{throw new DOMException('cancelled','AbortError');};});await page.locator('#reload-preview').click();await ready(page);assert.equal(await page.locator('#comment-input').inputValue(),'这是一条必须保留的草稿。');assert.match(await page.locator('#status').textContent(),/已取消/);checks.push(type+': failed JSON and cancelled document picker preserve draft');
  // Recovery uses the actual IndexedDB persistence and user-visible recovery action.
  step=type+' session recovery';await page.waitForFunction(()=>document.getElementById('autosave-state').textContent.includes('已保存'));await page.reload();await ready(page);if(await page.locator('#recover-session').isVisible())await page.locator('#recover-session').click();await ready(page);await page.waitForFunction(()=>document.getElementById('comment-input').value==='这是一条必须保留的草稿。');await clickCommand(page, 'workflow-return');assert.match(await page.locator('#return-document-state').textContent(),/已读取/);assert.match(await page.locator('#return-results-state').textContent(),/已导入/);await page.locator('#return-dialog [data-close]').first().click();checks.push(type+': workflow and draft survive session recovery');await context.close();
 }
 step='HTML document-first return';const {context,page}=await newWorkspace('html-document-first'),source=await sourceFile('html');await page.locator('#file-input').setInputFiles(source);await ready(page);await saveWhole(page,'只检查修改后的全文。');const result=await patch(page,'document-first');await changeSource('html',source);await reload(page,source);await stage(page,'review');await importResults(page,result);await stage(page,'review');assert(await page.locator('#result-review-reload').isHidden());assert.match(await page.locator('#result-review-help').textContent(),/正文与处理记录已读入/);await shot(page,'html-document-first');checks.push('HTML: document-first then JSON allows review without mandatory reread');
 step='HTML newer opinion after prior document read';await saveWhole(page,'新一轮意见：旧正文读取不能代表本轮。');const nextResult=await patch(page,'newer-opinion',1);await importResults(page,nextResult);await stage(page,'read-return');assert.equal(await page.locator('#workflow-details-toggle').getAttribute('aria-expanded'),'false','Missing returned document keeps flow details closed');assert(await page.locator('#result-review-reload').isVisible());assert(await page.locator('#result-review-start').isHidden());checks.push('HTML: new opinion after earlier read requires fresh document for its results');
 await clickCommand(page, 'workflow-return');assert.match(await page.locator('#return-document-state').textContent(),/请读取本轮/,'An older read must not appear as an updated body for a newer result batch');for(const width of [320,390]){await page.setViewportSize({width,height:844});await page.waitForTimeout(200);assert(await page.locator('#handoff-reload').isVisible());assert(await page.locator('#handoff-import-results').isVisible());const bounds=await page.locator('#return-dialog').boundingBox();assert(bounds.x>=-1&&bounds.x+bounds.width<=width+1,'Return dialog fits '+width+'px');assert(await page.locator('#return-dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1),'No horizontal dialog overflow at '+width+'px');await shot(page,'return-mobile-'+width);}checks.push('320/390px return dialog fits horizontally with both file actions visible');await context.close();
 step='Compare a rewritten sentence and jump to its new location';
 {
  const {context,page}=await newWorkspace('sentence-review');
  const source=path.join(temp,'文字对照.html');
  const original='请在周五前提交申请。',revised='申请截止时间为周四下午五点。';
  const documentWith=sentence=>`<!doctype html><meta charset="utf-8"><h1>申请流程</h1><p style="margin-top:150vh">请阅读要求。${sentence}提交后请保存回执。</p>`;
  await writeFile(source,documentWith(original));
  await page.locator('#file-input').setInputFiles(source);await ready(page);
  await page.locator('[data-mode=text]').click();
  const paragraph=page.frameLocator('#preview-frame').locator('p');
  await paragraph.evaluate((p,sentence)=>{
    const node=p.firstChild,offset=node.data.indexOf(sentence),range=document.createRange();
    range.setStart(node,offset);range.setEnd(node,offset+sentence.length);
    getSelection().removeAllRanges();getSelection().addRange(range);
    p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  },original);
  await page.locator('#target-text').filter({hasText:original}).waitFor();
  await page.locator('#comment-input').fill('写清具体的截止时间。');await page.locator('#save-button').click();
  // Old agents send only a summary. Comparison must come from the returned document.
  await importResults(page,await patch(page,'rewritten'));
  await writeFile(source,documentWith(revised));await reload(page,source);
  await page.locator('#result-review-start').click();
  await page.locator('#location-candidates ins').waitFor();
  assert.equal(await page.locator('#location-original').textContent(),original);
  assert.equal(await page.locator('[data-candidate-copy="0"]').textContent(),revised);
  assert.equal(await page.locator('#review-current-document').textContent(),'在文档中定位');
  await shot(page,'sentence-comparison');
  await page.setViewportSize({width:390,height:780});
  assert(await page.locator('#location-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('#review-current-document').click();
  await paragraph.evaluate(p=>new Promise(resolve=>requestAnimationFrame(()=>resolve(p.getBoundingClientRect().top))));
  assert(await paragraph.evaluate(p=>p.getBoundingClientRect().bottom>0 && p.getBoundingClientRect().top<innerHeight));
  await page.locator('#return-location-comparison').click();await page.locator('#review-next').click();
  await page.locator('#location-dialog').waitFor({state:'hidden'});
  assert.equal((await annotations(page)).annotations[0].target.quote.exact,original);
  checks.push('Rewritten sentence: true before/after text, narrow layout and jump to the returned document');
  step='Review a deleted sentence and inspect the surviving text';
  await page.setViewportSize({width:1440,height:1000});
  await writeFile(source,documentWith(''));await reload(page,source);
  await page.locator('#result-review-start').click();
  await page.getByText('原句已删除',{exact:true}).waitFor();
  assert.equal(await page.locator('#location-original del').textContent(),original);
  assert.match(await page.locator('.deletion-context').innerText(),/请阅读要求。.*删除处.*提交后请保存回执。/s);
  assert(await page.locator('#confirm-location').isHidden());
  await shot(page,'sentence-deletion');
  await page.getByRole('button',{name:'查看删除处',exact:true}).click();
  await page.locator('#location-preview-bar').waitFor();
  assert(await page.locator('#confirm-preview-location').isHidden());
  assert(await paragraph.evaluate(p=>p.getBoundingClientRect().bottom>0 && p.getBoundingClientRect().top<innerHeight));
  await page.locator('#return-location-comparison').click();await page.locator('#review-next').click();
  await page.locator('#location-dialog').waitFor({state:'hidden'});
  assert.equal((await annotations(page)).annotations[0].target.quote.exact,original);
  checks.push('Deleted sentence: verified join, actual neighbor jump and immutable original');
  // The agent may claim deletion even if the file is unchanged or impossible to align.
  const deletionReceipt=await patch(page,'reported-deletion');
  const receipt=JSON.parse(await readFile(deletionReceipt,'utf8'));
  receipt.results[0].changeType='deleted';
  await writeFile(deletionReceipt,JSON.stringify(receipt));
  await importResults(page,deletionReceipt);
  for(const [contents,expected] of [[documentWith(original),'这里仍有文字'],['<p>完全不同的文稿</p>','无法确认删除处']]) {
    await writeFile(source,contents);await reload(page,source);
    await page.locator('#result-review-start').click();
    await page.locator('#location-dialog').getByText(expected,{exact:false}).waitFor();
    assert.equal(await page.locator('#location-dialog .deletion-result').count(),0);
    await page.locator('#review-next').click();await page.locator('#location-dialog').waitFor({state:'hidden'});
  }
  checks.push('Agent-reported deletion distinguishes surviving text from an unverified location');
  await context.close();
 }
 step='Review a paragraph added after the selected sentence';
 {
  const {context,page}=await newWorkspace('addition-review');
  const source=path.join(temp,'句后新增.html');
  const anchor='请在周五前提交申请。',addition='请随申请附上经负责人签字的预算说明。';
  const doc=(middle='',tail='')=>`<!doctype html><meta charset="utf-8"><h1>预算申请</h1><p id="anchor">${anchor}</p>${middle}<p>材料齐全后将开始审核。</p>${tail}`;
  const addedParagraph=`<p id="added" style="margin-top:160vh">${addition}</p>`;
  await writeFile(source,doc());await page.locator('#file-input').setInputFiles(source);await ready(page);
  await page.locator('[data-mode=text]').click();
  const frame=page.frameLocator('#preview-frame');
  await frame.locator('#anchor').evaluate(p=>{
    const selection=getSelection(),range=document.createRange();range.selectNodeContents(p);
    selection.removeAllRanges();selection.addRange(range);p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  await page.locator('#target-text').filter({hasText:anchor}).waitFor();
  await page.locator('#comment-input').fill('在这句后面补一段，说明需要哪些附件。');
  await page.locator('#save-button').click();
  const receipt=await patch(page,'addition'),original=(await annotations(page)).annotations[0];
  await writeFile(source,doc(addedParagraph));await reload(page,source);
  await page.locator('#result-review-start').click();
  await page.locator('#location-current-title').filter({hasText:'句后新增'}).waitFor();
  assert.equal(await page.locator('#location-candidates ins').textContent(),addition);
  assert(await page.locator('#confirm-location').isHidden());
  await page.locator('#review-next').click();await page.locator('#location-dialog').waitFor({state:'hidden'});
  await importResults(page,receipt);
  for(const withQuote of [false,true]) {
    if(withQuote) {
      const record=JSON.parse(await readFile(receipt,'utf8'));
      record.batchId=randomUUID();record.results[0].addedText=addition;
      await writeFile(receipt,JSON.stringify(record));await importResults(page,receipt);
      await reload(page,source);
    }
    await page.locator('#result-review-start').click();
    await page.locator('#location-current-title').filter({hasText:'句后新增'}).waitFor();
    assert.equal(await page.locator('#location-original').textContent(),anchor);
    assert.equal(await page.locator('#location-original del').count(),0);
    assert.equal(await page.locator('#location-candidates ins').textContent(),addition);
    assert(await page.locator('#confirm-location').isHidden());
    if(withQuote)await shot(page,'paragraph-addition');
    await page.getByRole('button',{name:'定位新增内容'}).click();
    const inserted=frame.locator('#added');
    await inserted.evaluate(p=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert(await inserted.evaluate(p=>p.getBoundingClientRect().top>=0 && p.getBoundingClientRect().bottom<=innerHeight));
    assert(await page.locator('#confirm-preview-location').isHidden());
    await page.locator('#return-location-comparison').click();await page.locator('#review-next').click();
    await page.locator('#location-dialog').waitFor({state:'hidden'});
  }
  await writeFile(source,doc('',addedParagraph));await reload(page,source);
  await page.locator('#result-review-start').click();
  await page.locator('#location-dialog').getByText(/尚未核实|无法确认新增位置/).waitFor();
  assert.equal(await page.getByRole('button',{name:'定位新增内容'}).count(),0);
  await page.locator('#review-next').click();await page.locator('#location-dialog').waitFor({state:'hidden'});
  assert.deepEqual((await annotations(page)).annotations[0].target,original.target);
  checks.push('Paragraph addition with/without receipt: isolate, jump, return and reject text moved elsewhere');
  await context.close();
 }
 step='Bulk confirmation of returned results';
 {
  const {context,page}=await newWorkspace('bulk-confirm');
  const source=await sourceFile('html');
  await page.locator('#file-input').setInputFiles(source);await ready(page);
  for(const comment of ['此前完成','本轮第一条','本轮第二条','需要澄清','未回报']) await saveWhole(page,comment);
  const initial=(await annotations(page)).annotations;
  const previous=await patch(page,'previous-batch');
  await importResults(page,previous);
  const results=path.join(temp,'mixed-results.json');
  const batchId=randomUUID();
  await writeFile(results,JSON.stringify({format:'html-review-results',schemaVersion:1,batchId,
    results:initial.slice(1,4).map((a,i)=>({id:a.id,revision:a.revision,annotationUpdatedAt:a.updatedAt,status:i<2?'resolved':'open',summary:'本批处理说明'}))}));
  await importResults(page,results);
  assert(await page.locator('#workflow-confirm-results').isHidden());
  await changeSource('html',source);await reload(page,source,'#result-review-reload');
  await revealCommand(page, 'workflow-confirm-results');
  assert.match(await page.locator('#workflow-confirm-results').innerText(),/2 条/);
  await clickCommand(page, 'workflow-return');
  await page.setViewportSize({width:320,height:800});
  assert(await page.locator('#return-dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.locator('#return-confirm-results').click();
  await page.setViewportSize({width:1440,height:1000});
  let confirmed=(await annotations(page)).annotations;
  assert.equal(confirmed.filter(a=>a.history.at(-1)?.confirmedAt).length,2);
  for(const i of [1,2]) {
    assert.equal(confirmed[i].history.length,1);assert.equal(confirmed[i].history[0].batchId,batchId);
    assert.deepEqual(confirmed[i].target,initial[i].target);assert.equal(confirmed[i].revision,initial[i].revision);
  }
  assert.deepEqual(confirmed.map(a=>a.status),['resolved','resolved','resolved','open','open']);
  assert(await page.locator('#workflow-confirm-results').isHidden());
  await page.locator('#undo-button').click();
  assert.equal((await annotations(page)).annotations.filter(a=>a.history.at(-1)?.confirmedAt).length,0);
  await page.locator('#redo-button').click();assert.equal(await page.locator('.annotation-state').getByText('已确认',{exact:true}).count(),2);
  await page.locator('#undo-button').click();
  await clickCommand(page, 'workflow-confirm-results');
  await importResults(page,results);
  assert(await page.locator('#workflow-confirm-results').isHidden());
  await page.waitForFunction(()=>document.querySelector('#autosave-state').textContent.includes('已保存'));
  await page.reload();await ready(page);
  if(await page.locator('#recover-session').isVisible())await page.locator('#recover-session').click();
  await page.waitForFunction(()=>document.querySelector('#result-review-title').textContent.includes('2 条完成记录已确认'));
  await context.close();
  checks.push('One-click review: mixed and previous batches, 320px layout, undo/redo, replay and recovery');
 }
 assert.deepEqual(errors,[]);assert.deepEqual(externalRequests,[]);await writeFile(path.join(output,'verification.json'),JSON.stringify({status:'PASS',browser:await browser.version(),checks,pageErrors:errors,externalRequests,processCleanup:'PROCESS_CLEANUP_COMPLETE'},null,2));console.log('PASS '+checks.length+' workflow checks across HTML/DOCX/PDF');
}catch(error){for(const ctx of browser?.contexts()||[])for(const page of ctx.pages()){await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});console.log(await page.evaluate(()=>({status:document.querySelector('#status')?.textContent,dialog:document.querySelector('#agent-task-dialog')?.open,buttons:[...document.querySelectorAll('#agent-task-dialog button')].map(b=>({id:b.id,disabled:b.disabled}))})).catch(()=>({})));}await writeFile(path.join(output,'verification.json'),JSON.stringify({status:'FAIL',step,error:error.stack,checks,pageErrors:errors,externalRequests,processCleanup:'PROCESS_CLEANUP_COMPLETE'},null,2));throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true});console.log('PROCESS_CLEANUP_COMPLETE');}
