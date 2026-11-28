const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { MacInstaller, bundlePath, installBlocker, zipEntry, SWAP_SCRIPT } = require('./mac-installer');

const payload = Buffer.from('fake zip payload');
const sha512 = crypto.createHash('sha512').update(payload).digest('base64');
const filename = 'Apex-Mayar-Tools-0.3.0-mac-universal.zip';
const manifest = (size = payload.length, hash = sha512) => `version: 0.3.0\nfiles:\n  - url: ${filename}\n    sha512: ${hash}\n    size: ${size}\n  - url: Apex-Mayar-Tools-0.3.0-mac-universal.dmg\n    sha512: other\n    size: 99\npath: ${filename}\nsha512: ${hash}\n`;
// The installer only runs on macOS; path assertions use POSIX paths.
const macOnly = { skip: process.platform === 'win32' && 'macOS-only' };
const update = { version: '0.3.0', filename, zipUrl: 'https://example.test/zip', manifestUrl: 'https://example.test/latest-mac.yml' };
const fetchFor = (text, body = payload) => async url => url === update.manifestUrl
  ? { ok: true, text: async () => text }
  : { ok: true, body: (async function* () { yield body.subarray(0, 4); yield body.subarray(4); })() };

test('bundle path and install blockers cover DMG, translocation and read-only installs', macOnly, () => {
  const app = '/Applications/Apex Mayar Tools.app';
  assert.equal(bundlePath(`${app}/Contents/MacOS/Apex Mayar Tools`), app);
  assert.equal(bundlePath('/usr/local/bin/node'), null);
  assert.equal(installBlocker(app, () => {}), '');
  assert.match(installBlocker('/Volumes/Apex/Apex Mayar Tools.app', () => {}), /Applications/);
  assert.match(installBlocker('/private/var/folders/x/AppTranslocation/y/d/Apex Mayar Tools.app', () => {}), /Applications/);
  assert.match(installBlocker(app, () => { throw new Error('EACCES'); }), /DMG/);
});

test('manifest must describe the exact ZIP for the requested version', () => {
  assert.deepEqual(zipEntry(manifest(), '0.3.0', filename), { sha512, size: payload.length });
  assert.throws(() => zipEntry(manifest(), '0.4.0', filename));
  assert.throws(() => zipEntry(manifest(), '0.3.0', 'other.zip'));
  assert.throws(() => zipEntry('version: 0.3.0\nfiles: []', '0.3.0', filename));
});

test('download verifies size, checksum and bundle identity before staging', async t => {
  const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-mac-installer-'));
  t.after(() => fs.rmSync(tmpdir, { recursive: true, force: true }));
  const calls = [];
  const exec = async (file, args) => {
    calls.push(path.basename(file));
    if (file.endsWith('plutil')) return { stdout: args[1] === 'CFBundleIdentifier' ? 'id.apex.mayar-tools.desktop\n' : '0.3.0\n' };
    return { stdout: '' };
  };
  const progress = [];
  const installer = new MacInstaller({ execPath: '/Applications/Apex Mayar Tools.app/Contents/MacOS/Apex Mayar Tools', fetchImpl: fetchFor(manifest()), tmpdir, exec });
  const staged = await installer.download(update, value => progress.push(value));
  assert.equal(staged.app, path.join(staged.work, 'extracted', 'Apex Mayar Tools.app'));
  assert.deepEqual(calls, ['ditto', 'plutil', 'plutil', 'codesign']);
  assert.equal(progress.at(-1), 100);

  for (const [text, body] of [[manifest(payload.length, 'bad'), payload], [manifest(5), payload], [manifest(), Buffer.from('other zip payload')]]) {
    const failing = new MacInstaller({ fetchImpl: fetchFor(text, body), tmpdir, exec });
    await assert.rejects(failing.download(update));
  }
  const wrongBundle = new MacInstaller({ fetchImpl: fetchFor(manifest()), tmpdir, exec: async file => ({ stdout: file.endsWith('plutil') ? 'com.example.other' : '' }) });
  await assert.rejects(wrongBundle.download(update), /Unexpected bundle/);
  assert.deepEqual(fs.readdirSync(tmpdir), [path.basename(staged.work)], 'failed downloads clean up after themselves');
});

test('install refuses without a staged update and launches a detached helper', macOnly, () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-mac-install-'));
  fs.mkdirSync(path.join(work, 'Apex Mayar Tools.app'));
  const spawned = [];
  const installer = new MacInstaller({ execPath: path.join(work, 'Apex Mayar Tools.app/Contents/MacOS/Apex Mayar Tools'), spawnImpl: (file, args, options) => { spawned.push({ file, args, options }); return { unref() {} }; } });
  try {
    assert.throws(() => installer.install(), /belum siap/);
    installer.staged = { app: path.join(work, 'new.app'), work, version: '0.3.0' };
    installer.install(4242);
    assert.equal(spawned[0].file, '/bin/sh');
    assert.deepEqual(spawned[0].args.slice(1), ['4242', path.join(work, 'new.app'), path.join(work, 'Apex Mayar Tools.app'), work]);
    assert.equal(spawned[0].options.detached, true);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('swap helper replaces the installed app and relaunches it', macOnly, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-swap-'));
  try {
    const work = path.join(root, 'work');
    const bin = path.join(root, 'bin');
    const target = path.join(root, 'Applications', 'Apex Mayar Tools.app');
    const fresh = path.join(work, 'extracted', 'Apex Mayar Tools.app');
    for (const dir of [bin, target, fresh]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(target, 'version'), 'old');
    fs.writeFileSync(path.join(fresh, 'version'), 'new');
    fs.writeFileSync(path.join(bin, 'open'), `#!/bin/sh\necho "$1" > "${path.join(root, 'opened')}"\n`, { mode: 0o755 });
    const script = path.join(work, 'swap.sh');
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
    execFileSync('/bin/sh', [script, '999999', fresh, target, work], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(fs.readFileSync(path.join(target, 'version'), 'utf8'), 'new');
    assert.equal(fs.readFileSync(path.join(root, 'opened'), 'utf8').trim(), target);
    assert.equal(fs.existsSync(work), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
