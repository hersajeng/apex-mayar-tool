const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createMayarClient } = require('./server');
const { createTelegramClient } = require('./telegram');
const { HOUR, hourStart, buildMessages, createFileStore, createHourlyNotifier } = require('./hourly-notifier');

const START = Date.parse('2026-10-03T18:00:00Z'); // 01:00 WIB on October 4
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
const row = (id, extra = {}) => ({
  id, createdAt: START + 15000, customerName: 'Buyer', customerPhone: '08123456789',
  product: 'Course', amount: 150000, ...extra
});
function memoryStore(initial = null) {
  let saved = structuredClone(initial);
  const archived = [];
  return { load: async () => structuredClone(saved), save: async value => { saved = structuredClone(value); },
    archive: async value => { archived.push(structuredClone(value)); }, archived };
}
const state = (extra = {}) => ({ version: 1, timeZone: 'Asia/Jakarta', nextStart: START, sentIds: [], pending: null, ...extra });
const logger = { log() {}, error() {} };

test('hour boundaries use Jakarta local time and include midnight correctly', () => {
  assert.equal(hourStart(START + 3599999, 'Asia/Jakarta'), START);
  assert.equal(hourStart(START + HOUR, 'Asia/Jakarta'), START + HOUR);
  assert.equal(hourStart(Date.parse('2026-10-03T17:23:45.123Z'), 'Asia/Jakarta'), Date.parse('2026-10-03T17:00:00Z'));
});

test('hourly query scans all pages, filters successful payments and exact boundaries, and deduplicates payments', async () => {
  const requests = [];
  const client = createMayarClient({ apiKey: 'test', requestGapMs: 0, fetchImpl: async url => {
    requests.push(url);
    if (url.searchParams.has('startingAfter')) return json({ hasMore: false, data: [
      { id: 'balance2', transactionId: 'payment1', status: 'settled', createdAt: START, credit: 0,
        customer: { name: 'Buyer', mobile: '08123' }, paymentLink: { name: 'Free course' } },
      { id: 'payment2', status: 'paid', createdAt: START + HOUR - 1, amount: 12000 }
    ] });
    return json({ hasMore: true, nextStartingAfter: '12345', total: 0, data: [
      { id: 'balance1', transactionId: 'payment1', status: 'paid', createdAt: START },
      { id: 'previous', status: 'paid', createdAt: START - 1 },
      { id: 'next', status: 'paid', createdAt: START + HOUR },
      { id: 'unpaid', status: 'pending', createdAt: START + 1 }
    ] });
  } });
  const rows = await client.getHourlyTransactions(START, START + HOUR);
  assert.equal(requests.length, 2);
  for (const url of requests) {
    assert.equal(url.pathname, '/hl/v2/transactions');
    assert.equal(url.searchParams.get('startAt'), String(START));
    assert.equal(url.searchParams.get('endAt'), String(START + HOUR));
    assert.equal(url.searchParams.has('status'), false);
  }
  assert.deepEqual(rows.map(row => row.id), ['payment1', 'payment2']);
  assert.equal(rows[0].customerPhone, '08123');
  assert.equal(rows[0].product, 'Free course');
  assert.equal(rows[0].amount, 0);
});

test('hourly query rejects partial scans, repeated cursors and invalid successful records', async () => {
  for (const response of [
    { hasMore: true, nextStartingAfter: '12345', data: [{ id: 'p', status: 'paid', createdAt: START }] },
    { hasMore: true, data: [] },
    { hasMore: false, data: [{ status: 'paid', createdAt: START }] },
    { hasMore: false, data: [{ id: 'p', status: 'paid', createdAt: 'bad' }] }
  ]) {
    const client = createMayarClient({ apiKey: 'test', requestGapMs: 0, fetchImpl: async () => json(response) });
    await assert.rejects(client.getHourlyTransactions(START, START + HOUR), /Invalid transaction/);
  }
});

test('first activation waits for a completed hour and empty hours send nothing', async () => {
  let now = START + 20 * 60000;
  const store = memoryStore();
  const windows = [];
  const notifier = createHourlyNotifier({ now: () => now, store, logger,
    client: { getHourlyTransactions: async (...args) => { windows.push(args); return []; } },
    telegram: { sendMessage: async () => assert.fail('Empty window must not send') }
  });
  await notifier.runDue();
  assert.deepEqual(windows, []);
  now = START + HOUR;
  await notifier.runDue();
  await notifier.runDue();
  assert.deepEqual(windows, [[START, START + HOUR]]);
  assert.equal((await store.load()).nextStart, START + HOUR);
});

test('restarts catch up completed hours and suppress the same payment across windows', async () => {
  const store = memoryStore(state());
  const windows = [];
  const sent = [];
  const options = { now: () => START + 3 * HOUR + 12000, store, logger,
    client: { getHourlyTransactions: async (start, end) => { windows.push([start, end]); return [row('same-payment')]; } },
    telegram: { sendMessage: async text => sent.push(text) }
  };
  await createHourlyNotifier(options).runDue();
  await createHourlyNotifier(options).runDue();
  assert.deepEqual(windows, [0, 1, 2].map(i => [START + i * HOUR, START + (i + 1) * HOUR]));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Customer: Buyer\nPhone: 08123456789\nProduct: Course\nAmount: Rp/);
  assert.match(sent[0], /Time: 4 Oct 2026, 01:00:15/);
  assert.match(sent[0], /Asia\/Jakarta/);
});

test('split messages keep all transactions below the Telegram limit', () => {
  const rows = Array.from({ length: 60 }, (_, i) => row(`p${i}`, { product: '😀'.repeat(1000) }));
  const messages = buildMessages(rows, START, START + HOUR, 'Asia/Jakarta');
  assert.ok(messages.length > 1);
  assert.ok(messages.every(message => message.text.length <= 4000 && message.ids.length > 0));
  assert.ok(messages.every(message => message.text.isWellFormed()));
  assert.deepEqual(messages.flatMap(message => message.ids), rows.map(row => row.id));
  const missing = buildMessages([row('free', { amount: 0, customerPhone: '' })], START, START + HOUR, 'Asia/Jakarta')[0].text;
  assert.match(missing, /Phone: Not provided/);
  assert.match(missing, /Amount: Rp\s*0/);
});

test('failed sends preserve progress; a restart retries only unsent chunks', async () => {
  const store = memoryStore(state());
  const rows = Array.from({ length: 12 }, (_, i) => row(`p${i}`, { product: 'x'.repeat(700) }));
  const messages = buildMessages(rows, START, START + HOUR, 'Asia/Jakarta');
  let calls = 0;
  let scans = 0;
  const delivered = [];
  let now = START + HOUR;
  const options = { now: () => now, store, logger,
    client: { getHourlyTransactions: async () => { scans++; return rows; } },
    telegram: { sendMessage: async text => { if (++calls === 2) throw new Error('Telegram API error 500.'); delivered.push(text); } }
  };
  await createHourlyNotifier(options).runDue();
  assert.equal((await store.load()).nextStart, START);
  now += 60000;
  await createHourlyNotifier(options).runDue();
  assert.deepEqual(delivered, messages.map(message => message.text));
  assert.equal(scans, 1);
  assert.equal((await store.load()).nextStart, START + HOUR);
});

test('Mayar failure does not advance the hour or send a partial report', async () => {
  const store = memoryStore(state());
  const notifier = createHourlyNotifier({ now: () => START + HOUR, store, logger,
    client: { getHourlyTransactions: async () => { throw new Error('Mayar HTTP 500'); } },
    telegram: { sendMessage: async () => assert.fail('No partial notifications') }
  });
  await notifier.runDue();
  const saved = await store.load();
  assert.equal(saved.nextStart, START);
  assert.equal(saved.pending, null);
  assert.equal(saved.retry.attempts, 1);
});

test('overlapping scheduler calls share one scan and one send', async () => {
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let scans = 0;
  let sends = 0;
  const notifier = createHourlyNotifier({ now: () => START + HOUR, store: memoryStore(state()), logger,
    client: { getHourlyTransactions: async () => { scans++; await barrier; return [row('p')]; } },
    telegram: { sendMessage: async () => { sends++; } }
  });
  const first = notifier.runDue();
  const second = notifier.runDue();
  release();
  await Promise.all([first, second]);
  assert.equal(scans, 1);
  assert.equal(sends, 1);
});

test('scheduler wakes on the clock hour, even when started partway through a minute', async () => {
  let now = START + HOUR - 12345;
  const timers = [];
  let scans = 0;
  const notifier = createHourlyNotifier({ now: () => now, store: memoryStore(state()), logger,
    setTimer: (callback, ms) => { timers.push({ callback, ms }); return timers.length; }, clearTimer() {},
    client: { getHourlyTransactions: async () => { scans++; return []; } }, telegram: {}
  });
  notifier.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers[0].ms, 12345);
  now += timers[0].ms;
  timers[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scans, 1);
  await notifier.stop();
});

test('scheduler respects Telegram retry_after across minute wakeups', async () => {
  let now = START + HOUR;
  const timers = [];
  let attempts = 0;
  const notifier = createHourlyNotifier({ now: () => now, store: memoryStore(state()), logger,
    setTimer: (callback, ms) => { timers.push({ callback, ms }); return timers.length; }, clearTimer() {},
    client: { getHourlyTransactions: async () => [row('p')] },
    telegram: { sendMessage: async () => { attempts++; throw Object.assign(new Error('Telegram API error 429.'), { retryAfterMs: 120000 }); } }
  });
  notifier.start();
  await new Promise(resolve => setImmediate(resolve));
  now += 60000;
  timers.shift().callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  now += 60000;
  timers.shift().callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  await notifier.stop();
});

test('state persists privately on disk and corrupt state is not silently replaced', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-hourly-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.data', 'state.json');
  const store = createFileStore(file);
  assert.equal(await store.load(), null);
  await store.save(state());
  assert.deepEqual(await createFileStore(file).load(), state());
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await store.archive(state({ failedAt: START + HOUR }));
  const archiveFile = path.join(dir, '.data', 'failed-notifications', `${START}.json`);
  const archived = await createFileStore(archiveFile).load();
  assert.equal(archived.failedAt, START + HOUR);
  if (process.platform !== 'win32') assert.equal((await fs.stat(archiveFile)).mode & 0o777, 0o600);
  await store.archive(state({ failedAt: START + 2 * HOUR }));
  assert.equal((await createFileStore(archiveFile).load()).failedAt, START + HOUR);
  await fs.writeFile(file, '{bad json');
  await assert.rejects(store.load());
  const notifier = createHourlyNotifier({ client: {}, telegram: {}, store: memoryStore(state({ timeZone: 'UTC' })), logger });
  await assert.rejects(notifier.runDue(), /changed timezone/);
});

test('retry budgets survive restarts, archive once exhausted, and allow the next hour to send', async () => {
  for (const maxRetries of [0, 1, 3, 5]) {
    let now = START + HOUR;
    let calls = 0;
    let fail = true;
    const store = memoryStore(state());
    const options = { now: () => now, store, logger, maxRetries,
      client: { getHourlyTransactions: async () => [row(fail ? 'failed' : 'next-hour')] },
      telegram: { sendMessage: async () => { calls++; if (fail) throw new Error('Telegram API error 500.'); } }
    };
    for (let i = 0; i <= maxRetries; i++) {
      await createHourlyNotifier(options).runDue();
      assert.equal(calls, i + 1);
      // A restart or extra tick during the wait cannot trigger an early retry.
      await createHourlyNotifier(options).runDue();
      assert.equal(calls, i + 1);
      now += 60000;
    }
    assert.equal(store.archived.length, 1);
    assert.equal(store.archived[0].retry.attempts, maxRetries + 1);
    assert.equal((await store.load()).nextStart, START + HOUR);
    for (let i = 0; i < 5; i++) await createHourlyNotifier(options).runDue();
    assert.equal(calls, maxRetries + 1);
    fail = false;
    now = START + 2 * HOUR;
    await createHourlyNotifier(options).runDue();
    assert.equal(calls, maxRetries + 2);
    assert.equal((await store.load()).nextStart, START + 2 * HOUR);
    assert.equal((await store.load()).retry.attempts, 0);
  }
});

test('success on the final allowed retry clears the budget without archiving', async () => {
  let now = START + HOUR;
  let calls = 0;
  const store = memoryStore(state());
  const options = { now: () => now, store, logger,
    client: { getHourlyTransactions: async () => [row('p')] },
    telegram: { sendMessage: async () => { if (++calls < 4) throw new Error('Telegram API error 500.'); } }
  };
  for (let i = 0; i < 4; i++) {
    await createHourlyNotifier(options).runDue();
    now += 60000;
  }
  assert.equal(calls, 4);
  assert.equal(store.archived.length, 0);
  assert.equal((await store.load()).nextStart, START + HOUR);
});

test('exhausted scan failures are archived and rate-limit cooldown carries into later windows', async () => {
  let now = START + 2 * HOUR;
  let calls = 0;
  const store = memoryStore(state());
  const options = { now: () => now, store, logger, maxRetries: 0,
    client: { getHourlyTransactions: async () => { calls++; throw Object.assign(new Error('Mayar HTTP 429'), { retryAfterMs: 120000 }); } },
    telegram: { sendMessage: async () => assert.fail('No partial scan') }
  };
  await createHourlyNotifier(options).runDue();
  assert.equal(store.archived.length, 1);
  assert.equal(store.archived[0].pending, null);
  now += 60000;
  await createHourlyNotifier(options).runDue();
  assert.equal(calls, 1);
  now += 60000;
  await createHourlyNotifier(options).runDue();
  assert.equal(calls, 2);
  assert.equal(store.archived.length, 2);
});

test('archive storage failure keeps the failed hour intact and never sends beyond the retry limit', async () => {
  const store = memoryStore(state());
  let calls = 0;
  const archive = store.archive;
  store.archive = async () => { throw new Error('Disk full'); };
  const options = { now: () => START + HOUR, store, logger, maxRetries: 0,
    client: { getHourlyTransactions: async () => [row('p')] },
    telegram: { sendMessage: async () => { calls++; throw new Error('Telegram API error 500.'); } }
  };
  await assert.rejects(createHourlyNotifier(options).runDue(), /Disk full/);
  assert.equal((await store.load()).nextStart, START);
  store.archive = archive;
  await createHourlyNotifier(options).runDue();
  assert.equal(calls, 1);
  assert.equal(store.archived.length, 1);
});

test('Telegram sends plain text, validates responses and never leaks bot tokens through errors', async () => {
  const bodies = [];
  const client = createTelegramClient({ token: 'secret', chatId: '-123', fetchImpl: async (url, options) => {
    assert.equal(url, 'https://api.telegram.org/botsecret/sendMessage');
    bodies.push(JSON.parse(options.body));
    return json({ ok: true, result: { message_id: 1 } });
  } });
  await client.sendMessage('<b>Buyer</b>');
  assert.equal(bodies[0].chat_id, '-123');
  assert.equal(bodies[0].text, '<b>Buyer</b>');
  assert.equal(Object.hasOwn(bodies[0], 'parse_mode'), false);
  const failed = createTelegramClient({ token: 'secret', chatId: '123', fetchImpl: async () => { throw new Error('https://api.telegram.org/botsecret/sendMessage'); } });
  await assert.rejects(failed.sendMessage('test'), error => !error.message.includes('secret'));
  const throttled = createTelegramClient({ token: 'secret', chatId: '123', fetchImpl: async () => json({ ok: false, error_code: 429, parameters: { retry_after: 75 } }, 429) });
  await assert.rejects(throttled.sendMessage('test'), error => error.retryAfterMs === 75000);
  const forbidden = createTelegramClient({ token: 'secret', chatId: '123', fetchImpl: async () => json({ ok: false, error_code: 403 }) });
  await assert.rejects(forbidden.sendMessage('test'), /403/);
});
