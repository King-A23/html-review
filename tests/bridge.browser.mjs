/* Standalone iframe bridge checks; no HTTP server required.
 * node tests/bridge.browser.mjs
 * Optional: PLAYWRIGHT_MODULE_PATH=/path/to/playwright (or its index.mjs)
 * Optional: BROWSER_PATH=/path/to/chromium-or-edge
 * With no overrides, install Playwright and its Chromium browser locally.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function loadPlaywright() {
  const configured = process.env.PLAYWRIGHT_MODULE_PATH;
  if (!configured) return import('playwright');
  let modulePath = configured.startsWith('file:') ? fileURLToPath(configured) : path.resolve(configured);
  if ((await fs.stat(modulePath)).isDirectory()) modulePath = path.join(modulePath, 'index.mjs');
  return import(pathToFileURL(modulePath).href);
}

const { chromium } = await loadPlaywright();
const mockWindow = {};
const source = await fs.readFile(new URL('../src/bridge.js', import.meta.url), 'utf8');
new Function('window', source)(mockWindow);
const bridge = '(' + mockWindow.HRBridge.toString() + ')("qa")';
const fixture = '<!doctype html><html><head><base href="https://example.com/folder/"></head>' +
  '<body><main><section id="card"><p id="mixed">Alpha <strong>bold</strong> end.</p>' +
  '<p class="dup">Repeated quote</p><p class="dup">Repeated quote</p>' +
  '<button id="action" onclick="this.dataset.count=Number(this.dataset.count||0)+1">Test action</button>' +
  '<a id="jump" href="#bottom">Jump</a><a id="leave" href="other.html">Leave</a>' +
  '<div style="height:1400px"></div><h2 id="bottom">Bottom</h2></section></main>' +
  '<script data-html-review-owned="bridge">' + bridge + '</script></body></html>';
const results = [];
let browser;
let page;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {})
  });
  page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<iframe sandbox="allow-scripts" style="width:900px;height:600px"></iframe>');
  await page.evaluate(html => {
    window.messages = [];
    addEventListener('message', event => {
      if (event.data && event.data.hr) window.messages.push(event.data);
    });
    document.querySelector('iframe').srcdoc = html;
  }, fixture);
  await page.waitForFunction(() => window.messages.some(message => message.event === 'ready'));
  const frame = page.frames().find(candidate => candidate !== page.mainFrame());
  const initialFrameUrl = frame.url();
  let modeSequence = 0;
  const command = async payload => {
    const barrierId = payload.command === 'set-mode' ? 'mode-sync-' + ++modeSequence : null;
    await page.evaluate(({payload, barrierId}) => {
      const preview = document.querySelector('iframe').contentWindow;
      preview.postMessage({ hr: true, channel: 'qa', ...payload }, '*');
      // Same sender/receiver message order: a locate reply proves the preceding mode was applied.
      if (barrierId) preview.postMessage({hr: true, channel: 'qa', command: 'locate',
        requestId: barrierId, target: {kind: 'element', tag: 'div', id: '__mode_sync_missing'}}, '*');
    }, {payload, barrierId});
    if (barrierId) await waitEvent('located', barrierId);
  };
  async function waitEvent(event, requestId, targetId) {
    const match = { event, requestId, targetId };
    await page.waitForFunction(({ event, requestId, targetId }) => window.messages.some(message =>
      message.event === event && (!requestId || message.requestId === requestId) &&
      (!targetId || message.target?.id === targetId)), match);
    return page.evaluate(({ event, requestId, targetId }) => window.messages.filter(message =>
      message.event === event && (!requestId || message.requestId === requestId) &&
      (!targetId || message.target?.id === targetId)).at(-1), match);
  }
  async function locate(target, requestId, expectedStatus) {
    await command({ command: 'locate', target, requestId });
    const result = await waitEvent('located', requestId);
    assert.equal(result.status, expectedStatus, requestId + ': ' + result.reason);
  }
  async function compare(target, requestId, replacementText, addedText) {
    await command({command:'review-candidates', target, requestId, compare:true, replacementText, addedText});
    return (await waitEvent('review-candidates', requestId)).comparison;
  }

  await command({ command: 'set-mode', mode: 'text' });
  await frame.evaluate(() => {
    const paragraph = document.querySelector('#mixed');
    const range = document.createRange();
    range.setStart(paragraph.firstChild, 0);
    range.setEnd(paragraph.lastChild, 5);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    paragraph.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  const textTarget = (await waitEvent('target', undefined, 'mixed')).target;
  assert.equal(textTarget.text, 'Alpha bold end.');
  assert.equal(textTarget.quote.exact, textTarget.text);
  assert.equal(textTarget.position.end - textTarget.position.start, textTarget.text.length);
  results.push('text selection across inline tags preserves exact text, range and offsets');
  await locate(textTarget, 'text-exact', 'exact');
  await frame.evaluate(() => { document.querySelector('#mixed').innerHTML = '<span>Alpha bold end.</span>'; });
  await locate(textTarget, 'text-dom-drift', 'fallback');
  results.push('verified text location and DOM-drift offset fallback');
  assert.equal((await compare(textTarget, 'text-unmodified')).kind, 'unchanged');
  await locate({ kind: 'text', text: 'Repeated quote', quote: { exact: 'Repeated quote' } }, 'duplicate', 'ambiguous');
  await locate({ kind: 'text', text: 'gone', quote: { exact: 'gone' } }, 'missing', 'missing');
  results.push('duplicate quote is ambiguous; missing quote is unresolved');

  await command({ command: 'set-mode', mode: 'browse' });
  await frame.locator('#action').click();
  assert.equal(await frame.locator('#action').getAttribute('data-count'), '1');
  await command({ command: 'set-mode', mode: 'element' });
  const paragraph = frame.locator('#mixed');
  const other = frame.locator('.dup').first();
  const plain = await paragraph.screenshot();
  await paragraph.hover();
  const highlighted = await paragraph.screenshot();
  assert.ok(!plain.equals(highlighted), 'hover should preview a candidate before selection');
  await paragraph.click();
  await waitEvent('target', undefined, 'mixed');
  await other.hover();
  assert.ok((await paragraph.screenshot()).equals(highlighted), 'moving across another element must keep the selected outline');
  await other.click();
  const secondHighlight = await other.screenshot();
  await paragraph.hover();
  assert.ok((await paragraph.screenshot()).equals(plain), 'clicking a different element must release the old outline');
  assert.ok((await other.screenshot()).equals(secondHighlight), 'the new selection must stay highlighted');
  await command({command: 'clear-selection'});
  await other.hover();
  await paragraph.hover();
  assert.ok((await paragraph.screenshot()).equals(highlighted), 'clearing the selection must restore hover');
  results.push('element highlight stays pinned after click, transfers on click and releases on clear');
  await frame.locator('#action').click();
  const elementTarget = (await waitEvent('target', undefined, 'action')).target;
  assert.equal(elementTarget.kind, 'element');
  assert.equal(await frame.locator('#action').getAttribute('data-count'), '1');
  results.push('browse permits button scripts; element selection suppresses click');
  await locate(elementTarget, 'element-exact', 'exact');
  await frame.locator('#action').evaluate(element => { element.textContent = 'Different action'; });
  await locate(elementTarget, 'element-changed', 'missing');
  results.push('element verifies content and rejects changed content');
  await command({ command: 'parent-target' });
  assert.equal((await waitEvent('target', undefined, 'card')).target.tag, 'section');
  results.push('parent-target selects surrounding layout section');

  await frame.evaluate(() => {
    const image = document.createElement('img');
    image.id = 'image';
    image.width = 80;
    image.height = 30;
    const rendered = 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="blue"/></svg>');
    let hash = 2166136261;
    for (let index = 0; index < rendered.length; index++) hash = Math.imul(hash ^ rendered.charCodeAt(index), 16777619);
    image.src = rendered;
    image.alt = 'A'.repeat(260000);
    image.setAttribute('data-html-review-original-attrs', JSON.stringify({ src: {
      value: 'assets/demo.svg', renderedLength: rendered.length,
      renderedFingerprint: (hash >>> 0).toString(16).padStart(8, '0')
    } }));
    document.querySelector('#card').prepend(image);
  });
  await frame.locator('#image').click();
  const imageTarget = (await waitEvent('target', undefined, 'image')).target;
  assert.equal(imageTarget.attributes.src, 'assets/demo.svg');
  assert.equal(imageTarget.attributeFingerprints.alt.length, 260000);
  assert.ok(imageTarget.attributes.alt.length < 4100);
  await locate(imageTarget, 'image-exact', 'exact');
  await frame.locator('#image').evaluate(element => { element.src += '%20'; });
  await locate(imageTarget, 'image-changed', 'missing');
  results.push('original resource path retained; large attribute bounded; dynamic src drift rejected');

  await command({ command: 'set-mode', mode: 'browse' });
  await frame.locator('#jump').click();
  assert.ok(await frame.evaluate(() => scrollY) > 500);
  assert.equal(frame.url(), initialFrameUrl);
  await frame.locator('#leave').click();
  await waitEvent('warning');
  assert.equal(frame.url(), initialFrameUrl);
  results.push('fragment anchors work with base URL; nonhash navigation warns and stays in preview');

  await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({
    hr: true, channel: 'wrong', command: 'locate', target: { kind: 'page' }, requestId: 'bad-channel'
  }, '*'));
  await frame.evaluate(() => window.postMessage({
    hr: true, channel: 'qa', command: 'locate', target: { kind: 'page' }, requestId: 'bad-source'
  }, '*'));
  // The valid reply is also a queue barrier for the two rejected messages.
  await locate({ kind: 'page' }, 'good-message', 'exact');
  assert.ok(!await page.evaluate(() => window.messages.some(message =>
    message.requestId === 'bad-channel' || message.requestId === 'bad-source')));
  assert.deepEqual(errors, []);
  results.push('channel and source guards; no page errors');

  await command({command:'set-mode', mode:'text'});
  await page.evaluate(() => { window.messages = window.messages.filter(message => message.event !== 'target'); });
  const oldCopy = 'Send it immediately.';
  const newCopy = 'Save the draft before sending.';
  await frame.evaluate(oldCopy => {
    const paragraph = document.createElement('p');
    paragraph.className = 'comparison-case';
    paragraph.append('前文仅用于定位确认。本节介绍设置通知、更新收藏、编辑项目以及将任务分配给其他成员的顺序。这是发布前的最后一步，处理者需要留意，避免把这个例子与相邻示例混为一谈。');
    const old = document.createElement('strong');
    old.textContent = oldCopy;
    paragraph.append(old, '这里的后文说明确认过的内容如何保留。提交前先请同事回看改动，留出时间核对提示文案。确认后还要检查消息接收人有没有填写正确，以及有没有遗漏其他同一轮的修改要求。');
    document.body.append(paragraph);
    const range = document.createRange();
    range.selectNodeContents(old.firstChild);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    paragraph.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  }, oldCopy);
  const original = (await waitEvent('target')).target;
  const currentParagraph = frame.locator('p.comparison-case');
  await currentParagraph.evaluate((paragraph, {oldCopy, newCopy}) => {
    paragraph.querySelector('strong').textContent = newCopy;
    const unrelated = document.createElement('p');
    unrelated.id = 'unrelated-copy';
    unrelated.textContent = oldCopy;
    paragraph.before(unrelated);
  }, {oldCopy, newCopy});
  const replacement = await compare(original, 'changed-by-context');
  assert.equal(replacement.kind, 'replacement');
  assert.equal(replacement.candidate.text, newCopy);
  await locate(replacement.candidate.target, 'comparison-jump', 'exact');

  await currentParagraph.evaluate(paragraph => {
    const duplicate = paragraph.cloneNode(true);
    duplicate.className = 'comparison-duplicate';
    duplicate.querySelector('strong').textContent = 'Discard the draft.';
    paragraph.after(duplicate);
  });
  assert.equal(await compare(original, 'ambiguous-context'), undefined);
  assert.equal((await compare(original, 'disambiguated-context', newCopy)).candidate.text, newCopy);
  await currentParagraph.locator('strong').evaluate(element => { element.textContent = ''; });
  assert.equal(await compare(original, 'deleted-context'), undefined);
  const reported = await compare(original, 'reported-text', 'Discard the draft.');
  assert.equal(reported.kind, 'reported');
  assert.equal(reported.candidate.text, 'Discard the draft.');
  await frame.locator('.comparison-duplicate').evaluate(paragraph => { paragraph.after(paragraph.cloneNode(true)); });
  assert.equal(await compare(original, 'duplicate-reported-text', 'Discard the draft.'), undefined);
  results.push('changed text comparison uses both anchors, rejects ambiguous positions, and labels unique reported text separately');

  await frame.evaluate(() => {
    document.body.innerHTML = '<p>Single sentence without an ID.</p>';
  });
  await page.evaluate(() => { window.messages = window.messages.filter(message => message.event !== 'target'); });
  await frame.locator('p').evaluate(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph.firstChild);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    paragraph.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  });
  const single = (await waitEvent('target')).target;
  assert.equal((await compare(single, 'single-unchanged')).kind, 'unchanged');
  await frame.locator('p').evaluate(p => { p.textContent = 'Single sentence after editing.'; });
  assert.equal((await compare(single, 'single-replacement', 'Single sentence after editing.')).kind, 'replacement');
  await frame.locator('p').evaluate(p => { p.textContent = 'Section prefix goes here. New copy and repeated suffix text inside the edit. repeated suffix text'; });
  const repeatedSuffix = {kind:'text', quote:{exact:'Old copy.', prefix:'Section prefix goes here. ', suffix:' repeated suffix text'}};
  assert.equal(await compare(repeatedSuffix, 'repeated-suffix'), undefined);
  assert.equal((await compare(repeatedSuffix, 'repeated-suffix-confirmed', 'New copy and repeated suffix text inside the edit.')).candidate.text, 'New copy and repeated suffix text inside the edit.');
  results.push('single paragraph without an HTML ID can show unchanged and explicitly reported replacement text');

  const insertionAnchor = {
    kind:'text',
    quote:{exact:'请在营业时间联系前台。', prefix:'访客指引', suffix:'\n    完成登记后领取访客卡。'}
  };
  const addedParagraph = '同时准备有效身份证件，并将预约编号告知工作人员。';
  await frame.evaluate(text => {
    document.body.innerHTML = '<h1>访客指引</h1><p>请在营业时间联系前台。</p>\n<p id="new-passage"></p>\n<p>完成登记后领取访客卡。</p>';
    const passage = document.getElementById('new-passage');
    passage.append(text.slice(0, 9));
    const emphasis = document.createElement('strong');
    emphasis.textContent = text.slice(9);
    passage.append(emphasis);
  }, addedParagraph);
  const inserted = await compare(insertionAnchor, 'new-passage');
  assert.equal(inserted.kind, 'added');
  assert.equal(inserted.candidate.target.quote.exact, addedParagraph);
  await locate(inserted.candidate.target, 'new-passage-jump', 'exact');
  assert.equal((await compare(insertionAnchor, 'correct-addition-report', undefined, addedParagraph)).kind, 'added');
  assert.notEqual((await compare(insertionAnchor, 'wrong-addition-report', undefined, '并未写入改稿。'))?.kind, 'added');
  await frame.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<p>完成登记后领取访客卡。</p>');
  });
  assert.notEqual((await compare(insertionAnchor, 'duplicate-right-addition'))?.kind, 'added');
  assert.equal((await compare(insertionAnchor, 'reported-duplicate-right-addition', undefined, addedParagraph)).candidate.target.quote.exact, addedParagraph);
  await frame.evaluate(() => {
    document.body.innerHTML = '<h1>访客指引</h1><p>请在营业时间联系前台。</p>\n    <p>完成登记后领取访客卡。</p>';
  });
  assert.equal((await compare(insertionAnchor, 'preserved-right-addition')).kind, 'unchanged');
  await frame.evaluate(text => {
    document.body.insertAdjacentHTML('beforeend', '<p></p>');
    document.querySelector('p:last-child').textContent = text;
  }, addedParagraph);
  assert.notEqual((await compare(insertionAnchor, 'addition-elsewhere', undefined, addedParagraph))?.kind, 'added');
  await frame.evaluate(text => {
    document.querySelector('p').append(' ',text);
  }, addedParagraph);
  assert.equal((await compare(insertionAnchor, 'inline-addition')).candidate.target.quote.exact, addedParagraph);
  await frame.evaluate(text => {
    document.body.innerHTML = '<h1>访客指引</h1><p>请在营业时间联系前台。</p><p></p>';
    document.querySelector('p:last-child').textContent = text;
  }, addedParagraph);
  assert.equal((await compare({...insertionAnchor, quote:{...insertionAnchor.quote, suffix:''}}, 'end-addition')).candidate.text, addedParagraph);
  assert.notEqual((await compare({...insertionAnchor, quote:{...insertionAnchor.quote, suffix:' '.repeat(72)}}, 'unknown-end-addition'))?.kind, 'added');
  results.push('insertion review isolates the actual added paragraph and rejects wrong reports and ambiguous boundaries');

  const removal = {
    kind:'text',
    quote:{exact:'Delete this obsolete instruction.', prefix:'Keep the introductory paragraph.\n  ', suffix:'\n  Confirm the next steps.'}
  };
  await frame.evaluate(() => {
    document.body.innerHTML = '<h1>A separate heading</h1><p>Keep the <strong>introductory</strong> paragraph.</p>\n    <p>Confirm the next steps.</p><h2>A separate subheading</h2>';
  });
  const deletion = await compare(removal, 'deleted-between-paragraphs');
  assert.equal(deletion.kind, 'deleted');
  assert.equal(deletion.before, 'Keep the introductory paragraph.');
  assert.equal(deletion.after, 'Confirm the next steps.');
  await locate(deletion.candidate.target, 'deletion-jump', 'exact');
  await frame.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<p>Delete this obsolete instruction.</p>');
  });
  assert.equal(await compare(removal, 'paragraph-moved'), undefined);
  await frame.evaluate(() => {
    document.body.innerHTML = '<p>Confirm the next steps.</p>';
  });
  const first = await compare({...removal, quote:{...removal.quote, prefix:''}}, 'deleted-at-start');
  assert.equal(first.kind, 'deleted');
  assert.equal(first.before, '');
  assert.equal(first.after, 'Confirm the next steps.');
  await frame.evaluate(() => {
    document.body.innerHTML = '<p>Keep the introductory paragraph.</p>';
  });
  const last = await compare({...removal, quote:{...removal.quote, suffix:''}}, 'deleted-at-end');
  assert.equal(last.kind, 'deleted');
  assert.equal(last.before, 'Keep the introductory paragraph.');
  assert.equal(last.after, '');
  results.push('deletion uses joined context with whitespace changes, handles document edges and declines moved text');

  await frame.evaluate(() => {
    document.body.innerHTML = '<p id="cleared">This paragraph will be cleared.</p>';
    const paragraph = document.getElementById('cleared');
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    paragraph.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  });
  const toClear = (await waitEvent('target', undefined, 'cleared')).target;
  await frame.locator('#cleared').evaluate(p => { p.textContent = ''; });
  const cleared = await compare(toClear, 'cleared-stable-block');
  assert.deepEqual(cleared, {kind:'deleted', before:'', after:''});
  results.push('cleared uniquely identified block remains a verified deletion in an empty document');

  await command({command:'set-mode', mode:'element'});
  await frame.evaluate(() => {
    document.body.innerHTML = '<p>Previous paragraph remains.</p><p id="removed-paragraph">Remove this paragraph element.</p><p>Following paragraph remains.</p>';
  });
  await frame.locator('#removed-paragraph').click();
  const removedParagraph = (await waitEvent('target', undefined, 'removed-paragraph')).target;
  await frame.locator('#removed-paragraph').evaluate(p => p.remove());
  const removedElement = await compare(removedParagraph, 'deleted-paragraph-element');
  assert.equal(removedElement.kind, 'deleted');
  assert.equal(removedElement.candidate.target.kind, 'element');
  assert.equal(removedElement.candidate.text, 'Following paragraph remains.');
  await locate(removedElement.candidate.target, 'deleted-element-jump', 'exact');
  await frame.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<p>Following paragraph remains.</p>'); });
  assert.equal(await compare(removedParagraph, 'paragraph-element-ambiguous'), undefined);
  results.push('paragraph element deletion needs two unique adjacent siblings');
  console.log(JSON.stringify({ status: 'PASS', results, errors }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) {
    const output = new URL('../test-results/', import.meta.url);
    await fs.mkdir(output, { recursive: true });
    await page.screenshot({ path: fileURLToPath(new URL('bridge-failure.png', output)), fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  if (browser) await browser.close();
  console.log('PROCESS_CLEANUP_COMPLETE');
}
