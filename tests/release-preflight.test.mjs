import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateRelease} from '../scripts/verify_release.mjs';
function fixture(version = '0.2.0') {
  const sha = 'a'.repeat(40);
  const contents = {'html-review.html': Buffer.from(`<meta name="html-review-version" content="${version}">`), [`html-review-v${version}.zip`]: Buffer.from('frozen ZIP')};
  contents['SHA256SUMS.txt'] = Buffer.from(Object.entries(contents).map(([name, value]) => `${createHash('sha256').update(value).digest('hex')}  ${name}\n`).join(''));
  return {version, sha, release: {tagName: `v${version}`, isDraft: true, targetCommitish: sha, assets: Object.entries(contents).map(([name, data]) => ({name, state: 'uploaded', size: data.length, digest: 'sha256:' + createHash('sha256').update(data).digest('hex')}))}, ciRuns: [{headSha: sha, status: 'completed', conclusion: 'success'}], files: Object.fromEntries(Object.entries(contents).map(([name, value]) => [name, {local: value, remote: Buffer.from(value)}]))};
}
test('release preflight accepts a frozen draft and a matching public tag', () => {
  const input = fixture(); assert.equal(validateRelease(input).draft, true);
  input.release.isDraft = false; input.tagSha = input.sha; input.published = true;
  assert.equal(validateRelease(input).draft, false);
});
test('release preflight blocks stale targets, tags, CI, incomplete uploads and changed assets', () => {
  const cases = [
    input => {input.release.targetCommitish = 'main';},
    input => {input.tagSha = 'b'.repeat(40);},
    input => {input.ciRuns[0].headSha = 'b'.repeat(40);},
    input => {input.ciRuns[0].conclusion = 'failure';},
    input => {input.release.assets.pop();},
    input => {input.release.assets[0].state = 'new';},
    input => {input.release.assets[0].digest = 'sha256:bad';},
    input => {input.files['html-review.html'].remote = Buffer.from('changed download');},
    input => {input.published = true;},
  ];
  for (const change of cases) {const input = fixture(); change(input); assert.throws(() => validateRelease(input));}
});

test('release preflight verifies the downloaded Mac installer against GitHub metadata', () => {
  const input = {...fixture('0.3.0'), requireMacDmg: true};
  const name = 'HTML-Review-0.3.0-arm64.dmg';
  const remote = Buffer.from('test installer data');
  const sha256 = createHash('sha256').update(remote).digest('hex');
  const asset = {name, state: 'uploaded', size: remote.length, digest: `sha256:${sha256}`};
  assert.throws(() => validateRelease(input), /Release must include/);
  input.release.assets.push(asset);
  input.files[name] = {remote};
  assert.deepEqual(validateRelease(input).assets[name], {bytes: remote.length, sha256});
  delete asset.digest;
  assert.throws(() => validateRelease(input), /GitHub asset digest differs/);
  asset.digest = `sha256:${sha256}`;
  input.files[name].remote = Buffer.alloc(remote.length, 5);
  assert.throws(() => validateRelease(input), /GitHub asset digest differs/);
  asset.size -= 1;
  assert.throws(() => validateRelease(input), /Asset size differs/);
});

test('Windows installer is a separately verified asset alongside the frozen browser files and DMG', () => {
  const input = {...fixture('0.3.0'), requireMacDmg: true};
  for (const name of ['HTML-Review-0.3.0-arm64.dmg', 'HTML-Review-0.3.0-x64-setup.exe']) {
    const remote = Buffer.from(name);
    const digest = 'sha256:' + createHash('sha256').update(remote).digest('hex');
    input.release.assets.push({name, state: 'uploaded', size: remote.length, digest});
    input.files[name] = {remote};
  }
  assert.equal(Object.keys(validateRelease(input).assets).length, 5);
  const installer = input.release.assets.at(-1);
  installer.digest = 'sha256:wrong';
  assert.throws(() => validateRelease(input), /asset digest differs/);
  installer.name = 'unrecognized.exe';
  assert.throws(() => validateRelease(input), /exactly the expected assets/);
});
