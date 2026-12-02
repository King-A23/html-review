import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';

export const windows = process.platform === 'win32';
const run = promisify(execFile);

export function openFromSystem(application, filenames, {profile, source, cwd} = {}) {
  if (!windows) {
    return application.evaluate(({app}, paths) => {
      for (const file of paths) app.emit('open-file', {preventDefault() {}}, file);
    }, filenames);
  }
  // Start the real second process to exercise Windows argument quoting and the
  // working directory that Electron forwards over its single-instance lock.
  const relative = cwd ? filenames.map(filename => path.relative(cwd, filename)) : filenames;
  return run(application.process().spawnfile, [
    ...(source ? [source] : []),
    '--user-data-dir=' + profile,
    ...relative
  ], {cwd, timeout: 30000, windowsHide: true});
}
