const path = require('node:path');

const documentExtensions = ['html', 'htm', 'xhtml', 'docx', 'pptx', 'pdf', 'json'];
const isDocument = filename => documentExtensions.includes(path.extname(filename).slice(1).toLowerCase());

function unquotePath(value) {
  return /^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value;
}

function isAbsolutePath(filename, paths = path) {
  if (typeof filename !== 'string') return false;
  if (paths === path.win32) {
    // A leading slash alone is relative to the current drive on Windows.
    return /^[a-z]:[\\/]|^[\\/]{2}[^\\/?.][^\\/]*[\\/][^\\/]+/i.test(filename);
  }
  return paths.isAbsolute(filename);
}

function launchDocuments(args, workingDirectory, paths = path) {
  const filenames = new Set();
  const hasWorkingDirectory = isAbsolutePath(workingDirectory, paths);
  let flags = true;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (flags && argument === '--') {
      flags = false;
      continue;
    }
    const filename = unquotePath(argument);
    if (flags && filename.startsWith('-')) {
      // Electron and Chromium switches normally put values in the same argument.
      if (['--user-data-dir', '--log-file'].includes(filename) && !args[index + 1]?.startsWith('-')) index++;
      continue;
    }
    if (!isDocument(filename) || filename.includes('\0')) continue;
    if (isAbsolutePath(filename, paths)) {
      filenames.add(paths.normalize(filename));
    } else if (hasWorkingDirectory && !(paths === path.win32 && /^(?:[a-z]:|[\\/])/i.test(filename))) {
      // A second instance with no usable working directory cannot resolve relative files.
      filenames.add(paths.resolve(workingDirectory, filename));
    }
  }
  return [...filenames];
}

module.exports = {documentExtensions, isAbsolutePath, isDocument, launchDocuments, unquotePath};
