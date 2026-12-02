const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const isWindows = process.platform === 'win32';

function pathKey(filename) {
  if (!isWindows) return filename;
  const normalized = path.normalize(filename);
  const root = path.parse(normalized).root;
  // The volume is case-insensitive. Keep canonical components exact for NTFS
  // directories with case sensitivity enabled.
  return root.toLowerCase() + normalized.slice(root.length);
}

function relativeWithin(parent, child) {
  const root = pathKey(parent);
  const target = pathKey(child);
  if (root === target) return '';
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return target.startsWith(prefix) ? target.slice(prefix.length) : null;
}

async function persistGrants(store, grants) {
  const temporary = store + '.' + randomUUID() + '.tmp';
  try {
    await fs.mkdir(path.dirname(store), {recursive: true});
    await fs.writeFile(temporary, JSON.stringify([...grants]), {mode: 0o600, flag: 'wx'});
    for (let wait = 20; ; wait *= 2) {
      try {
        await fs.rename(temporary, store);
        break;
      } catch (error) {
        // Windows readers and antivirus can briefly deny a replacement.
        if (!isWindows || wait > 640 || !['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
        await delay(wait);
      }
    }
  } catch (error) {
    await fs.rm(temporary, {force: true}).catch(() => {});
    throw error;
  }
}

// Only opaque capabilities issued by a native picker or Finder can read files.
class LocalFiles {
  constructor(store) { this.store = store; this.grants = new Map(); this.writes = Promise.resolve(); }
  async load() {
    try {
      const entries = JSON.parse(await fs.readFile(this.store, 'utf8'));
      for (const [token, grant] of entries) {
        if (typeof token === 'string' && ['file', 'directory'].includes(grant.kind) && path.isAbsolute(grant.path)) this.grants.set(token, grant);
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  async grant(filename, expectedKind) {
    const canonical = await fs.realpath(filename);
    const info = await fs.stat(canonical);
    const kind = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : null;
    if (expectedKind === 'file' && kind !== 'file') throw new Error('请选择具体的文档文件。要打开文件夹，请使用「导入文件夹」。');
    if (!kind || (expectedKind && expectedKind !== kind)) throw new Error('请选择普通文件或文件夹。');
    // Publish a new token only after the on-disk replacement succeeds.
    const persist = this.writes.catch(() => {}).then(async () => {
      const existing = [...this.grants].find(([, grant]) => pathKey(grant.path) === pathKey(canonical) && grant.kind === kind);
      if (existing) return existing[0];
      const token = randomUUID();
      const grants = new Map(this.grants).set(token, {path: canonical, kind});
      await persistGrants(this.store, grants);
      this.grants = grants;
      return token;
    });
    this.writes = persist;
    const token = await persist;
    return {desktop: true, token, relative: '', kind, name: path.basename(canonical)};
  }
  async locate(handle) {
    const grant = this.grants.get(handle?.token);
    const relative = handle?.relative;
    if (!grant || typeof relative !== 'string' || relative.includes('\\') || relative.includes('\0') || path.isAbsolute(relative) || relative.split('/').some(part => part === '..' || part === '.')) throw new Error('无效的本地文件授权。');
    // Capability paths use forward slashes. Windows also reserves colon for
    // drive syntax and alternate data streams, and aliases trailing dots/spaces.
    if (isWindows && (relative.includes(':') || relative.split('/').some(part => /[. ]$/.test(part)))) throw new Error('无效的本地文件授权。');
    if (grant.kind === 'file' && relative !== '') throw new Error('文件授权不能读取其他路径。');
    const filename = await fs.realpath(path.join(grant.path, relative));
    if (relativeWithin(grant.path, filename) === null) throw new Error('不能读取授权文件夹外的资源。');
    const info = await fs.stat(filename);
    return {filename, info};
  }
  async read(handle) {
    const {filename, info} = await this.locate(handle);
    if (!info.isFile() || info.size > 100 * 1024 * 1024) throw new Error('请选择不超过 100 MiB 的普通文件。');
    // The descriptor check also bounds concurrent growth before allocating memory.
    const file = await fs.open(filename, 'r');
    try {
      const current = await file.stat();
      if (!current.isFile() || current.size > 100 * 1024 * 1024) throw new Error('文件超过 100 MiB。');
      const bytes = Buffer.alloc(current.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!read.bytesRead) break;
        offset += read.bytesRead;
      }
      return {name: path.basename(filename), bytes: new Uint8Array(bytes.subarray(0, offset)), lastModified: current.mtimeMs};
    } finally { await file.close(); }
  }
  async list(handle) {
    const {filename, info} = await this.locate(handle);
    if (!info.isDirectory()) throw new Error('请选择文件夹。');
    const entries = await fs.readdir(filename, {withFileTypes: true});
    if (entries.length > 500) throw new Error('文件夹最多 500 个文件。');
    // Symlinks are deliberately skipped; never walk outside the granted tree.
    return entries.filter(entry => entry.isFile() || entry.isDirectory()).map(entry => ({desktop: true, token: handle.token,
      relative: [handle.relative, entry.name].filter(Boolean).join('/'), name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file'}));
  }
  async resolve(directory, file) {
    const parent = await this.locate(directory);
    const child = await this.locate(file);
    if (!parent.info.isDirectory()) return null;
    const relative = relativeWithin(parent.filename, child.filename);
    return relative === null ? null : relative.split(path.sep).filter(Boolean);
  }
  async same(first, second) { return pathKey((await this.locate(first)).filename) === pathKey((await this.locate(second)).filename); }
}
module.exports = {LocalFiles};
