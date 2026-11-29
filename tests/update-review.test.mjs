import {runPython} from '../scripts/python.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, symlink, readdir, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, webcrypto} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const updater = path.join(root, 'scripts/update_review.py');
const inspector = path.join(root, 'scripts/inspect_review.py');
const update = (...args) => runPython([updater, ...args], {encoding: 'utf8'});
const timestamp = '2026-01-01T00:00:00.000Z';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function setup(t) {
  try { await runPython(['--version']); }
  catch (_) { t.skip('Python 3.8+ is unavailable; update_review.py tests are skipped.'); return null; }
  const dir = await mkdtemp(path.join(tmpdir(), 'html-review-results-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const sourceBytes = Buffer.from('<!doctype html><p>原始页面</p>');
  const data = {
    format: 'html-review', schemaVersion: 1, createdAt: timestamp, updatedAt: timestamp,
    source: {name: 'source.html', path: 'source.html', byteLength: sourceBytes.length,
      sha256: digest(sourceBytes), base64: sourceBytes.toString('base64'), encoding: 'utf-8', lastModified: null}, resources: [],
    annotations: [
      {id: 'one', kind: 'page', comment: '意见保持原样', createdAt: timestamp, updatedAt: timestamp, target: {kind: 'page', text: '整页'}},
      {id: 'two', kind: 'page', comment: '第二条', createdAt: timestamp, updatedAt: timestamp, revision: 3, status: 'open', target: {kind: 'page', text: '整页'}},
      {id: 'done', kind: 'page', comment: '已完成', createdAt: timestamp, updatedAt: timestamp, revision: 2, status: 'resolved', target: {kind: 'page', text: '整页'}}
    ]
  };
  const light = structuredClone(data);
  light.format = 'html-review-annotations';
  delete light.source.base64;
  const json = path.join(dir, 'source.review.json');
  const html = path.join(dir, 'source.review.html');
  const gzip = html + '.gz';
  const source = path.join(dir, 'source.html');
  const document = `<script id="html-review-data" type="application/json">${JSON.stringify(data)}</script>`;
  await Promise.all([writeFile(json, JSON.stringify(light)), writeFile(html, document), writeFile(gzip, gzipSync(document)), writeFile(source, sourceBytes)]);
  return {dir, data, light, json, html, gzip, source};
}

test('completion CLI accepts full, gzip and lightweight review after source changes and emits only guarded results', async t => {
  const f = await setup(t); if (!f) return;
  await writeFile(f.source, '<p>已经修改后的页面</p>');
  for (const [i, input] of [f.html, f.gzip, f.json].entries()) {
    const before = await readFile(input);
    const output = path.join(f.dir, `output-${i}.json`);
    const {stdout} = await update(input, '--id', 'two', '--id', 'one', '--summary', '统一标题层级。', '--output', output);
    assert.equal(stdout.trim(), await realpath(output));
    const raw = await readFile(output, 'utf8');
    const result = JSON.parse(raw);
    assert.equal(result.format, 'html-review-results');
    assert.equal(result.schemaVersion, 1);
    assert.match(result.batchId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(result.results.map(row => [row.id, row.revision]), [['two', 3], ['one', 1]]);
    for (const row of result.results) {
      assert.deepEqual(Object.keys(row).sort(), ['annotationUpdatedAt', 'at', 'by', 'id', 'revision', 'status', 'summary']);
      assert.equal(row.annotationUpdatedAt, timestamp);
      assert.equal(row.status, 'resolved');
      assert.equal(row.summary, '统一标题层级。');
      assert.equal(row.by, 'agent');
      assert.equal(Number.isNaN(Date.parse(row.at)), false);
    }
    assert.equal(raw.includes('base64'), false);
    assert.equal(raw.includes(f.data.source.base64), false);
    assert.equal(raw.includes('意见保持原样'), false);
    assert.deepEqual(await readFile(input), before);
  }
  assert.equal(await readFile(f.source, 'utf8'), '<p>已经修改后的页面</p>');
});

test('selection is explicit; pending selects only open annotations and explicit IDs can reopen completed work', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'source.review-results.json');
  await assert.rejects(update(f.json, '--output', output), error => error.code === 2);
  await update(f.json, '--pending', '--output', output);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')).results.map(row => row.id), ['one', 'two']);
  const batchId = JSON.parse(await readFile(output, 'utf8')).batchId;
  await update(f.json, '--id', 'done', '--status', 'open', '--by', 'reviewer', '--summary', '需要继续修改', '--output', output);
  const result = JSON.parse(await readFile(output, 'utf8'));
  assert.notEqual(result.batchId, batchId);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].status, 'open');
  assert.equal(result.results[0].by, 'reviewer');
  assert.equal((await readdir(f.dir)).some(name => name.startsWith('.review-results-')), false);
});

test('unknown, duplicate and ambiguous selections reject the entire output', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  for (const selection of [['--id', 'one', '--id', 'missing'], ['--id', 'one', '--id', 'one'], ['--pending', '--id', 'one']]) {
    await assert.rejects(update(f.json, ...selection, '--output', output));
    await assert.rejects(readFile(output), error => error.code === 'ENOENT');
  }
});

test('output protection preserves review, HTML, unrelated JSON and symbolic link targets', async t => {
  const f = await setup(t); if (!f) return;
  const unrelated = path.join(f.dir, 'unrelated.json');
  const linked = path.join(f.dir, 'linked.json');
  await writeFile(unrelated, '{"keep":"me"}');
  await symlink(unrelated, linked);
  for (const output of [f.json, f.html, f.source, unrelated, linked]) {
    const before = await readFile(output);
    await assert.rejects(update(f.json, '--id', 'one', '--output', output));
    assert.deepEqual(await readFile(output), before);
  }
});

test('corrupt snapshots, invalid annotation metadata and overlong result text leave earlier results untouched', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  await update(f.json, '--id', 'one', '--output', output);
  const before = await readFile(output);
  for (const mutate of [
    data => { data.source.base64 = Buffer.from('tampered').toString('base64'); },
    data => { data.annotations[0].revision = 0; },
    data => { data.annotations[0].revision = true; },
    data => { data.annotations[0].status = 'other'; },
    data => { data.annotations[0].updatedAt = 'invalid'; },
    data => { data.annotations[1].id = 'one'; },
    data => { data.annotations[0].history = [{revision: 1, status: 'resolved'}]; }
  ]) {
    const data = structuredClone(f.data); mutate(data);
    const bad = path.join(f.dir, 'bad.review.html');
    await writeFile(bad, `<script id="html-review-data" type="application/json">${JSON.stringify(data)}</script>`);
    await assert.rejects(update(bad, '--id', 'one', '--output', output));
    assert.deepEqual(await readFile(output), before);
  }
  for (const args of [['--summary', 'x'.repeat(4001)], ['--summary', '😀'.repeat(2001)], ['--by', 'x'.repeat(201)], ['--by', '😀'.repeat(101)], ['--by', '   ']]) {
    await assert.rejects(update(f.json, '--id', 'one', ...args, '--output', output));
    assert.deepEqual(await readFile(output), before);
  }
});

test('lifecycle history rejects duplicate batches, backward/future revisions, invalid guards and exhausted history', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  const event = {batchId: 'batch-1', revision: 1, status: 'open', summary: '', by: 'agent', at: timestamp};
  for (const history of [
    [event, event],
    [{...event, revision: 2}, {...event, batchId: 'batch-2', revision: 1}],
    [{...event, revision: 4}],
    [{...event, by: '  '}],
    [{...event, batchId: '  '}],
    [{...event, annotationUpdatedAt: 'invalid'}],
    Array.from({length: 501}, (_, i) => ({...event, batchId: 'batch-' + i}))
  ]) {
    const light = structuredClone(f.light);
    light.annotations[1].history = history;
    await writeFile(f.json, JSON.stringify(light));
    await assert.rejects(update(f.json, '--id', 'two', '--output', output));
    await assert.rejects(readFile(output), error => error.code === 'ENOENT');
  }
  const light = structuredClone(f.light);
  light.annotations[1].history = Array.from({length: 500}, (_, i) => ({...event, batchId: 'batch-' + i}));
  await writeFile(f.json, JSON.stringify(light));
  await assert.rejects(update(f.json, '--id', 'two', '--output', output), error => /已达 500 条/.test(error.stderr));
  // The valid 500-event review remains inspectable, though another event cannot fit.
  await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
});

test('pending on a fully completed review fails instead of writing an unimportable empty batch', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  for (const annotation of f.light.annotations) annotation.status = 'resolved';
  await writeFile(f.json, JSON.stringify(f.light));
  await assert.rejects(update(f.json, '--pending', '--output', output), error => /没有可回报/.test(error.stderr));
  await assert.rejects(readFile(output), error => error.code === 'ENOENT');
});

test('Python result batch applies in browser core without altering opinions and replay remains safe after user edits', async t => {
  const f = await setup(t); if (!f) return;
  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  await core.validateData(f.data);
  const output = path.join(f.dir, 'results.json');
  await update(f.json, '--id', 'one', '--id', 'two', '--summary', '完成并验证', '--output', output);
  const patch = JSON.parse(await readFile(output, 'utf8'));
  const before = JSON.stringify(f.data);
  const first = core.applyAgentResults(f.data, patch);
  assert.equal(first.applied, 2);
  assert.equal(first.skipped, 0);
  assert.equal(JSON.stringify(f.data), before);
  for (const annotation of first.data.annotations.slice(0, 2)) {
    const original = f.data.annotations.find(row => row.id === annotation.id);
    assert.equal(annotation.comment, original.comment);
    assert.equal(JSON.stringify(annotation.target), JSON.stringify(original.target));
    assert.equal(annotation.updatedAt, original.updatedAt);
    assert.equal(annotation.revision, original.revision || 1);
    assert.equal(annotation.status, 'resolved');
    assert.equal(annotation.history[0].batchId, patch.batchId);
    assert.equal(annotation.history[0].at, patch.results[0].at);
  }
  await core.validateData(first.data);
  const edited = JSON.parse(JSON.stringify(first.data));
  edited.annotations[0].revision++;
  edited.annotations[0].status = 'open';
  edited.annotations[0].comment = '用户修改了意见';
  edited.annotations[0].updatedAt = '2026-01-02T00:00:00.000Z';
  const replay = core.applyAgentResults(edited, patch);
  assert.equal(replay.applied, 0);
  assert.equal(replay.skipped, 2);
  assert.equal(replay.data.annotations[0].status, 'open');
  assert.equal(replay.data.annotations[0].comment, '用户修改了意见');
  assert.throws(() => core.applyAgentResults(edited, {...patch, batchId: 'another-batch'}), /过期/);
});

test('inspector displays normalized defaults and new, updated, pending and completed task states', async t => {
  const f = await setup(t); if (!f) return;
  const event = {batchId: 'batch-1', revision: 1, status: 'open', summary: '仍需修改', by: 'agent', at: timestamp};
  f.light.annotations[1].history = [event];
  f.light.annotations.push({...structuredClone(f.light.annotations[0]), id: 'pending', history: [event]});
  await writeFile(f.json, JSON.stringify(f.light));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  const normalized = stdout.replace(/\r\n/g, '\n');
  const annotations = JSON.parse(normalized.slice(normalized.indexOf('[\n'), normalized.lastIndexOf('\n]') + 2));
  assert.deepEqual(annotations.map(row => row.taskState), ['new', 'updated', 'completed', 'pending']);
  assert.deepEqual([annotations[0].revision, annotations[0].status, annotations[0].history], [1, 'open', []]);
  assert.equal(annotations[0].comment, f.light.annotations[0].comment);
  assert.deepEqual(annotations[0].target, f.light.annotations[0].target);
});

test('replacement text survives the CLI, result import and annotation backup without changing the original target', async t => {
  const f = await setup(t); if (!f) return;
  const target = {kind: 'text', selector: 'p', text: '原始页面', quote: {exact: '原始页面'}};
  f.data.annotations[0] = {...f.data.annotations[0], kind: 'text', target};
  f.light.annotations[0] = structuredClone(f.data.annotations[0]);
  await writeFile(f.json, JSON.stringify(f.light));
  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  const output = path.join(f.dir, 'results.json');
  const replacementText = '改好的句子 😀';
  await update(f.json, '--id', 'one', '--replacement-text', replacementText, '--output', output);
  const patch = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(patch.results[0].replacementText, replacementText);
  const {data} = core.applyAgentResults(f.data, patch);
  assert.deepEqual(data.annotations[0].target, target);
  await core.validateData(data);
  assert.equal(core.applyAgentResults(data, patch).skipped, 1);
  assert.throws(() => core.applyAgentResults(data, {...patch, results: [{...patch.results[0], replacementText: '冲突文案'}]}), /冲突/);
  assert.throws(() => core.applyAgentResults(f.data, {...patch, results: [{...patch.results[0], replacementText: null}]}), /改后文字/);
  await writeFile(f.json, core.serialize(core.createAnnotationExport(data)));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  assert.match(stdout, /"replacementText": "改好的句子 😀"/);
  for (const args of [
    ['--pending', '--replacement-text', replacementText],
    ['--id', 'one', '--id', 'two', '--replacement-text', replacementText],
    ['--id', 'one', '--status', 'open', '--replacement-text', replacementText],
    ['--id', 'one', '--replacement-text', '   '],
    ['--id', 'one', '--replacement-text', '😀'.repeat(3001)]
  ]) {
    await assert.rejects(update(f.json, ...args, '--output', output), error => /改后文字/.test(error.stderr));
  }
});

test('deletion reports survive CLI and backup, and reject incompatible or conflicting fields', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  await update(f.json, '--id', 'one', '--deleted', '--output', output);
  const patch = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(patch.results[0].changeType, 'deleted');
  assert.equal(Object.hasOwn(patch.results[0], 'replacementText'), false);

  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  const {data} = core.applyAgentResults(f.data, patch);
  assert.equal(data.annotations[0].history[0].changeType, 'deleted');
  assert.deepEqual(data.annotations[0].target, f.data.annotations[0].target);
  await core.validateData(data);
  assert.equal(core.applyAgentResults(data, patch).skipped, 1);
  const {changeType, ...resultWithoutDeletion} = patch.results[0];
  assert.throws(() => core.applyAgentResults(data, {...patch, results: [resultWithoutDeletion]}), /冲突/);
  for (const invalid of [{status: 'open'}, {changeType: 'other'}, {replacementText: '新文字'}]) {
    const results = [{...patch.results[0], ...invalid}];
    assert.throws(() => core.applyAgentResults(f.data, {...patch, results}), /删除回报/);
  }
  await writeFile(f.json, core.serialize(core.createAnnotationExport(data)));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  assert.match(stdout, /"changeType": "deleted"/);
  for (const args of [
    ['--pending'], ['--id', 'one', '--id', 'two'], ['--id', 'one', '--status', 'open'],
    ['--id', 'one', '--replacement-text', '新文字']
  ]) {
    await assert.rejects(update(f.json, ...args, '--deleted', '--output', output));
  }
});

test('added text survives CLI, result import and annotation backup with the original anchor intact', async t => {
  const f = await setup(t); if (!f) return;
  const output = path.join(f.dir, 'results.json');
  const addedText = '新增说明 😀\n保留第二行的空格。';
  await update(f.json, '--id', 'one', '--added-text', addedText, '--output', output);
  const patch = JSON.parse(await readFile(output, 'utf8'));
  const result = patch.results[0];
  assert.equal(result.addedText, addedText);

  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  const {data} = core.applyAgentResults(f.data, patch);
  assert.equal(data.annotations[0].history[0].addedText, addedText);
  assert.deepEqual(data.annotations[0].target, f.data.annotations[0].target);
  await core.validateData(data);
  assert.equal(core.applyAgentResults(data, patch).skipped, 1);
  assert.throws(() => core.applyAgentResults(data, {...patch, results: [{...result, addedText: '另一个新增段落'}]}), /冲突/);
  for (const invalid of [
    {status: 'open'}, {addedText: null}, {addedText: '   '}, {addedText: '😀'.repeat(3001)},
    {replacementText: '改写文字'}, {changeType: 'deleted'}
  ]) {
    assert.throws(() => core.applyAgentResults(f.data, {...patch, results: [{...result, ...invalid}]}), /新增文字/);
  }
  await writeFile(f.json, core.serialize(core.createAnnotationExport(data)));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  assert(stdout.includes(`"addedText": ${JSON.stringify(addedText)}`));
  for (const args of [
    ['--pending', '--added-text', addedText],
    ['--id', 'one', '--id', 'two', '--added-text', addedText],
    ['--id', 'one', '--status', 'open', '--added-text', addedText],
    ['--id', 'one', '--added-text', '😀'.repeat(3001)],
    ['--id', 'one', '--added-text', addedText, '--deleted'],
    ['--id', 'one', '--added-text', addedText, '--replacement-text', '改写文字'],
  ]) {
    await assert.rejects(update(f.json, ...args, '--output', output));
  }
});

test('discussion replies and follow-ups stay anchored across CLI, result imports and handoff copies', async t => {
  const f = await setup(t); if (!f) return;
  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  const question = f.data.annotations[0];
  question.intent = 'discussion';
  question.comment = '这个位置需要说明原因吗？';
  const asJson = value => JSON.parse(JSON.stringify(value));
  const writeLight = data => writeFile(f.json, core.serialize(core.createAnnotationExport(data)));
  await writeLight(f.data);
  const output = path.join(f.dir, 'discussion.json');
  const summary = '建议先说明原因，读者更容易理解后面的限制。';
  const makeReply = reply => update(f.json, '--id', 'one', '--status', 'replied', '--summary', reply, '--output', output);
  await update(f.json, '--pending', '--output', output);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')).results.map(result => result.id), ['two']);
  await assert.rejects(update(f.json, '--id', 'one', '--output', output), error => /讨论须使用 replied/.test(error.stderr));
  await assert.rejects(makeReply(' '), error => /填写回复/.test(error.stderr));
  await makeReply(summary);
  const originalPatch = JSON.parse(await readFile(output, 'utf8'));
  const first = core.applyAgentResults(f.data, originalPatch);
  assert.equal(first.replied, 1);
  assert.equal(first.applied, 1);
  assert.deepEqual(asJson(first.data.annotations[0].target), question.target);
  assert.equal(first.data.annotations[0].comment, question.comment);
  assert.equal(first.data.annotations[0].status, 'open');
  assert.equal(first.data.annotations[0].history.length, 0);
  assert.equal(core.discussionAwaitingReply(first.data.annotations[0]), false);
  assert.equal(core.taskState(first.data.annotations[0]), 'completed');
  assert.deepEqual(asJson(first.data.annotations[0].replies[0]), {
    id: originalPatch.batchId, author: 'agent', text: summary, createdAt: originalPatch.results[0].at,
    by: 'agent', revision: 1, annotationUpdatedAt: question.updatedAt
  });
  assert.equal(core.applyAgentResults(first.data, originalPatch).skipped, 1);
  assert.throws(() => core.applyAgentResults(first.data, {...originalPatch, batchId: 'new-batch'}), /已有回复/);
  assert.throws(() => core.applyAgentResults(first.data, {...originalPatch,
    results: [{...originalPatch.results[0], summary: '覆盖回复'}]}), /冲突/);
  assert.throws(() => core.applyAgentResults(f.data, {...originalPatch,
    results: [{...originalPatch.results[0], changeType: 'deleted'}]}), /删除回报/);
  await core.validateData(first.data);
  await core.validateAnnotationExport(core.createAnnotationExport(first.data));
  await writeLight(first.data);
  await assert.rejects(makeReply('本轮已有回复'), error => /已有回复/.test(error.stderr));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  assert.match(stdout, /读者更容易理解后面的限制/);
  const next = asJson(first.data);
  const nextQuestion = next.annotations[0];
  nextQuestion.revision++;
  nextQuestion.updatedAt = '2026-01-02T00:00:00.000Z';
  nextQuestion.replies.push({id: 'user-followup', author: 'user', text: '可以举两个例子吗？', createdAt: nextQuestion.updatedAt});
  assert.equal(core.discussionAwaitingReply(nextQuestion), true);
  assert.equal(core.taskState(nextQuestion), 'updated');
  assert.equal(core.applyAgentResults(next, originalPatch).skipped, 1);
  assert.throws(() => core.applyAgentResults(next, {...originalPatch, batchId: 'not-the-old-batch'}), /过期/);
  await writeLight(next);
  await makeReply('示例一和示例二。');
  const nextPatch = JSON.parse(await readFile(output, 'utf8'));
  const mixed = {...nextPatch, results: [...nextPatch.results, {id: 'two', revision: 3, annotationUpdatedAt: timestamp,
    status: 'resolved', summary: '第二条已完成'}]};
  const complete = core.applyAgentResults(next, mixed);
  await core.validateData(complete.data);
  assert.equal(complete.applied, 2);
  assert.equal(complete.replied, 1);
  assert.equal(complete.data.annotations[0].replies.length, 3);
  assert.equal(complete.data.annotations[1].status, 'resolved');
  assert.equal(core.applyAgentResults(complete.data, mixed).skipped, 2);
  assert.throws(() => core.applyAgentResults(complete.data, nextPatch), /范围发生冲突/);
  const task = core.createAgentTask(complete.data);
  assert.match(task, /status=replied/);
  assert.match(task, /可以举两个例子吗/);
  assert.match(task, /示例一和示例二/);
  const malformed = asJson(complete.data);
  malformed.annotations[0].replies.at(-1).revision = 1;
  await assert.rejects(core.validateData(malformed), /回复版本无效/);
  await writeLight(malformed);
  await assert.rejects(runPython([inspector, f.json, f.source], {encoding: 'utf8'}), error => /回复版本无效/.test(error.stderr));
});

test('a change requested from a discussion stays independently actionable when the discussion is gone', async t => {
  const f = await setup(t); if (!f) return;
  const context = {crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, URL, btoa, atob};
  vm.runInNewContext(await readFile(path.join(root, 'src/core.js'), 'utf8'), context);
  const core = context.HRCore;
  const discussionSource = {annotationId: 'deleted-discussion', replyId: 'agent-reply'};
  const change = f.data.annotations[0];
  change.discussionSource = discussionSource;
  change.comment = '先说明试点范围。';
  const light = core.createAnnotationExport(f.data);
  await core.validateData(f.data);
  await core.validateAnnotationExport(light);
  assert.deepEqual(light.annotations[0].discussionSource, discussionSource);
  assert.match(core.createAgentTask(f.data), /discussionSource.*comment.*target.*以该条 ID 回报/);
  await writeFile(f.json, core.serialize(light));
  const {stdout} = await runPython([inspector, f.json, f.source], {encoding: 'utf8'});
  assert.match(stdout, /deleted-discussion/);
  const output = path.join(f.dir, 'accepted-change.json');
  await update(f.json, '--id', change.id, '--summary', '已补充范围。', '--output', output);
  const results = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(results.results[0].status, 'resolved');
  assert.equal(results.results[0].id, change.id);
  const updated = core.applyAgentResults(f.data, results).data.annotations[0];
  assert.deepEqual(updated.discussionSource, discussionSource);
  assert.equal(updated.comment, change.comment);
  for (const invalid of [null, {annotationId: change.id, replyId: 'agent-reply'},
    {annotationId: 'x', replyId: ' '}, {annotationId: 'x', replyId: '🗨'.repeat(101)}]) {
    const malformed = structuredClone(f.data);
    malformed.annotations[0].discussionSource = invalid;
    await assert.rejects(core.validateData(malformed), /来源/);
    await writeFile(f.json, core.serialize(core.createAnnotationExport(malformed)));
    await assert.rejects(runPython([inspector, f.json, f.source], {encoding: 'utf8'}), error => /来源/.test(error.stderr));
  }
  change.intent = 'discussion';
  await assert.rejects(core.validateData(f.data), /来源讨论无效/);
});
