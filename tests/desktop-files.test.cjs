const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {LocalFiles} = require('../desktop/files.cjs');
const {isAbsolutePath, launchDocuments, unquotePath} = require('../desktop/paths.cjs');
const windows = process.platform === 'win32';
test('native file capabilities persist and stay within the selected tree', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'html-review-files-'));
  try {
    const folder = path.join(temporary, 'selected');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'document.html'), 'first');
    const sibling = path.join(temporary, 'selected-other');
    await fs.mkdir(sibling);
    await fs.writeFile(path.join(sibling, 'private.txt'), 'private');
    await fs.symlink(sibling, path.join(folder, 'escape'), windows ? 'junction' : 'dir');
    if (!windows) await fs.symlink(path.join(sibling, 'private.txt'), path.join(folder, 'escape.txt'));
    const store = path.join(temporary, 'grants.json');
    const files = new LocalFiles(store);
    await files.load();
    const directory = await files.grant(folder);
    const entries = await files.list(directory);
    assert.deepEqual(entries.map(entry => entry.name), ['document.html']);
    const handle = entries[0];
    assert.equal(Buffer.from((await files.read(handle)).bytes).toString(), 'first');
    assert.deepEqual(await files.resolve(directory, handle), ['document.html']);
    await assert.rejects(files.read({...handle, token: 'invented'}));
    for (const relative of ['../selected-other/private.txt', '/etc/passwd', 'sub/../../private.txt', 'sub\\private.txt', 'escape/private.txt', 'escape.txt']) await assert.rejects(files.read({...handle, relative}));
    const filename = path.join(folder, 'document.html');
    const duplicates = await Promise.all([files.grant(filename), files.grant(filename)]);
    const single = duplicates[0];
    assert.equal(single.token, duplicates[1].token);
    await assert.rejects(files.grant(folder, 'file'), /文档文件/);
    if (windows) {
      const aliasedFolder = folder.replace(/^[A-Z]:/, drive => drive.toLowerCase()).replaceAll('\\', '/');
      const alias = await files.grant(path.win32.join(aliasedFolder, 'DOCUMENT.HTML'));
      assert.equal(alias.token, single.token);
      assert.equal(await files.same({...handle, relative: 'DOCUMENT.HTML'}, single), true);
      assert.deepEqual(await files.resolve(directory, alias), ['document.html']);
      const entries = JSON.parse(await fs.readFile(store, 'utf8'));
      for (const [, grant] of entries) {
        grant.path = grant.path.replace(/^[A-Z]:/, drive => drive.toLowerCase()).replaceAll('\\', '/');
      }
      await fs.writeFile(store, JSON.stringify(entries));
      const migrated = new LocalFiles(store);
      await migrated.load();
      assert.equal(await migrated.same(handle, single), true);
      assert.deepEqual(await migrated.resolve(directory, alias), ['document.html']);
      for (const relative of ['C:document.html', 'document.html:stream', 'escape. /private.txt', 'escape\\private.txt']) {
        await assert.rejects(files.read({...handle, relative}), /无效的本地文件授权/);
      }
    }
    await assert.rejects(files.read({...single, relative: '../private.txt'}));
    await fs.writeFile(path.join(folder, 'document.html'), 'updated');
    const restarted = new LocalFiles(store);
    await restarted.load();
    assert.equal(Buffer.from((await restarted.read(handle)).bytes).toString(), 'updated');
    assert.equal(await restarted.same(handle, single), true);
    await fs.writeFile(path.join(temporary, 'another.txt'), 'another');
    const concurrent = await Promise.all([files.grant(path.join(sibling, 'private.txt')), files.grant(path.join(temporary, 'another.txt'))]);
    const reloaded = new LocalFiles(store);
    await reloaded.load();
    assert.equal(Buffer.from((await reloaded.read(concurrent[1])).bytes).toString(), 'another');
    const outside = concurrent[0];
    assert.equal(await files.resolve(directory, outside), null);
    await fs.writeFile(path.join(folder, 'too-large.pdf'), '');
    await fs.truncate(path.join(folder, 'too-large.pdf'), 101 * 1024 * 1024);
    const large = await files.grant(path.join(folder, 'too-large.pdf'));
    await assert.rejects(files.read(large), /100 MiB/);
  } finally { await fs.rm(temporary, {recursive: true, force: true}); }
});

test('file capabilities retry Windows rename contention and roll back failed writes', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'html-review-grants-'));
  try {
    const store = path.join(directory, 'grants.json');
    const files = new LocalFiles(store);
    const first = path.join(directory, 'first.html');
    const second = path.join(directory, 'second.html');
    await Promise.all([fs.writeFile(first, 'first'), fs.writeFile(second, 'second')]);
    const handle = await files.grant(first);
    const original = await fs.readFile(store, 'utf8');
    const rename = fs.rename;
    let rejectWrite = true;
    let attempts = 0;
    t.mock.method(fs, 'rename', (source, target) => {
      if (rejectWrite) throw Object.assign(new Error('write denied'), {code: 'EROFS'});
      attempts++;
      if (windows && attempts <= 2) throw Object.assign(new Error('file locked'), {code: 'EBUSY'});
      return rename(source, target);
    });
    await assert.rejects(files.grant(second), /write denied/);
    assert.equal(await fs.readFile(store, 'utf8'), original);
    assert.deepEqual((await fs.readdir(directory)).sort(), ['first.html', 'grants.json', 'second.html']);
    rejectWrite = false;
    const secondHandle = await files.grant(second);
    assert.equal(attempts, windows ? 3 : 1);
    const restarted = new LocalFiles(store);
    await restarted.load();
    assert.equal(Buffer.from((await restarted.read(handle)).bytes).toString(), 'first');
    assert.equal(Buffer.from((await restarted.read(secondHandle)).bytes).toString(), 'second');
  } finally { await fs.rm(directory, {recursive: true, force: true}); }
});

test('Windows launch and path picker accept quoted drive and UNC paths', () => {
  const cwd = 'C:\\Documents\\工作';
  const local = 'C:\\其他 文件\\评审.html';
  const unc = '\\\\fileserver\\共享 文件\\报告.pdf';
  assert.equal(isAbsolutePath(local, path.win32), true);
  assert.equal(isAbsolutePath(unc, path.win32), true);
  for (const relative of ['C:报告.pdf', '\\报告.pdf', '报告.pdf']) {
    assert.equal(isAbsolutePath(relative, path.win32), false);
  }
  assert.equal(unquotePath('"' + local + '"'), local);
  assert.equal(unquotePath("'" + unc + "'"), unc);
  assert.deepEqual(launchDocuments([
    '--no-sandbox', '--log-file=C:\\忽略.html', '--log-file', 'ignored.html', './相对 路径.docx',
    '"' + local + '"', unc, 'C:盘符相对.pdf', 'unknown.txt', '--', '-笔记.json',
  ], cwd, path.win32), [
    path.win32.join(cwd, '相对 路径.docx'), local, unc, path.win32.join(cwd, '-笔记.json'),
  ]);
  for (const missingCwd of ['', undefined]) {
    assert.deepEqual(launchDocuments(['relative.pdf', local, unc], missingCwd, path.win32), [local, unc]);
  }
});
