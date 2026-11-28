const $ = id => document.getElementById(id);
let state;
let busy = false;
let dirty = false;
const labels = { stopped: 'Server berhenti', starting: 'Memulai server…', running: 'Server berjalan', stopping: 'Menghentikan server…', error: 'Server gagal dimulai' };

function message(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : 'success';
}

function render(next) {
  const initial = !state;
  state = next;
  const running = state.status === 'running';
  const transitioning = ['starting', 'stopping'].includes(state.status);
  const locked = busy || running || transitioning;
  $('app-version').textContent = `v${state.appVersion}`;
  if (state.platform === 'linux') {
    $('close-hint').textContent = 'Menutup jendela menghentikan server dan keluar dari aplikasi.';
  }
  if (state.keyProtection === 'basic') {
    $('keyHelpText').textContent = 'Disimpan di akun Linux ini dengan perlindungan dasar, karena tidak ada keyring. Jangan pinjamkan akun ini.';
  }
  renderUpdates(state.updates);
  $('status').textContent = labels[state.status];
  $('dot').className = `dot ${state.status}`;
  $('address').textContent = running ? `http://127.0.0.1:${state.port}` : 'Web berjalan di komputer ini.';
  $('address').classList.toggle('live', running);
  $('apiKey').disabled = locked;
  $('port').disabled = locked;
  $('save').disabled = locked;
  $('start').disabled = busy || running || transitioning || !state.hasApiKey || dirty;
  $('restart').disabled = busy || !running;
  $('stop').disabled = busy || !running;
  $('open').disabled = busy || !running;
  $('saved').hidden = !state.hasApiKey;
  $('apiKey').placeholder = state.hasApiKey ? 'Kosongkan untuk memakai key tersimpan' : 'Tempel API key Anda';
  $('portHelp').textContent = running ? 'Stop server untuk mengubah API key atau port.' : 'Jika port sedang dipakai aplikasi lain, pilih port berbeda.';
  if (initial || !dirty) $('port').value = state.configuredPort;
  if (state.error || state.settingsError) message(state.error || state.settingsError, true);
}

async function call(action) {
  busy = true;
  if (state) render(state);
  message('');
  try {
    const result = await action();
    if (!result.ok) throw new Error(result.error);
    return result.value;
  } catch (error) {
    message(error.message || 'Launcher tidak dapat merespons. Coba lagi.', true);
    throw error;
  } finally {
    busy = false;
    if (state) render(state);
  }
}

$('settings').addEventListener('submit', event => {
  event.preventDefault();
  call(() => window.launcher.save({ apiKey: $('apiKey').value, port: $('port').value })).then(value => {
    dirty = false;
    $('apiKey').value = '';
    render(value);
    message('Pengaturan tersimpan. Klik Start server untuk menjalankan web.');
  }).catch(() => {});
});
for (const id of ['apiKey', 'port']) $(id).addEventListener('input', () => { dirty = true; render(state); message('Simpan perubahan sebelum menjalankan server.'); });
$('start').addEventListener('click', () => call(async () => {
  const result = await window.launcher.start();
  if (result.ok) {
    render(result.value);
    const opened = await window.launcher.open();
    if (!opened.ok) throw new Error(opened.error);
  }
  return result;
}).catch(() => {}));
$('restart').addEventListener('click', () => call(() => window.launcher.restart()).then(value => { render(value); message('Server sudah direstart. Refresh tab web untuk memuat ulang.'); }).catch(() => {}));
$('stop').addEventListener('click', () => call(() => window.launcher.stop()).then(render).catch(() => {}));
$('open').addEventListener('click', () => call(() => window.launcher.open()).catch(() => {}));
$('quit').addEventListener('click', () => window.launcher.quit());
window.launcher.onState(render);
window.launcher.state().then(result => {
  if (result.ok) render(result.value);
  else message(result.error, true);
}).catch(() => message('Pengaturan gagal dimuat. Jalankan ulang launcher.', true));

function renderUpdates(update) {
  if (!update) return;
  $('update-status').textContent = update.message;
  $('update-check').disabled = !update.packaged || ['checking','downloading','ready','installing'].includes(update.status);
  $('update-progress').hidden = update.status !== 'downloading';
  $('update-progress').value = update.progress;
  $('update-action').hidden = !['available','ready'].includes(update.status);
  $('update-action-label').textContent = update.status === 'ready' ? 'Pasang & restart' : update.manual ? 'Unduh installer' : 'Unduh update';
  $('update-action').dataset.step = update.status === 'ready' ? 'install' : 'download';
}
async function updateAction(action) {
  try {
    const result = await action();
    if (!result.ok) message(result.error, true);
  } catch { message('Pembaruan belum dapat dijalankan. Coba lagi.', true); }
}
$('update-check').addEventListener('click', () => updateAction(() => window.launcher.checkUpdates()));
$('update-releases').addEventListener('click', () => updateAction(() => window.launcher.openReleases()));
$('update-action').addEventListener('click', () => updateAction(() => state.updates.status === 'ready'
  ? window.launcher.installUpdate() : state.updates.manual ? window.launcher.openInstaller() : window.launcher.downloadUpdate()));
