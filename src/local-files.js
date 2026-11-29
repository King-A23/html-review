/* Read-only associations with user-selected local files. Never exported in review copies. */
(function (global) {
  'use strict';
  const paths = new WeakMap();
  const desktop = global.HRDesktop;
  const handles = new WeakMap();
  function nativeHandle(descriptor) {
    if (!descriptor || descriptor.desktop !== true || !['file', 'directory'].includes(descriptor.kind)) return null;
    const handle = {kind: descriptor.kind, name: descriptor.name,
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      isSameEntry: other => desktop.same(descriptor, handles.get(other))};
    if (handle.kind === 'file') handle.getFile = async () => {
      const result = await desktop.read(descriptor);
      return new File([result.bytes], result.name, {lastModified: result.lastModified});
    };
    else {
      handle.entries = async function* () {
        for (const child of await desktop.list(descriptor)) yield [child.name, nativeHandle(child)];
      };
      handle.getFileHandle = async name => {
        if (typeof name !== 'string' || !name || /[\\/]/.test(name) || ['.', '..'].includes(name)) throw new Error('无效文件名。');
        return nativeHandle({...descriptor, kind: 'file', name, relative: [descriptor.relative, name].filter(Boolean).join('/')});
      };
      handle.resolve = other => desktop.resolve(descriptor, handles.get(other));
    }
    handles.set(handle, descriptor);
    return handle;
  }
  function snapshot(access) {
    if (!desktop || !access) return access;
    return {...access, fileHandle: access.fileHandle ? handles.get(access.fileHandle) : undefined,
      directoryHandle: access.directoryHandle ? handles.get(access.directoryHandle) : undefined};
  }
  async function pickNative(method) {
    const descriptor = await desktop[method]();
    if (!descriptor) throw new DOMException('已取消选择。', 'AbortError');
    return method === 'pickDirectory' ? nativeHandle(descriptor) : [nativeHandle(descriptor)];
  }
  function path(file) {
    if (paths.has(file)) return paths.get(file);
    const value = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    return file.webkitRelativePath ? value.split('/').slice(1).join('/') : value;
  }
  function valid(access) {
    if (!access || typeof access !== 'object') return null;
    if (desktop && (access.fileHandle?.desktop || access.directoryHandle?.desktop)) {
      access = {...access, fileHandle: nativeHandle(access.fileHandle), directoryHandle: nativeHandle(access.directoryHandle)};
    }
    const file = access.fileHandle;
    const directory = access.directoryHandle;
    if (file && (file.kind !== 'file' || typeof file.getFile !== 'function')) return null;
    if (directory && (directory.kind !== 'directory' || typeof directory.getFileHandle !== 'function')) return null;
    if (!file && !directory) return null;
    if (directory && (typeof access.entryPath !== 'string' || !access.entryPath || /(^|\/)\.\.?($|\/)|^\/|\\/.test(access.entryPath))) return null;
    return access;
  }
  async function permission(handle) {
    if (typeof handle.queryPermission !== 'function') return;
    if (await handle.queryPermission({mode: 'read'}) === 'granted') return;
    if (await handle.requestPermission({mode: 'read'}) !== 'granted') {
      throw new Error('未获得读取权限，当前页面、批注和草稿已保留。再次重载时可重新授权。');
    }
  }
  async function directoryFiles(handle) {
    const files = [];
    let bytes = 0;
    async function visit(directory, prefix) {
      for await (const [name, child] of directory.entries()) {
        const relative = prefix + name;
        if (child.kind === 'directory') await visit(child, relative + '/');
        else {
          const file = await child.getFile();
          bytes += file.size;
          if (files.length >= 500 || bytes > 50 * 1024 * 1024) throw new Error('文件夹最多 500 个文件、合计最多 50 MiB。请选择只包含页面所需资源的目录。');
          paths.set(file, relative);
          files.push(file);
        }
      }
    }
    await visit(handle, '');
    return files;
  }
  global.HRLocalFiles = Object.freeze({
    path, valid, permission, directoryFiles, snapshot, nativeHandle,
    canPickFile: () => Boolean(desktop) || typeof global.showOpenFilePicker === 'function',
    canPickDirectory: () => Boolean(desktop) || typeof global.showDirectoryPicker === 'function',
    pickFile: (byPath = false) => desktop ? pickNative(byPath ? 'pickByPath' : 'pickFile') : global.showOpenFilePicker({id: 'html-review-source', multiple: false,
      types: [{description: 'HTML / DOCX / PPTX / PDF 文档或批注', accept: {'text/html': ['.html', '.htm', '.xhtml'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':['.docx'],'application/vnd.openxmlformats-officedocument.presentationml.presentation':['.pptx'],'application/pdf':['.pdf'],'application/json':['.json']}}]}),
    pickDirectory: () => desktop ? pickNative('pickDirectory') : global.showDirectoryPicker({id: 'html-review-resources', mode: 'read'})
  });
})(window);
