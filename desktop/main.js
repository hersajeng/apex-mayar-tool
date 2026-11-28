const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, shell, safeStorage, dialog } = require('electron');
const { SettingsStore } = require('./settings');
const { LocalService } = require('./service');
const { DesktopUpdates, RELEASES_URL } = require('./updates');
const APP_VERSION = require('../package.json').version;

app.setName('Apex Mayar Tools');
const locked = app.requestSingleInstanceLock();
if (!locked) app.quit();
else {
  let window;
  let tray;
  let store;
  let settings = { port: 3000, apiKey: '' };
  let settingsError = '';
  // Linux without a keyring (the Chromebook Linux container) falls back to basic protection.
  let keyProtection = 'os';
  let quitting = false;
  let queue = Promise.resolve();
  const service = new LocalService();
  let updates;
  const launcherURL = pathToFileURL(path.join(__dirname, 'index.html')).href;
  const labels = { stopped: 'Berhenti', starting: 'Memulai…', running: 'Berjalan', stopping: 'Menghentikan…', error: 'Gagal' };

  function snapshot() {
    return { ...service.state, configuredPort: settings.port, hasApiKey: Boolean(settings.apiKey), settingsError, appVersion: APP_VERSION, updates: updates?.state, platform: process.platform, keyProtection };
  }

  function showWindow() {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function enqueue(action) {
    const task = queue.then(action);
    queue = task.catch(() => {});
    return task;
  }

  async function openWeb() {
    if (service.state.status !== 'running') throw new Error('Klik Start terlebih dahulu.');
    try { await shell.openExternal(`http://127.0.0.1:${service.state.port}`); }
    catch { throw new Error('Browser tidak dapat dibuka. Salin alamat web dari launcher.'); }
  }

  function trayAction(action) {
    enqueue(action).catch(error => {
      showWindow();
      dialog.showErrorBox('Apex Mayar Tools', error.message);
    });
  }

  function refresh() {
    const state = snapshot();
    if (window && !window.isDestroyed()) window.webContents.send('launcher:changed', state);
    if (!tray) return;
    const running = state.status === 'running';
    const busy = ['starting', 'stopping'].includes(state.status);
    tray.setToolTip(`Apex Mayar Tools — ${labels[state.status]}${running ? ` • ${state.port}` : ''}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: `Status: ${labels[state.status]}${running ? ` (port ${state.port})` : ''}`, enabled: false },
      { type: 'separator' },
      { label: 'Buka web', enabled: running, click: () => trayAction(openWeb) },
      { label: 'Pengaturan…', click: showWindow },
      { label: 'Cek pembaruan…', click: () => { showWindow(); void updates.check(); } },
      { label: 'GitHub Releases', click: () => trayAction(() => shell.openExternal(RELEASES_URL)) },
      { label: 'Start', enabled: !running && !busy && state.hasApiKey, click: () => trayAction(() => service.start(settings)) },
      { label: 'Restart server', enabled: running, click: () => trayAction(() => service.restart(settings)) },
      { label: 'Stop', enabled: running, click: () => trayAction(() => service.stop()) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ]));
  }

  function register(channel, action, serialized = true) {
    ipcMain.handle(`launcher:${channel}`, async (event, payload) => {
      if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== launcherURL) {
        return { ok: false, error: 'Permintaan tidak diizinkan.' };
      }
      try {
        const value = await (serialized ? enqueue(() => action(payload)) : action(payload));
        return { ok: true, value };
      } catch (error) { return { ok: false, error: error.message }; }
    });
  }

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => {});
  app.on('before-quit', event => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    enqueue(() => service.stop()).finally(() => { tray?.destroy(); app.quit(); });
  });

  app.whenReady().then(async () => {
    const packagedOn = platform => app.isPackaged && process.platform === platform;
    updates = new DesktopUpdates({
      version: APP_VERSION,
      packaged: app.isPackaged,
      updater: packagedOn('win32') ? require('electron-updater').autoUpdater : null,
      macInstaller: packagedOn('darwin') ? new (require('./mac-installer').MacInstaller)() : null
    });
    updates.on('change', state => { if (state.status === 'error') quitting = false; refresh(); });
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
      safeStorage.setUsePlainTextEncryption(true);
      keyProtection = 'basic';
    }
    store = new SettingsStore(app.getPath('userData'), safeStorage);
    try { settings = await store.load(); } catch (error) { settingsError = error.message; }
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Apex Mayar Tools', submenu: [{ label: 'Pengaturan…', click: showWindow }, { type: 'separator' }, { role: 'quit' }] },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }
    ]));
    window = new BrowserWindow({
      width: 560, height: 850, minWidth: 480, minHeight: 650, show: false,
      title: 'Apex Mayar Tools', backgroundColor: '#f8fbfe',
      icon: path.join(__dirname, 'assets', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    // ChromeOS shows no tray icon for Linux apps, so a hidden window could not be
    // brought back: on Linux, closing the window stops the server and quits.
    window.on('close', event => {
      if (quitting) return;
      event.preventDefault();
      if (process.platform === 'linux') app.quit(); else window.hide();
    });
    window.once('ready-to-show', showWindow);
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', process.platform === 'darwin' ? 'trayTemplate.png' : 'icon.png')).resize({ width: 18, height: 18 });
    if (process.platform === 'darwin') icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.on('double-click', showWindow);
    service.on('change', refresh);
    register('state', snapshot, false);
    register('save', async value => {
      if (['running', 'starting', 'stopping'].includes(service.state.status)) throw new Error('Stop server sebelum mengubah pengaturan.');
      if (!value || typeof value !== 'object' || typeof value.apiKey !== 'string') throw new Error('Pengaturan tidak valid.');
      settings = await store.save({ port: value.port, apiKey: value.apiKey.trim() ? value.apiKey : settings.apiKey });
      settingsError = '';
      refresh();
      return snapshot();
    });
    register('start', async () => { await service.start(settings); return snapshot(); });
    register('restart', async () => { await service.restart(settings); return snapshot(); });
    register('stop', async () => { await service.stop(); return snapshot(); });
    register('update-check', () => updates.check(), false);
    register('update-download', () => updates.download(), false);
    register('update-installer', () => shell.openExternal(updates.installerUrl()), false);
    register('update-releases', () => shell.openExternal(RELEASES_URL), false);
    register('update-install', async () => {
      if (updates.state.status !== 'ready') throw new Error('Pembaruan belum siap dipasang.');
      await service.stop();
      quitting = true;
      try { updates.install(); }
      catch (error) { quitting = false; throw error; }
      // electron-updater quits by itself; the macOS swap helper waits for this process to exit.
      if (process.platform === 'darwin') { tray?.destroy(); app.quit(); }
    });
    register('open', openWeb);
    register('quit', () => { app.quit(); }, false);
    refresh();
    return window.loadFile(path.join(__dirname, 'index.html'));
  }).catch(() => {
    dialog.showErrorBox('Apex Mayar Tools', 'Launcher gagal dibuka. Coba jalankan ulang atau instal ulang aplikasi.');
    app.quit();
  });
}
