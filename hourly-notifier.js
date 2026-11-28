const fs = require('node:fs/promises');
const path = require('node:path');
const { DEFAULT_MAX_RETRIES, validateMaxRetries, retryDelay, safeReason } = require('./notification-retry');

const HOUR = 60 * 60 * 1000;
const DEFAULT_STATE_FILE = path.join(__dirname, '.data', 'telegram-hourly.json');
const FAILED_DIRECTORY = path.join(__dirname, '.data', 'failed-notifications');

function hourStart(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(now));
  const value = type => Number(parts.find(part => part.type === type).value);
  return now - value('minute') * 60000 - value('second') * 1000 - ((now % 1000 + 1000) % 1000);
}

function formatTime(timestamp, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, dateStyle: 'medium', timeStyle: 'medium', hour12: false
  }).format(new Date(timestamp));
}

function buildMessages(rows, start, end, timeZone) {
  const header = `Mayar — successful transactions\n${formatTime(start, timeZone)} – ${formatTime(end, timeZone)} (${timeZone})\n`;
  const clean = (value, max = 700) => {
    const text = String(value || 'Not provided').replace(/[\r\n\t]+/g, ' ');
    if (text.length <= max) return text;
    // Do not split an emoji's UTF-16 surrogate pair when shortening a field.
    const prefix = text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '');
    return `${prefix}…`;
  };
  const messages = [];
  let message = { text: header, ids: [] };
  for (const row of rows) {
    const amount = row.amount !== null && row.amount !== '' && Number.isFinite(Number(row.amount))
      ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 }).format(Number(row.amount))
      : 'Not provided';
    const block = `\nCustomer: ${clean(row.customerName)}\nPhone: ${clean(row.customerPhone, 100)}\nProduct: ${clean(row.product)}\nAmount: ${amount}\nTime: ${formatTime(row.createdAt, timeZone)}\n`;
    if (message.text.length + block.length > 4000) {
      messages.push(message);
      message = { text: header, ids: [] };
    }
    message.text += block;
    message.ids.push(row.id);
  }
  if (message.ids.length) messages.push(message);
  return messages;
}

function createFileStore(file = DEFAULT_STATE_FILE) {
  return {
    async archive(state) {
      const archive = createFileStore(path.join(path.dirname(file), 'failed-notifications', `${state.nextStart}.json`));
      // A crash after archiving but before advancing the hour must not overwrite
      // the report, especially if a manual recovery has already started.
      if (!await archive.load()) await archive.save(state);
    },
    async load() {
      try { return JSON.parse(await fs.readFile(file, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    async save(state) {
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify(state), { mode: 0o600 });
      await fs.rename(temp, file);
    }
  };
}

function validateState(state, timeZone) {
  if (state.version !== 1 || state.timeZone !== timeZone || !Number.isSafeInteger(state.nextStart) ||
      !Array.isArray(state.sentIds) || state.sentIds.some(id => typeof id !== 'string') ||
      (state.retry !== undefined && (!state.retry || !Number.isInteger(state.retry.attempts) || state.retry.attempts < 0 ||
        !Number.isSafeInteger(state.retry.nextAttemptAt) || state.retry.nextAttemptAt < 0)) ||
      (state.pending !== null && (!state.pending || state.pending.end !== state.nextStart + HOUR ||
        !Array.isArray(state.pending.messages) || !Number.isInteger(state.pending.nextMessage) ||
        state.pending.nextMessage < 0 || state.pending.nextMessage > state.pending.messages.length ||
        state.pending.messages.some(message => typeof message.text !== 'string' || message.text.length > 4096 ||
          !Array.isArray(message.ids) || message.ids.some(id => typeof id !== 'string'))))) {
    throw new Error('Invalid hourly notification state or changed timezone. See README.md.');
  }
}

function createHourlyNotifier({ client, telegram, timeZone = 'Asia/Jakarta', store = createFileStore(),
  now = Date.now, logger = console, setTimer = setTimeout, clearTimer = clearTimeout, maxRetries = DEFAULT_MAX_RETRIES }) {
  validateMaxRetries(maxRetries);
  let active = null;
  let timer;
  let stopped = true;
  let retryAt = 0;

  async function run() {
    const boundary = hourStart(now(), timeZone);
    let state = await store.load();
    if (!state) {
      // First activation starts with the current hour; no surprise historical flood.
      state = { version: 1, timeZone, nextStart: boundary, sentIds: [], pending: null };
      await store.save(state);
    }
    validateState(state, timeZone);
    state.retry ??= { attempts: 0, nextAttemptAt: 0 };
    retryAt = state.retry.nextAttemptAt;
    const sent = new Set(state.sentIds);
    while (state.nextStart + HOUR <= boundary) {
      if (state.retry.attempts > maxRetries) {
        await store.archive({ ...state, sentIds: [], failedAt: now() });
        logger.error(`Telegram hourly: report ${state.nextStart} exhausted ${state.retry.attempts} attempts; saved for manual resend. Future hours will continue.`);
        state.nextStart += HOUR;
        state.pending = null;
        state.retry = { attempts: 0, nextAttemptAt: retryAt };
        await store.save(state);
        continue;
      }
      if (retryAt > now()) return;
      // Persist attempt consumption before network calls so restarting cannot
      // reset the retry budget. Old v1 state without retry metadata still works.
      state.retry.attempts++;
      state.retry.nextAttemptAt = now() + 60000;
      await store.save(state);
      try {
        if (!state.pending) {
          const end = state.nextStart + HOUR;
          const rows = await client.getHourlyTransactions(state.nextStart, end);
          state.pending = { end, messages: buildMessages(rows.filter(row => !sent.has(row.id)), state.nextStart, end, timeZone), nextMessage: 0 };
          // Freeze the complete window before sending. Retries resume this exact batch.
          await store.save(state);
        }
        while (state.pending.nextMessage < state.pending.messages.length) {
          const message = state.pending.messages[state.pending.nextMessage];
          await telegram.sendMessage(message.text);
          for (const id of message.ids) sent.add(id);
          state.sentIds = [...sent];
          state.pending.nextMessage++;
          await store.save(state);
        }
      } catch (error) {
        retryAt = now() + retryDelay(error);
        state.retry.nextAttemptAt = retryAt;
        state.retry.reason = safeReason(error);
        await store.save(state);
        if (state.retry.attempts > maxRetries) continue;
        logger.error(`Telegram hourly failed: ${safeReason(error)} Retry ${state.retry.attempts}/${maxRetries} at ${new Date(retryAt).toISOString()}.`);
        return;
      }
      const count = state.pending.messages.reduce((sum, message) => sum + message.ids.length, 0);
      logger.log(`Telegram hourly: ${new Date(state.nextStart).toISOString()} — ${count} transaction(s).`);
      state.nextStart = state.pending.end;
      state.pending = null;
      state.retry = { attempts: 0, nextAttemptAt: 0 };
      retryAt = 0;
      await store.save(state);
    }
  }

  function runDue() {
    if (!active) active = run().finally(() => { active = null; });
    return active;
  }

  async function tick() {
    try { await runDue(); }
    catch (error) {
      // Storage problems do not discard a report or send without a checkpoint.
      retryAt = now() + 60000;
      logger.error(`Telegram hourly state error: ${safeReason(error)} Will recheck storage in one minute.`);
    }
    if (!stopped) {
      const current = now();
      const next = retryAt > current ? retryAt : hourStart(current, timeZone) + HOUR;
      // Wake at most a minute apart to handle sleep and wall-clock changes.
      timer = setTimer(() => {
        if (retryAt && now() < retryAt) scheduleRetry();
        else void tick();
      }, Math.max(1, Math.min(60000, next - current)));
    }
  }

  function scheduleRetry() {
    if (!stopped) timer = setTimer(() => {
      if (now() < retryAt) scheduleRetry(); else void tick();
    }, Math.max(1, Math.min(60000, retryAt - now())));
  }

  return {
    runDue,
    start() { if (stopped) { stopped = false; void tick(); } },
    stop() { stopped = true; clearTimer(timer); return active || Promise.resolve(); }
  };
}

module.exports = { HOUR, hourStart, buildMessages, createFileStore, createHourlyNotifier, validateState, FAILED_DIRECTORY };
