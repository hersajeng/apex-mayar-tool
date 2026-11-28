const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const root = path.join(__dirname, '..');
const files = [
  'app.js', 'config.js', 'index.html', 'notification-retry.js', 'server.js', 'styles.css',
  'desktop/index.html', 'desktop/launcher.css', 'desktop/main.js', 'desktop/preload.js',
  'desktop/renderer.js', 'desktop/service.js', 'desktop/settings.js', 'desktop/updates.js', 'desktop/mac-installer.js',
  'desktop/assets/icon.png', 'desktop/assets/trayTemplate.png', 'desktop/assets/trayTemplate@2x.png',
  'desktop/tokens.css', 'desktop/base.css',
  'desktop/assets/fonts/familjen-grotesk-latin-500-normal.woff2', 'desktop/assets/fonts/familjen-grotesk-latin-600-normal.woff2', 'desktop/assets/fonts/ibm-plex-sans-latin-400-normal.woff2', 'desktop/assets/fonts/jetbrains-mono-latin-400-normal.woff2', 'desktop/assets/fonts/familjen-grotesk-OFL.txt', 'desktop/assets/fonts/ibm-plex-sans-OFL.txt', 'desktop/assets/fonts/jetbrains-mono-OFL.txt'
];
// @electron/asar splits lookup paths on path.sep, so use native separators on Windows.
const native = name => name.split('/').join(path.sep);
const archives = process.argv.slice(2);
if (!archives.length) {
  // Every packaged app in dist/: mac-arm64, mac (x64), mac-universal, win-unpacked.
  for (const dir of fs.existsSync('dist') ? fs.readdirSync('dist') : []) {
    for (const candidate of [path.join('dist', dir, 'Apex Mayar Tools.app/Contents/Resources/app.asar'), path.join('dist', dir, 'resources/app.asar')]) {
      if (fs.existsSync(candidate)) archives.push(candidate);
    }
  }
  assert.ok(archives.length, 'No packaged app found in dist/. Build first.');
}
for (const archive of archives) {
  assert.ok(fs.existsSync(archive), `Missing archive: ${archive}`);
  for (const entry of asar.listPackage(archive)) {
    const name = entry.slice(1).replaceAll('\\', '/');
    if (!asar.statFile(archive, native(name)).files) assert.ok([...files, 'package.json'].includes(name) || name.startsWith('node_modules/'), `Unexpected packaged file: ${name}`);
  }
  for (const file of files) assert.deepEqual(asar.extractFile(archive, native(file)), fs.readFileSync(path.join(root, file)), `Stale or missing packaged file: ${file}`);
  const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
  assert.equal(manifest.main, 'desktop/main.js');
  assert.equal(manifest.version, require('../package.json').version);
  console.log(`PASS: ${archive} — exact runtime files, no secrets or development files.`);
}
