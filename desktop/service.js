const http = require('node:http');
const { EventEmitter } = require('node:events');
const { createHandler } = require('../server');
const { validatePort, validateKey } = require('./settings');

class LocalService extends EventEmitter {
  constructor(handlerFactory = createHandler) {
    super();
    this.handlerFactory = handlerFactory;
    this.server = null;
    this.state = { status: 'stopped', port: null, error: '' };
  }

  update(status, port = this.state.port, error = '') {
    this.state = { status, port, error };
    this.emit('change', this.state);
  }

  async start(settings) {
    if (this.state.status === 'running') return;
    if (['starting', 'stopping'].includes(this.state.status)) throw new Error('Server masih memproses. Tunggu sebentar.');
    const port = validatePort(settings.port);
    const apiKey = validateKey(settings.apiKey);
    this.update('starting', port);
    const server = http.createServer(this.handlerFactory({ apiKey }));
    this.server = server;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      server.on('error', () => {
        server.close();
        server.closeAllConnections();
        this.server = null;
        this.update('error', port, 'Server berhenti karena kesalahan jaringan. Coba Start kembali.');
      });
      this.update('running', port);
    } catch (error) {
      this.server = null;
      const message = error.code === 'EADDRINUSE'
        ? `Port ${port} sedang dipakai. Pilih port lain, lalu simpan dan Start.`
        : error.code === 'EACCES' || error.code === 'EPERM'
          ? `Tidak diizinkan memakai port ${port}. Coba port di atas 1024.`
          : 'Server gagal dimulai. Periksa port dan coba lagi.';
      this.update('error', port, message);
      throw new Error(message);
    }
  }

  async restart(settings) {
    validatePort(settings.port);
    validateKey(settings.apiKey);
    await this.stop();
    await this.start(settings);
  }

  async stop() {
    const server = this.server;
    if (!server) { this.update('stopped'); return; }
    this.update('stopping');
    await new Promise(resolve => {
      server.close(resolve);
      // Closing active responses also aborts their upstream Mayar requests.
      server.closeAllConnections();
    });
    this.server = null;
    this.update('stopped');
  }
}

module.exports = { LocalService };
