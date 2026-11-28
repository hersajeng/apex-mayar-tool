const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { SettingsStore, validatePort, validateKey } = require('./settings');
const { LocalService } = require('./service');

// Exercise persistence with real ciphertext; Electron's OS provider is tested in the GUI smoke test.
const secret = crypto.randomBytes(32);
const storage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async value => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  },
  decryptStringAsync: async value => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, value.subarray(0, 12));
    decipher.setAuthTag(value.subarray(12, 28));
    return { result: Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString(), shouldReEncrypt: false };
  }
};

test('settings survive restart, keep plaintext out of disk and preserve previous settings on failure', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-settings-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new SettingsStore(directory, storage);
  assert.deepEqual(await store.load(), { port: 3000, apiKey: '' });
  const value = { port: 3456, apiKey: 'private-test-key' };
  await store.save(value);
  assert.deepEqual(await new SettingsStore(directory, storage).load(), value);
  const previous = fs.readFileSync(store.file, 'utf8');
  assert.ok(!previous.includes(value.apiKey));
  if (process.platform !== 'win32') assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
  await assert.rejects(store.save({ ...value, port: 0 }), /Port/);
  const locked = new SettingsStore(directory, { isAsyncEncryptionAvailable: async () => false });
  await assert.rejects(locked.save(value), /aman/);
  await assert.rejects(locked.load(), /tidak dapat dibuka/);
  assert.equal(fs.readFileSync(store.file, 'utf8'), previous);
  fs.writeFileSync(store.file, '{broken');
  await assert.rejects(store.load(), /tidak dapat dibaca/);
  assert.equal(fs.readFileSync(store.file, 'utf8'), '{broken');
  await store.save(value);
  assert.deepEqual(await store.load(), value);
});

test('settings reject invalid ports and keys before starting or saving', () => {
  for (const value of ['', '1e3', '3000.5', -1, 65536, null, {}, ' 3000']) assert.throws(() => validatePort(value));
  for (const value of ['', ' ', 'key\nsecret', 'key\r', null, {}, 'a'.repeat(8193)]) assert.throws(() => validateKey(value));
  assert.equal(validatePort('3001'), 3001);
  assert.equal(validateKey(' key '), 'key');
});

async function reservePort(t) {
  const server = http.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  return server;
}

test('service reports port collision, recovers, serves only local web assets and releases port on stop', async t => {
  const occupied = await reservePort(t);
  const port = occupied.address().port;
  const service = new LocalService();
  t.after(() => service.stop());
  const states = [];
  service.on('change', state => states.push(state.status));
  await assert.rejects(service.start({ port, apiKey: 'test-key' }), /sedang dipakai/);
  assert.equal(service.state.status, 'error');
  assert.equal(occupied.listening, true);
  await new Promise(resolve => occupied.close(resolve));
  await service.start({ port, apiKey: 'test-key' });
  assert.equal(service.server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  assert.match(await (await fetch(base)).text(), /<!doctype html>/i);
  for (const file of ['.env', '.data/state.json', 'desktop/main.js', 'settings.json']) assert.equal((await fetch(`${base}/${file}`)).status, 404);
  const foreignHostStatus = await new Promise((resolve, reject) => {
    http.get(base, { headers: { host: `attacker.example:${port}` } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(foreignHostStatus, 403);
  await service.start({ port, apiKey: 'test-key' });
  await service.stop();
  await assert.rejects(fetch(base));
  await service.start({ port, apiKey: 'replacement-key' });
  const previousServer = service.server;
  await service.restart({ port, apiKey: 'replacement-key' });
  assert.notEqual(service.server, previousServer);
  assert.equal(previousServer.listening, false);
  assert.equal(service.state.status, 'running');
  assert.equal((await fetch(base)).status, 200);
  await service.stop();
  await service.stop();
  assert.ok(states.includes('starting') && states.includes('running') && states.includes('stopping'));
  assert.equal(service.state.status, 'stopped');
});

test('Stop closes active requests and aborts pending API work', async t => {
  const reservation = await reservePort(t);
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  let received;
  let aborted;
  const requestReceived = new Promise(resolve => { received = resolve; });
  const requestAborted = new Promise(resolve => { aborted = resolve; });
  const { createHandler } = require('../server');
  const service = new LocalService(({ apiKey }) => createHandler({ apiKey, client: {
    getProducts: (_page, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { aborted(); reject(signal.reason); }, { once: true });
      received();
    })
  } }));
  t.after(() => service.stop());
  await service.start({ port, apiKey: 'test-key' });
  const request = fetch(`http://127.0.0.1:${port}/api/products`).catch(() => {});
  await requestReceived;
  await service.stop();
  await requestAborted;
  await request;
  assert.equal(service.state.status, 'stopped');
});
