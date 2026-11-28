const assert = require('node:assert/strict');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { parseLocalDate, parseWindow, sendNotification } = require('./telegram-notify');
const { HOUR, buildMessages } = require('./hourly-notifier');

test('default preview uses rolling last 60 minutes and --at selects the preceding hour', () => {
  const now = Date.parse('2026-10-04T06:35:12.345Z');
  assert.deepEqual(parseWindow([], now), { start: now - HOUR, end: now });
  const end = new Date(2026, 9, 4, 15, 0, 0).getTime();
  assert.deepEqual(parseWindow(['--at', '2026-10-04 15:00']), { start: end - HOUR, end });
  assert.equal(parseWindow(['--help']), null);
});

test('custom ranges preserve local dates, seconds and midnight crossings', () => {
  assert.deepEqual(parseWindow(['--from', '2026-10-03 23:30:05', '--to', '2026-10-04T00:30:10']), {
    start: new Date(2026, 9, 3, 23, 30, 5).getTime(), end: new Date(2026, 9, 4, 0, 30, 10).getTime()
  });
  assert.equal(new Date(parseLocalDate('2024-02-29 12:00')).getDate(), 29);
});

test('invalid dates and ambiguous CLI combinations fail before sending', () => {
  for (const value of ['2026-02-29 12:00', '2026-04-31 12:00', '2026-13-01 12:00', '2026-10-04 24:00',
    '2026-10-04 12:60', '2026-10-04 12:00:60', '2026-10-04', '10/04/2026 12:00', '2026-10-04T12:00Z']) {
    assert.throws(() => parseLocalDate(value));
  }
  for (const args of [
    ['--from', '2026-10-04 14:00'], ['--to', '2026-10-04 15:00'], ['--at'], ['--unknown'],
    ['--at', '2026-10-04 15:00', '--at', '2026-10-04 16:00'],
    ['--at', '2026-10-04 15:00', '--from', '2026-10-04 14:00'],
    ['--from', '2026-10-04 15:00', '--to', '2026-10-04 14:00'],
    ['--from', '2026-10-04 15:00', '--to', '2026-10-04 15:00']
  ]) assert.throws(() => parseWindow(args));
});

test('input parsing uses process local timezone, independently of message timezone', () => {
  for (const [zone, expected] of [['Asia/Tokyo', '2026-10-04T06:00:00.000Z'], ['Asia/Jakarta', '2026-10-04T08:00:00.000Z']]) {
    const result = spawnSync(process.execPath, ['-e', 'const {parseLocalDate}=require("./telegram-notify"); console.log(new Date(parseLocalDate("2026-10-04 15:00")).toISOString());'], {
      cwd: __dirname, env: { ...process.env, TZ: zone, TELEGRAM_TIMEZONE: 'UTC' }, encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
  const gap = spawnSync(process.execPath, ['-e', 'require("./telegram-notify").parseLocalDate("2026-03-08 02:30");'], {
    cwd: __dirname, env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8'
  });
  assert.notEqual(gap.status, 0);
  assert.match(gap.stderr, /nonexistent local date/);
});

const start = Date.parse('2026-10-04T05:00:00Z');
const rows = Array.from({ length: 12 }, (_, i) => ({
  id: `p${i}`, createdAt: start + i * 1000, customerName: 'Buyer', customerPhone: '08123', product: 'Course '.repeat(100), amount: 150000
}));
const logger = { log() {} };

test('manual sends reuse exact scheduled formatting, split messages, and allow repeated previews', async () => {
  const sent = [];
  const windows = [];
  const options = { start, end: start + HOUR, timeZone: 'Asia/Jakarta', logger,
    client: { getHourlyTransactions: async (...window) => { windows.push(window); return rows; } },
    telegram: { sendMessage: async text => { sent.push(text); } }
  };
  const expected = buildMessages(rows, start, start + HOUR, 'Asia/Jakarta').map(message => message.text);
  const first = await sendNotification(options);
  const second = await sendNotification(options);
  assert.deepEqual(first, { transactions: 12, messages: expected.length });
  assert.deepEqual(first, second);
  assert.deepEqual(sent, [...expected, ...expected]);
  assert.deepEqual(windows, [[start, start + HOUR], [start, start + HOUR]]);
  assert.match(sent[0], /4 Oct 2026, 12:00:00/);
});

test('empty scans and failed scans do not send messages', async () => {
  const logs = [];
  const options = { start, end: start + HOUR, timeZone: 'Asia/Jakarta', logger: { log: text => logs.push(text) },
    maxRetries: 0,
    client: { getHourlyTransactions: async () => [] }, telegram: { sendMessage: async () => assert.fail('Should not send') }
  };
  assert.deepEqual(await sendNotification(options), { transactions: 0, messages: 0 });
  assert.match(logs.at(-1), /No successful transactions/);
  options.client.getHourlyTransactions = async () => { throw new Error('Mayar HTTP 500'); };
  await assert.rejects(sendNotification(options), /Mayar HTTP 500/);
});

test('partial delivery reports confirmed messages and stops sending', async () => {
  let calls = 0;
  await assert.rejects(sendNotification({ start, end: start + HOUR, timeZone: 'Asia/Jakarta', logger,
    maxRetries: 0,
    client: { getHourlyTransactions: async () => rows },
    telegram: { sendMessage: async () => { if (++calls === 2) throw new Error('Telegram API error 429.'); } }
  }), /1 of .*429.*duplicates/);
  assert.equal(calls, 2);
});
