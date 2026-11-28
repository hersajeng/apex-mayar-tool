const fs = require('node:fs');
const path = require('node:path');

function validatePort(value) {
  if (!/^[0-9]{1,5}$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Port harus berupa angka antara 1 dan 65535.');
  }
  return Number(value);
}

function validateKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192 || /[\r\n\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Masukkan API key Mayar yang valid, tanpa baris baru.');
  }
  return value.trim();
}

class SettingsStore {
  constructor(directory, safeStorage) {
    this.file = path.join(directory, 'settings.json');
    this.crypto = safeStorage;
  }

  async load() {
    let data;
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return { port: 3000, apiKey: '' };
      throw new Error('Pengaturan tidak dapat dibaca. Masukkan ulang API key dan port, lalu simpan.');
    }
    try {
      if (data.version !== 1 || !await this.crypto.isAsyncEncryptionAvailable()) throw new Error();
      const decrypted = await this.crypto.decryptStringAsync(Buffer.from(data.encryptedKey, 'base64'));
      const settings = { port: validatePort(data.port), apiKey: validateKey(decrypted.result) };
      if (decrypted.shouldReEncrypt) await this.save(settings);
      return settings;
    } catch {
      throw new Error('API key tersimpan tidak dapat dibuka. Masukkan ulang API key dan port, lalu simpan.');
    }
  }

  async save(settings) {
    const port = validatePort(settings.port);
    const apiKey = validateKey(settings.apiKey);
    if (!await this.crypto.isAsyncEncryptionAvailable()) throw new Error('Penyimpanan aman sistem belum tersedia. Buka kunci sesi pengguna dan coba lagi.');
    let encryptedKey;
    try { encryptedKey = (await this.crypto.encryptStringAsync(apiKey)).toString('base64'); }
    catch { throw new Error('API key tidak dapat dienkripsi. Buka kunci sesi pengguna dan coba lagi.'); }
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, port, encryptedKey }, null, 2), { mode: 0o600 });
      fs.renameSync(temporary, this.file);
    } catch {
      fs.rmSync(temporary, { force: true });
      throw new Error('Pengaturan gagal disimpan. Periksa izin folder aplikasi dan ruang disk.');
    }
    return { port, apiKey };
  }
}

module.exports = { SettingsStore, validatePort, validateKey };
