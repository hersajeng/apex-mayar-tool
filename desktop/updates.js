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
  constructor({ version, packaged, platform = process.platform, arch = process.arch, updater, macInstaller, fetchImpl = fetch }) {
    super();
    this.version = version;
    this.packaged = packaged;
    this.platform = platform;
    this.updater = updater;
    this.fetchImpl = fetchImpl;
    this.arch = arch === 'arm64' ? 'arm64' : 'x64';
    this.macInstaller = platform === 'darwin' ? macInstaller : null;
    this.state = { status: 'idle', version: '', progress: 0, message: packaged ? 'Periksa versi terbaru di GitHub.' : 'Pembaruan tersedia pada aplikasi yang sudah diinstal.', manual: platform !== 'win32' && !this.macInstaller, packaged };
    this.downloadUrl = null;
    this.macUpdate = null;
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
        const base = `${RELEASES_URL}/download/v${version}/`;
        const published = name => release.assets?.some(item => item.name === name && item.browser_download_url === base + name);
        if (this.platform === 'linux') {
          // Debian names the architectures amd64 and arm64.
          const deb = `Apex-Mayar-Tools-${version}-linux-${this.arch === 'arm64' ? 'arm64' : 'amd64'}.deb`;
          this.downloadUrl = published(deb) ? base + deb : null;
          if (!this.downloadUrl) return this.update({status:'empty',message:'Installer Linux versi terbaru belum tersedia. Coba lagi nanti.'});
          return this.update({status:'available',version,manual:true,message:`Versi ${version} tersedia. Unduh file .deb, pindahkan ke Linux files, lalu pasang dengan sudo apt install di Terminal.`});
        }
        // Prefer the build for this Mac's architecture; older releases only had universal files.
        const file = ext => [this.arch, 'universal'].map(arch => `Apex-Mayar-Tools-${version}-mac-${arch}.${ext}`).find(published);
        const dmg = file('dmg');
        const zip = file('zip');
        this.downloadUrl = dmg ? base + dmg : null;
        this.macUpdate = null;
        const blocker = this.macInstaller?.blocker() ?? 'unavailable';
        if (!blocker && zip && published('latest-mac.yml')) {
          this.macUpdate = { version, filename: zip, zipUrl: base + zip, manifestUrl: base + 'latest-mac.yml' };
          return this.update({status:'available',version,manual:false,message:`Versi ${version} tersedia. Klik Unduh update.`});
        }
        if (!this.downloadUrl) return this.update({status:'empty',message:'Installer versi terbaru belum tersedia. Coba lagi nanti.'});
        const hint = this.macInstaller && blocker !== 'unavailable' ? blocker : 'Unduh installer, lalu ganti aplikasi di Applications.';
        this.update({status:'available',version,manual:true,message:`Versi ${version} tersedia. ${hint}`});
      }
    } catch { this.fail(); }
    return this.state;
  }
  async download() {
    if (this.state.manual || this.state.status !== 'available') throw new Error('Periksa pembaruan terlebih dahulu.');
    this.update({status:'downloading',progress:0,message:'Mengunduh pembaruan…'});
    try {
      if (this.macUpdate) {
        let last = -1;
        await this.macInstaller.download(this.macUpdate, percent => {
          const progress = Math.max(0, Math.min(100, Math.floor(percent)));
          if (progress !== last) { last = progress; this.update({progress}); }
        });
        this.update({status:'ready',progress:100,message:'Siap dipasang. Aplikasi akan direstart.'});
      } else await this.updater.downloadUpdate();
    } catch { this.fail(); }
    return this.state;
  }
  // Hands over to the platform installer; the app must quit right after on macOS.
  install() {
    if (this.state.status !== 'ready') throw new Error('Pembaruan belum siap dipasang.');
    this.update({status:'installing',message:'Memasang pembaruan…'});
    try {
      if (this.macUpdate) this.macInstaller.install();
      else this.updater.quitAndInstall(false, true);
    } catch (error) {
      this.update({status:'ready',message:'Siap dipasang. Aplikasi akan direstart.'});
      throw error;
    }
  }
  installerUrl() {
    if (this.state.status !== 'available' || !this.downloadUrl) throw new Error('Installer belum tersedia. Periksa pembaruan terlebih dahulu.');
    return this.downloadUrl;
  }
}
module.exports = { DesktopUpdates, RELEASES_URL, newer };
