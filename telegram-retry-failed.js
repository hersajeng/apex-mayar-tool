const fs = require('node:fs/promises');
const path = require('node:path');
const { readSetting, readTelegramConfig } = require('./config');
const { createMayarClient } = require('./server');
const { createTelegramClient } = require('./telegram');
const { HOUR, buildMessages, createFileStore, validateState, FAILED_DIRECTORY } = require('./hourly-notifier');
const { DEFAULT_MAX_RETRIES, withNotificationRetries } = require('./notification-retry');

async function resendFailed({ store, client, telegram, maxRetries = DEFAULT_MAX_RETRIES, wait, logger = console }) {
  const report = await store.load();
  if (!report) throw new Error('Failed report not found.');
  validateState(report, report.timeZone);
  if (report.recoveredAt) { logger.log('This report was already recovered. Nothing sent.'); return; }
  await withNotificationRetries(async () => {
    if (!report.pending) {
      const end = report.nextStart + HOUR;
      const rows = await client.getHourlyTransactions(report.nextStart, end);
      report.pending = { end, messages: buildMessages(rows, report.nextStart, end, report.timeZone), nextMessage: 0 };
      await store.save(report);
    }
    while (report.pending.nextMessage < report.pending.messages.length) {
      const message = report.pending.messages[report.pending.nextMessage];
      await telegram.sendMessage(message.text);
      report.pending.nextMessage++;
      await store.save(report);
    }
  }, { maxRetries, wait, logger });
  report.recoveredAt = Date.now();
  await store.save(report);
  logger.log(`Recovered report ${report.nextStart}. Hourly progress is unchanged.`);
}

async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && args[0] === '--list')) {
    let files;
    try { files = await fs.readdir(FAILED_DIRECTORY); }
    catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
    let count = 0;
    for (const file of files.filter(file => /^\d+\.json$/.test(file)).sort()) {
      const report = await createFileStore(path.join(FAILED_DIRECTORY, file)).load();
      validateState(report, report.timeZone);
      if (report.recoveredAt) continue;
      const format = value => new Intl.DateTimeFormat('en-GB', {
        timeZone: report.timeZone, dateStyle: 'medium', timeStyle: 'short', hour12: false
      }).format(new Date(value));
      console.log(`${report.nextStart}\t${format(report.nextStart)} – ${format(report.nextStart + HOUR)} (${report.timeZone})`);
      count++;
    }
    if (!count) console.log('No failed reports awaiting recovery.');
    else console.log('Resend one with: npm run telegram:retry-failed -- --id REPORT_ID');
    return;
  }
  if (args.length !== 2 || args[0] !== '--id' || !/^\d{1,16}$/.test(args[1])) {
    throw new Error('Use --list or --id REPORT_ID.');
  }
  const file = path.join(FAILED_DIRECTORY, `${args[1]}.json`);
  await fs.access(file);
  const config = readTelegramConfig();
  const apiKey = readSetting('MAYAR_API_KEY');
  if (!apiKey || !config.token || !config.chatId) throw new Error('Set MAYAR_API_KEY, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID first.');
  // Prevent two manual recovery processes from sending the same saved chunks.
  let lock;
  try { lock = await fs.open(`${file}.lock`, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('This report is locked by another recovery. See README.md for interrupted recovery.');
    throw error;
  }
  try {
    await resendFailed({ store: createFileStore(file), client: createMayarClient({ apiKey }),
      telegram: createTelegramClient(config), maxRetries: config.maxRetries });
  } finally {
    await lock.close();
    await fs.unlink(`${file}.lock`);
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { resendFailed };
