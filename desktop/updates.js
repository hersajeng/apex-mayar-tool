const { EventEmitter } = require('node:events');
const RELEASES_URL = 'https://github.com/hersajeng/apex-mayar-tool/releases';
const LATEST_API = 'https://api.github.com/repos/hersajeng/apex-mayar-tool/releases/latest';

function newer(version, current) {
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  if (!stable.test(version) || !stable.test(current)) return false;
  const a = version.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

class DesktopUpdates extends EventEmitter {
  constructor({ version, packaged, platform = process.platform, updater, fetchImpl = fetch }) {
    super();
    this.version = version;
    this.packaged = packaged;
    this.platform = platform;
    this.updater = updater;
    this.fetchImpl = fetchImpl;
    this.state = { status: 'idle', version: '', progress: 0, message: packaged ? 'Periksa versi terbaru di GitHub.' : 'Pembaruan tersedia pada aplikasi yang sudah diinstal.', manual: platform !== 'win32', packaged };
    this.downloadUrl = null;
    if (updater) {
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.allowPrerelease = false;
      updater.allowDowngrade = false;
      updater.logger = null;
      updater.on('update-available', info => this.update({status:'available',version:info.version,message:`Versi ${info.version} tersedia.`}));
      updater.on('update-not-available', () => this.update({status:'current',message:'Anda memakai versi terbaru.'}));
      updater.on('download-progress', info => this.update({status:'downloading',progress:Math.max(0,Math.min(100,Math.round(info.percent))),message:'Mengunduh pembaruan…'}));
      updater.on('update-downloaded', info => this.update({status:'ready',version:info.version,progress:100,message:'Siap dipasang. Aplikasi akan direstart.'}));
      updater.on('error', () => this.fail());
    }
  }
  update(change) { this.state = {...this.state,...change}; this.emit('change', this.state); return this.state; }
  fail() { return this.update({status:'error',message:'Pembaruan belum dapat diperiksa atau diunduh. Coba lagi atau buka GitHub Releases.'}); }
  async check() {
    if (!this.packaged || ['checking','downloading','ready','installing'].includes(this.state.status)) return this.state;
    this.update({status:'checking',message:'Memeriksa GitHub…',progress:0});
    try {
      if (this.platform === 'win32' && this.updater) {
        await this.updater.checkForUpdates();
      } else {
        const response = await this.fetchImpl(LATEST_API, {headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(15000)});
        if (response.status === 404) return this.update({status:'empty',message:'Belum ada rilis publik. Installer akan muncul setelah rilis diterbitkan.'});
        if (!response.ok) throw new Error('Release unavailable');
        const release = await response.json();
        const version = String(release.tag_name || '').replace(/^v/, '');
        if (release.draft || release.prerelease || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release');
        if (!newer(version,this.version)) return this.update({status:'current',message:'Anda memakai versi terbaru.'});
        const filename = `Apex-Mayar-Tools-${version}-mac-universal.dmg`;
        const expected = `${RELEASES_URL}/download/v${version}/${filename}`;
        const asset = release.assets?.find(item => item.name === filename && item.browser_download_url === expected);
        if (!asset) return this.update({status:'empty',message:'Installer versi terbaru belum tersedia. Coba lagi nanti.'});
        this.downloadUrl = expected;
        this.update({status:'available',version,message:`Versi ${version} tersedia. Unduh installer, lalu ganti aplikasi di Applications.`});
      }
    } catch { this.fail(); }
    return this.state;
  }
  async download() {
    if (this.state.manual || this.state.status !== 'available') throw new Error('Periksa pembaruan terlebih dahulu.');
    this.update({status:'downloading',progress:0,message:'Mengunduh pembaruan…'});
    try { await this.updater.downloadUpdate(); } catch { this.fail(); }
    return this.state;
  }
  installerUrl() {
    if (this.state.status !== 'available' || !this.downloadUrl) throw new Error('Installer belum tersedia. Periksa pembaruan terlebih dahulu.');
    return this.downloadUrl;
  }
}
module.exports = { DesktopUpdates, RELEASES_URL, newer };
