// Boot the real packaged app without changing its settings or contacting Mayar.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
(async () => {
  const executablePath = process.argv[2] || path.join(__dirname, '..', 'dist', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Apex Mayar Tools.app', 'Contents', 'MacOS', 'Apex Mayar Tools');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-packaged-test-'));
  const desktop = await _electron.launch({ executablePath, args: [`--user-data-dir=${profile}`] });
  try {
    const page = await desktop.firstWindow();
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Server berhenti');
    assert.equal(await desktop.evaluate(({ app }) => app.isPackaged), true);
    assert.equal(await page.locator('#app-version').innerText(), `v${require('../package.json').version}`);
    assert.equal(await page.locator('#update-check').isEnabled(), true);
    const preferences = await desktop.evaluate(({ BrowserWindow }) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration };
    });
    assert.deepEqual(preferences, { sandbox: true, contextIsolation: true, nodeIntegration: false });
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    const closed = desktop.waitForEvent('close');
    await page.locator('#quit').click();
    await closed;
    console.log('PASS: packaged app opens, sandboxed launcher loads, IPC works, and Quit exits.');
  } finally { await desktop.close().catch(() => {}); fs.rmSync(profile, {recursive:true,force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
