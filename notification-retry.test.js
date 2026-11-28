const assert = require('node:assert/strict');
const test = require('node:test');
const { readTelegramConfig } = require('./config');
const { withNotificationRetries } = require('./notification-retry');
const { sendNotification } = require('./telegram-notify');
const { resendFailed } = require('./telegram-retry-failed');
const { HOUR, buildMessages } = require('./hourly-notifier');
const logger = { log() {} };

test('retry configuration defaults to three and rejects invalid values', () => {
  const read = retries => key => key === 'TELEGRAM_MAX_RETRIES' ? retries : '';
  assert.equal(readTelegramConfig(read('')).maxRetries, 3);
  for (const retries of ['0', '1', '5', '100']) assert.equal(readTelegramConfig(read(retries)).maxRetries, Number(retries));
  for (const retries of ['-1', '1.5', 'three', 'Infinity', '101', '1e2']) {
    assert.throws(() => readTelegramConfig(read(retries)), /TELEGRAM_MAX_RETRIES/);
  }
});

test('manual retries default to four total attempts, honor retry_after, and hide unsafe error text', async () => {
  let attempts = 0;
  const waits = [];
  const logs = [];
  await assert.rejects(withNotificationRetries(async () => {
    attempts++;
    throw Object.assign(new Error('secret-token and customer data'), { retryAfterMs: 90000 });
  }, { wait: async ms => waits.push(ms), logger: { log: text => logs.push(text) } }), /secret-token/);
  assert.equal(attempts, 4);
  assert.deepEqual(waits, [90000, 90000, 90000]);
  assert.ok(logs.every(text => !text.includes('secret-token')));
  assert.match(logs[2], /Retry 3\/3/);
});

const start = Date.parse('2026-10-04T03:00:00Z');
const rows = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, createdAt: start + 1000,
  customerName: 'Buyer', customerPhone: '08123', product: 'x'.repeat(700), amount: 1000 }));

test('manual preview retries failed scans then failed sends, without repeating successful chunks', async () => {
  let scans = 0;
  let sends = 0;
  const delivered = [];
  const waits = [];
  const result = await sendNotification({ start, end: start + HOUR, timeZone: 'Asia/Jakarta', logger,
    wait: async ms => waits.push(ms),
    client: { getHourlyTransactions: async () => { if (++scans === 1) throw new Error('Mayar HTTP 500'); return rows; } },
    telegram: { sendMessage: async text => { if (++sends === 2) throw new Error('Telegram API error 500.'); delivered.push(text); } }
  });
  const expected = buildMessages(rows, start, start + HOUR, 'Asia/Jakarta').map(message => message.text);
  assert.deepEqual(delivered, expected);
  assert.deepEqual(waits, [60000, 60000]);
  assert.equal(scans, 2);
  assert.equal(result.messages, expected.length);
});

test('manual recovery resumes saved chunks, checkpoints retries, and marks a report recovered', async () => {
  const messages = buildMessages(rows, start, start + HOUR, 'Asia/Jakarta');
  let report = { version: 1, timeZone: 'Asia/Jakarta', nextStart: start, sentIds: [],
    pending: { end: start + HOUR, messages, nextMessage: 1 }, failedAt: start + HOUR };
  const store = { load: async () => structuredClone(report), save: async data => { report = structuredClone(data); } };
  const delivered = [];
  let sends = 0;
  const options = { store, logger, wait: async () => {},
    client: { getHourlyTransactions: async () => assert.fail('Use the frozen report') },
    telegram: { sendMessage: async text => { if (++sends === 2) throw new Error('Telegram API error 500.'); delivered.push(text); } }
  };
  await resendFailed(options);
  assert.deepEqual(delivered, messages.slice(1).map(message => message.text));
  assert.ok(report.recoveredAt);
  assert.equal(report.pending.nextMessage, messages.length);
  const count = sends;
  await resendFailed(options);
  assert.equal(sends, count);
});

test('manual recovery can re-fetch an archived failed scan and retain progress if its retries exhaust', async () => {
  let report = { version: 1, timeZone: 'Asia/Jakarta', nextStart: start, sentIds: [], pending: null, failedAt: start + HOUR };
  const store = { load: async () => structuredClone(report), save: async data => { report = structuredClone(data); } };
  let sends = 0;
  const options = { store, logger, wait: async () => {}, maxRetries: 1,
    client: { getHourlyTransactions: async (from, to) => { assert.deepEqual([from, to], [start, start + HOUR]); return rows; } },
    telegram: { sendMessage: async () => { if (++sends > 1) throw new Error('Telegram API error 500.'); } }
  };
  await assert.rejects(resendFailed(options), /500/);
  assert.equal(sends, 3);
  assert.equal(report.pending.nextMessage, 1);
  assert.equal(report.recoveredAt, undefined);
});
