// In-app updates for the ad-hoc signed macOS build.
// Squirrel.Mac (electron-updater) needs a Developer ID signature, so this module
// downloads the release ZIP, checks it against latest-mac.yml and swaps the bundle
// after the app quits.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const yaml = require('js-yaml');
const run = promisify(execFile);

const BUNDLE_ID = 'id.apex.mayar-tools.desktop';
const APP_NAME = 'Apex Mayar Tools.app';

const SWAP_SCRIPT = `#!/bin/sh
# args: <pid> <new app> <installed app> <work dir>
PID="$1"; NEW="$2"; TARGET="$3"; WORK="$4"
i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 240 ] && exit 1
  sleep 0.25
done
BACKUP="$WORK/previous.app"
if mv "$TARGET" "$BACKUP"; then
  if mv "$NEW" "$TARGET"; then rm -rf "$BACKUP"; else rm -rf "$TARGET"; mv "$BACKUP" "$TARGET"; fi
fi
open "$TARGET"
rm -rf "$WORK"
`;

// Path of the running .app bundle, or null when not running from one.
function bundlePath(execPath = process.execPath) {
  const bundle = path.resolve(execPath, '..', '..', '..');
  return bundle.endsWith('.app') ? bundle : null;
}

// Why the running copy cannot replace itself, or '' when it can.
function installBlocker(bundle, access = fs.accessSync) {
  if (!bundle) return 'Aplikasi tidak berjalan dari bundle .app.';
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) {
    return 'Pindahkan Apex Mayar Tools ke folder Applications, lalu buka dari sana untuk update otomatis.';
  }
  try {
    access(bundle, fs.constants.W_OK);
    access(path.dirname(bundle), fs.constants.W_OK);
  } catch {
    return 'Folder aplikasi tidak dapat ditulis oleh akun ini. Gunakan installer DMG.';
  }
  return '';
}

function zipEntry(manifestText, version, filename) {
  const manifest = yaml.load(manifestText, { schema: yaml.JSON_SCHEMA });
  if (!manifest || String(manifest.version) !== version || !Array.isArray(manifest.files)) throw new Error('Invalid manifest');
  const entry = manifest.files.find(file => file && file.url === filename);
  if (!entry || typeof entry.sha512 !== 'string' || !Number.isSafeInteger(entry.size) || entry.size <= 0) throw new Error('Missing ZIP entry');
  return { sha512: entry.sha512, size: entry.size };
}

class MacInstaller {
  constructor({ execPath = process.execPath, fetchImpl = fetch, tmpdir = os.tmpdir(), exec = run, spawnImpl = spawn } = {}) {
    this.bundle = bundlePath(execPath);
    this.fetchImpl = fetchImpl;
    this.tmpdir = tmpdir;
    this.exec = exec;
    this.spawnImpl = spawnImpl;
    this.staged = null;
  }

  blocker() { return installBlocker(this.bundle); }

  async fetchText(url) {
    const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Manifest unavailable');
    return response.text();
  }

  // Downloads, verifies and extracts the update. Resolves once it is ready to install.
  async download({ version, zipUrl, manifestUrl, filename }, onProgress = () => {}) {
    const expected = zipEntry(await this.fetchText(manifestUrl), version, filename);
    const work = fs.mkdtempSync(path.join(this.tmpdir, 'apex-update-'));
    try {
      const archive = path.join(work, 'update.zip');
      const response = await this.fetchImpl(zipUrl, { signal: AbortSignal.timeout(15 * 60 * 1000) });
      if (!response.ok || !response.body) throw new Error('Download failed');
      const hash = crypto.createHash('sha512');
      const out = fs.createWriteStream(archive);
      let received = 0;
      try {
        for await (const chunk of response.body) {
          received += chunk.length;
          if (received > expected.size) throw new Error('Unexpected size');
          hash.update(chunk);
          if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve));
          onProgress(received / expected.size * 100);
        }
      } finally {
        await new Promise(resolve => out.end(resolve));
      }
      if (received !== expected.size || hash.digest('base64') !== expected.sha512) throw new Error('Checksum mismatch');

      const extracted = path.join(work, 'extracted');
      await this.exec('/usr/bin/ditto', ['-x', '-k', archive, extracted]);
      fs.rmSync(archive, { force: true });
      const app = path.join(extracted, APP_NAME);
      const plist = path.join(app, 'Contents', 'Info.plist');
      const read = async key => (await this.exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim();
      if (await read('CFBundleIdentifier') !== BUNDLE_ID || await read('CFBundleShortVersionString') !== version) throw new Error('Unexpected bundle');
      await this.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
      this.staged = { app, work, version };
      return this.staged;
    } catch (error) {
      fs.rmSync(work, { recursive: true, force: true });
      throw error;
    }
  }

  // Starts the detached swap helper. The caller must quit the app right after.
  install(pid = process.pid) {
    const blocker = this.blocker();
    if (blocker) throw new Error(blocker);
    if (!this.staged) throw new Error('Pembaruan belum siap dipasang.');
    const script = path.join(this.staged.work, 'swap.sh');
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
    const child = this.spawnImpl('/bin/sh', [script, String(pid), this.staged.app, this.bundle, this.staged.work], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

module.exports = { MacInstaller, bundlePath, installBlocker, zipEntry, SWAP_SCRIPT };
