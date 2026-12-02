import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';

export const windows = process.platform === 'win32';
const run = promisify(execFile);

export async function openFromSystem(application, filenames, {profile, source, cwd, timeout = 30000} = {}) {
  if (!windows) {
    return application.evaluate(({app}, paths) => {
      for (const file of paths) app.emit('open-file', {preventDefault() {}}, file);
    }, filenames);
  }
  // Playwright starts Electron through cmd.exe on Windows. Ask the running
  // Electron process for its executable before launching the second instance.
  const executable = await application.evaluate(() => process.execPath);
  const relative = cwd ? filenames.map(filename => path.relative(cwd, filename)) : filenames;
  return run(executable, [
    ...(source ? [source] : []),
    '--user-data-dir=' + profile,
    ...relative
  ], {cwd, timeout, windowsHide: true});
}
