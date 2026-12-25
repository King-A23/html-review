/* Exercise the public entry point with original OOXML, a returned deck and an offline review copy. */
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,_electron as electron} from 'playwright';
import JSZip from 'jszip';
import {ensureBackup, clickCommand} from './backup-ui.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const directory=await mkdtemp(path.join(tmpdir(),'pptx-review-'));
const source=path.join(directory,'review.pptx');
const added='验收标准：连续三次测试通过。';
const original='先完成小范围试点。';
const errors=[];
let browser,app;
try {
  await writeFile(source,await readFile(path.join(root,'examples/presentations/review.pptx')));
  let page;
  if(process.argv.includes('--desktop')) {
    app=await electron.launch({args:[root],env:{...process.env,HTML_REVIEW_DESKTOP_TEST:'1',HTML_REVIEW_TEST_DATA:path.join(directory,'profile')}});
    page=await app.firstWindow();
    await page.waitForFunction(()=>window.HRDesktop && window.HRPptx && !document.querySelector('#open-button').disabled);
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
    await clickCommand(page, 'open-button');
  } else {
    browser=await chromium.launch({headless:true});
    const context=await browser.newContext({acceptDownloads:true});
    await context.addInitScript(()=>{window.showOpenFilePicker=undefined;});
    page=await context.newPage();
    await page.goto(pathToFileURL(path.join(root,'index.html')).href);
    await page.locator('#file-input').setInputFiles(source);
  }
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const ready=()=>page.locator('#pptx-preview[aria-busy=false]:visible').waitFor();
  const preview=page.locator('#pptx-preview');
  await ready().catch(async error=>{throw new Error((await page.locator('#status').textContent())+' ('+page.url()+')',{cause:error});});
  await page.locator('[data-mode=page]').click();
  await page.locator('#page-select').selectOption('6');
  await page.locator('[data-mode=text]').click();
  const phrase=preview.getByText(original,{exact:true}).last();
  await phrase.waitFor();
  await phrase.evaluate(el=>{
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const text=walker.nextNode();
    const r=document.createRange();r.setStart(text,0);r.setEnd(text,text.length);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(r);
    for(const t of ['pointerup','mouseup'])el.dispatchEvent(new MouseEvent(t,{bubbles:true}));
  });
  await page.locator('#target-text').filter({hasText:original}).waitFor();
  await page.locator('#comment-input').fill('在试点后添加验收标准');await page.locator('#save-button').click();
  await page.locator('#annotation-count').filter({hasText:'1'}).waitFor();
  async function reviewReturn(bytes) {
    await writeFile(source,bytes);
    if(app) await page.locator('#reload-preview').click();
    else {
      const chooser=page.waitForEvent('filechooser');
      await page.locator('#reload-preview').click();
      await (await chooser).setFiles(source);
    }
    await clickCommand(page, 'result-review-start');
  }
  if(!app) {
    const zip=await JSZip.loadAsync(await readFile(source));
    const part='ppt/slides/slide6.xml';
    const xml=await zip.file(part).async('string');
    const revised='邀请两组用户试用。';
    zip.file(part,xml.replace(original,revised));
    await reviewReturn(await zip.generateAsync({type:'nodebuffer'}));
    await page.locator('#location-candidates').getByText(revised,{exact:true}).waitFor();
    await page.getByRole('button',{name:'在文档中定位'}).click();
    await preview.getByText(revised,{exact:true}).last().waitFor();
    await page.locator('#return-location-comparison').click();
    await page.locator('#review-next').click();

    const without=xml.replace(/<a:p>(?:(?!<a:p>)[\s\S])*?<a:t>先完成小范围试点。<\/a:t><\/a:r><\/a:p>/,'');
    assert(!without.includes(original));
    zip.file(part,without);
    await reviewReturn(await zip.generateAsync({type:'nodebuffer'}));
    await page.locator('#location-original del').filter({hasText:original}).waitFor();
    await page.getByRole('button',{name:'查看删除处'}).click();
    await preview.getByText('再安排正式发布。',{exact:true}).last().waitFor();
    await page.locator('#return-location-comparison').click();
    await page.locator('#review-next').click();
  }
  await reviewReturn(await readFile(path.join(root,'examples/presentations/returned.pptx')));
  await page.locator('#location-candidates ins').filter({hasText:added}).waitFor();
  await page.getByRole('button',{name:'定位新增内容'}).click();
  await preview.getByText(added,{exact:true}).last().waitFor();
  await page.locator('#return-location-comparison').click();await page.locator('#review-next').click();
  const copy=path.join(directory,'offline.review.html');
  await ensureBackup(page);await page.locator('#export-format').selectOption('html');
  if(app){
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},copy);
    await page.locator('#download-button').click();
    await page.waitForFunction(()=>document.querySelector('#save-state').textContent.includes('无未下载'));
  } else {
    const wait=page.waitForEvent('download');await page.locator('#download-button').click();await(await wait).saveAs(copy);
    await page.goto(pathToFileURL(copy).href);await ready();
    await clickCommand(page, 'result-review-start');
    await page.locator('#location-candidates ins').filter({hasText:added}).waitFor();
  }
  assert((await readFile(copy,'utf8')).includes('"schemaVersion":4'));
  assert.deepEqual(errors,[]);
  console.log('PASS PPTX slide 6 → 7, paragraph addition, direct jump and offline export' + (app ? ' in Electron' : ', sentence replacement and full-paragraph deletion'));
} finally {await app?.close();await browser?.close();await rm(directory,{recursive:true,force:true});}
