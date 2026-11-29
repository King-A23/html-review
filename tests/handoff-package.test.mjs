import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runPython} from '../scripts/python.mjs';
import {prepareReview} from '../bin/html-review.mjs';
import {webcrypto} from 'node:crypto';
import JSZip from 'jszip';

const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob, JSZip};
for (const file of ['core', 'handoff']) vm.runInNewContext(await readFile(new URL('../src/' + file + '.js', import.meta.url), 'utf8'), context);
const core = context.HRCore;
const encode = text => new TextEncoder().encode(text);
const html = (path = '页面/中文.html', resources = []) => core.importSource({name: path.split('/').pop(), path, bytes: encode('\ufeff<!doctype html>\r\n<img src="../图片/图.png"><p>中文</p>')}, resources);
const create = data => context.HRHandoff.create(data, {type: 'uint8array'});

test('handoff contains byte-exact original and resources with lightweight metadata and concise task', async () => {
  const data = await html('页面/中文.html', [{path: '图片/图.png', bytes: new Uint8Array([0, 1, 255, 10]), mime: 'image/png'}, {path: 'review/TASK.md', bytes: encode('original resource'), mime: 'text/markdown'}, {path: 'README.md', bytes: encode('original readme'), mime: 'text/markdown'}]);
  const before = JSON.stringify(data);
  const result = await create(data);
  assert.equal(result.filename, '中文.agent-handoff.zip');
  const zip = await JSZip.loadAsync(result.bytes);
  assert.deepEqual(await zip.file(result.sourcePath).async('uint8array'), core.base64ToBytes(data.source.base64));
  assert.deepEqual(await zip.file('original/图片/图.png').async('uint8array'), new Uint8Array([0, 1, 255, 10]));
  assert.equal(await zip.file('original/review/TASK.md').async('string'), 'original resource');
  assert.equal(await zip.file('original/README.md').async('string'), 'original readme');
  const light = JSON.parse(await zip.file(result.annotationsPath).async('string'));
  assert.equal(light.source.path, data.source.path);
  assert.equal(light.source.base64, undefined);
  assert.ok(light.resources.every(resource => resource.base64 === undefined));
  assert.equal(light.format, 'html-review-annotations');
  await core.validateAnnotationExport(light);
  const task = await zip.file(result.taskPath).async('string');
  assert.ok(task.includes(result.sourcePath));
  assert.ok(task.includes(data.source.sha256));
  assert.ok(task.includes('html-review-results'));
  assert.match(task, /addedText.*实际新增/);
  assert.ok(task.length < 3000);
  assert.equal(JSON.stringify(data), before, 'packaging does not mutate workspace');
  assert.ok(!Object.keys(zip.files).some(path => /index|preview|html-review\.html/.test(path)));
});

test('binary DOCX and PDF originals are never decoded or altered', async () => {
  for (const [name, bytes] of [['中文.docx', new Uint8Array([0x50, 0x4b, 0, 255, 128])], ['中文.pdf', encode('%PDF-1.7\r\n%\u00ff\u0000\r\n')]]) {
    const data = await core.importSource({name, bytes});
    const result = await create(data);
    const zip = await JSZip.loadAsync(result.bytes);
    assert.deepEqual(await zip.file(result.sourcePath).async('uint8array'), bytes);
    assert.ok((await zip.file(result.taskPath).async('string')).includes(name.endsWith('docx') ? 'OOXML' : '页面指纹'));
  }
});

test('handoff ZIP contains the original anchor and previous exchanges for the next discussion round', async () => {
  const data = await html();
  const at = data.updatedAt;
  const target = {kind: 'text', quote: {exact: '中文'}, selector: 'p'};
  data.annotations.push({id: 'question', intent: 'discussion', kind: 'text', target,
    comment: '标题还需要什么？', createdAt: at, updatedAt: at, revision: 2, replies: [
      {id: 'previous-batch', author: 'agent', by: 'agent', text: '可以加上读者对象。', createdAt: at, revision: 1, annotationUpdatedAt: at},
      {id: 'followup', author: 'user', text: '能给个短一点的例子吗？', createdAt: at}
    ]});
  const discussionSource = {annotationId: 'question', replyId: 'previous-batch'};
  data.annotations.push({id: 'requested-change', intent: 'change', kind: 'text', target, discussionSource,
    comment: '在标题下加一句，说明本文供项目负责人阅读。', createdAt: at, updatedAt: at});
  const result = await create(data);
  const archive = await JSZip.loadAsync(result.bytes);
  const light = JSON.parse(await archive.file(result.annotationsPath).async('string'));
  assert.deepEqual(light.annotations[0].target, target);
  assert.deepEqual(light.annotations[0].replies, data.annotations[0].replies);
  assert.equal(light.annotations[0].taskState, 'updated');
  assert.equal(light.annotations[1].taskState, 'new');
  assert.deepEqual(light.annotations[1].discussionSource, discussionSource);
  assert.equal(light.annotations[1].comment, data.annotations[1].comment);
  const task = await archive.file(result.taskPath).async('string');
  assert.match(task, /intent=discussion.*status=replied/);
  assert.match(task, /discussionSource.*comment.*target.*以该条 ID 回报/);
});

test('unsafe paths cannot create traversal entries or ambiguous extracted files', async () => {
  for (const path of ['../page.html', '/page.html', 'C:/page.html', 'safe/../page.html', 'safe//page.html', 'bad\u0000.html', 'CON.html', 'safe/trailing./page.html', 'safe/question?.html']) {
    const data = await html();
    data.source.path = path;
    await assert.rejects(create(data));
  }
});

test('cross-platform filename and directory collisions reject without overwriting originals', async () => {
  for (const [path, resource] of [['page.html', 'PAGE.HTML'], ['é.html', 'e\u0301.html'], ['assets', 'assets/page.css']]) {
    const data = await html(path, [{path: resource, bytes: encode('resource'), mime: 'text/plain'}]);
    await assert.rejects(create(data), /冲突/);
  }
});

test('corrupt snapshots are rejected before producing a handoff', async () => {
  const data = await html();
  data.source.base64 = core.bytesToBase64(encode('tampered'));
  await assert.rejects(create(data), /完整性/);
});

test('download filename is safe even when source display name contains reserved or path characters', async () => {
  const data = await html();
  data.source.name = 'CON.docx';
  assert.equal((await create(data)).filename, '_CON.agent-handoff.zip');
  data.source.name = '../中文\\危?险.html';
  assert.equal((await create(data)).filename, '.._中文_危_险.agent-handoff.zip');
});

test('PPTX handoff and schema retain native targets and reject malformed or cross-format anchors', async () => {
  const presentation = new JSZip();
  presentation.file('[Content_Types].xml', '<Types/>');
  presentation.file('ppt/presentation.xml', '<presentation/>');
  presentation.file('ppt/slides/slide6.xml', '<sld><cNvPr id="3" name="验收标准"/></sld>');
  const bytes = await presentation.generateAsync({type: 'uint8array'});
  const data = await core.importSource({name: '演示.pptx', path: '计划/演示.pptx', bytes});
  assert.equal(data.schemaVersion, 4);
  const timestamp = '2026-10-02T00:00:00.000Z';
  const pptx = {adapterVersion: '1', sourceSha256: data.source.sha256};
  const slide = {id: '261', index: 6, part: 'ppt/slides/slide6.xml', title: '计划'};
  const object = {id: '3', type: 'text', name: '验收标准'};
  const targets = [
    {kind: 'text', quote: {exact: '📋验收', suffix: '下一项'}, pptx: {...pptx, slide, object, range: {start: 2, end: 6}}},
    {kind: 'element', pptx: {...pptx, slide, object: {...object, type: 'chart'}, sub: {type: 'chart-point', series: 1, point: 2, value: 30}}},
    {kind: 'region', pptx: {...pptx, slide, rect: [0.4, 0.5, 0.5, 0.4]}},
    {kind: 'page', scope: 'single-page', pptx: {...pptx, slide}},
    {kind: 'page', scope: 'whole-document', pptx},
  ];
  data.annotations = targets.map((target, i) => ({id: 'a' + i, kind: target.kind, comment: '请调整', target,
    createdAt: timestamp, updatedAt: timestamp, revision: 1, status: 'open', history: []}));
  await core.validateData(data);
  const handoff = await create(data);
  const archive = await JSZip.loadAsync(handoff.bytes);
  assert.equal(handoff.filename, '演示.agent-handoff.zip');
  assert.deepEqual(await archive.file(handoff.sourcePath).async('uint8array'), bytes);
  const light = JSON.parse(await archive.file(handoff.annotationsPath).async('string'));
  assert.equal(light.source.type, 'pptx');
  assert.equal(light.source.base64, undefined);
  assert.deepEqual(light.annotations.map(entry => entry.target), targets);
  await core.validateAnnotationExport(light);
  assert.match(await archive.file(handoff.taskPath).async('string'), /定位使用 target.pptx/);
  assert.match(core.createAgentTask(data), /计划\/演示.review-results.json/);
  for (const mutate of [
    record => {delete record.annotations[1].target.pptx.slide;},
    record => {record.annotations[2].target.pptx.rect[0] = 0.9;},
    record => {record.annotations[0].target.pptx.range.end = 5;},
    record => {record.annotations[1].target.pptx.object.preview = 'data:image/svg+xml;base64,QQ==';},
    record => {record.annotations[3].target.pptx.slide.part = 'ppt/slides/../content.xml';},
    record => {record.schemaVersion = 1; record.source.type = 'html';},
  ]) {
    const bad = structuredClone(light);
    mutate(bad);
    await assert.rejects(core.validateAnnotationExport(bad));
  }
  await assert.rejects(core.importSource({name: '演示.pptx', bytes: encode('wrong file')}), /ZIP/);
  const folder = await mkdtemp(path.join(tmpdir(), 'html-review-pptx-handoff-'));
  try {
    const filename = path.join(folder, '演示.pptx');
    const lightPath = path.join(folder, '演示.review.json');
    const resultPath = path.join(folder, '演示.review-results.json');
    await writeFile(filename, bytes);
    await writeFile(lightPath, JSON.stringify(light));
    assert.match(await readFile(await prepareReview(filename), 'utf8'), /"schemaVersion":4/);
    assert.match(await readFile(await prepareReview(lightPath), 'utf8'), /"format":"html-review-annotations","schemaVersion":4/);
    const inspection = await runPython(['scripts/inspect_review.py', lightPath, filename]);
    assert.match(inspection.stdout, /PPTX 幻灯片部件与对象证据/);
    assert.match(inspection.stdout, /"matchingObjectNames": \[\s+"验收标准"/);
    await runPython(['scripts/update_review.py', lightPath, '--id', 'a0', '--added-text', '新文字', '--output', resultPath]);
    assert.equal(JSON.parse(await readFile(resultPath, 'utf8')).results[0].addedText, '新文字');
  } finally {
    await rm(folder, {recursive: true, force: true});
  }
  const receipt = {format: 'html-review-results', schemaVersion: 1, batchId: 'pptx-result', results: [
    {id: 'a0', revision: 1, annotationUpdatedAt: timestamp, status: 'resolved', summary: '', addedText: '追加步骤'},
  ]};
  const result = core.applyAgentResults(data, receipt);
  assert.equal(result.data.annotations[0].history[0].addedText, '追加步骤');
});
