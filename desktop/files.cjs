const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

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
  async grant(filename) {
    const canonical = await fs.realpath(filename);
    const info = await fs.stat(canonical);
    const kind = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : null;
    if (!kind) throw new Error('请选择普通文件或文件夹。');
    let token = [...this.grants].find(([, grant]) => grant.path === canonical && grant.kind === kind)?.[0];
    if (!token) {
      token = randomUUID(); this.grants.set(token, {path: canonical, kind});
      await fs.mkdir(path.dirname(this.store), {recursive: true});
      const persist = this.writes.catch(() => {}).then(async () => {
        const temporary = this.store + '.tmp';
        await fs.writeFile(temporary, JSON.stringify([...this.grants]), {mode: 0o600});
        await fs.rename(temporary, this.store);
      });
      this.writes = persist;
      await persist;
    }
    return {desktop: true, token, relative: '', kind, name: path.basename(canonical)};
  }
  async locate(handle) {
    const grant = this.grants.get(handle?.token);
    const relative = handle?.relative;
    if (!grant || typeof relative !== 'string' || relative.includes('\\') || relative.includes('\0') || path.isAbsolute(relative) || relative.split('/').some(part => part === '..' || part === '.')) throw new Error('无效的本地文件授权。');
    if (grant.kind === 'file' && relative !== '') throw new Error('文件授权不能读取其他路径。');
    const filename = await fs.realpath(path.join(grant.path, relative));
    const inside = path.relative(grant.path, filename);
    if (inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) throw new Error('不能读取授权文件夹外的资源。');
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
    const relative = path.relative(parent.filename, child.filename);
    return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ? null : relative.split(path.sep).filter(Boolean);
  }
  async same(first, second) { return (await this.locate(first)).filename === (await this.locate(second)).filename; }
}
module.exports = {LocalFiles};
