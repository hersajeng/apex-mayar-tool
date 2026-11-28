const { readSetting, readTelegramConfig } = require('./config');
const { createMayarClient } = require('./server');
const { createTelegramClient } = require('./telegram');
const { HOUR, buildMessages } = require('./hourly-notifier');
const { DEFAULT_MAX_RETRIES, withNotificationRetries } = require('./notification-retry');

const HELP = `Send a manual transaction notification to your configured Telegram chat.

Usage:
  npm run telegram:notify
  npm run telegram:notify -- --at "2026-10-04 15:00"
  npm run telegram:notify -- --from "2026-10-04 14:00" --to "2026-10-04 15:00"

No arguments: the preceding 60 minutes, ending now.
--at: the preceding 60 minutes, ending at this date/time.
--from and --to: a custom range (start included, end excluded).
Dates use YYYY-MM-DD HH:mm or YYYY-MM-DD HH:mm:ss in the laptop's local timezone.
Message times use TELEGRAM_TIMEZONE, matching the hourly notifications.
Only paid/settled transactions are sent. Empty ranges send nothing.
Manual sends do not update hourly progress; repeating a command sends again.
Failures retry TELEGRAM_MAX_RETRIES times (default 3), waiting at least 60 seconds.
`;

function parseLocalDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) throw new Error('Use a local date/time such as "2026-10-04 14:00" (no timezone suffix).');
  const [year, month, day, hour, minute, second] = match.slice(1).map(value => Number(value || 0));
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, second, 0);
  // Reject rolled-over dates and nonexistent local times during a DST jump.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
      date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second) {
    throw new Error('Invalid or nonexistent local date/time.');
  }
  return date.getTime();
}

function parseWindow(args, now = Date.now()) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return null;
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i];
    if (!['--at', '--from', '--to'].includes(option)) throw new Error('Unknown option. Use --help for usage.');
    if (Object.hasOwn(options, option)) throw new Error(`Duplicate option ${option}.`);
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing date/time for ${option}.`);
    options[option] = parseLocalDate(args[i + 1]);
  }
  if (Object.hasOwn(options, '--at') && Object.keys(options).length !== 1) {
    throw new Error('Use --at alone, or use --from with --to.');
  }
  const hasFrom = Object.hasOwn(options, '--from');
  const hasTo = Object.hasOwn(options, '--to');
  if (hasFrom !== hasTo) throw new Error('--from and --to must be provided together.');
  const end = options['--to'] ?? options['--at'] ?? now;
  const start = options['--from'] ?? end - HOUR;
  if (start >= end) throw new Error('--from must be earlier than --to.');
  return { start, end };
}

async function sendNotification({ start, end, client, telegram, timeZone, logger = console,
  maxRetries = DEFAULT_MAX_RETRIES, wait }) {
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localTime = value => new Intl.DateTimeFormat('en-GB', {
    timeZone: localZone, dateStyle: 'medium', timeStyle: 'medium', hour12: false
  }).format(new Date(value));
  logger.log(`Checking ${localTime(start)} to ${localTime(end)} (${localZone}, end excluded).`);
  logger.log(`Telegram message times: ${timeZone}.`);
  // Reuse the scheduled report's complete scan and formatter, without its state store.
  let rows;
  let messages;
  let sent = 0;
  try {
    await withNotificationRetries(async () => {
      if (!messages) {
        rows = await client.getHourlyTransactions(start, end);
        messages = buildMessages(rows, start, end, timeZone);
      }
      while (sent < messages.length) {
        await telegram.sendMessage(messages[sent].text);
        sent++;
      }
    }, { maxRetries, wait, logger });
  } catch (error) {
    throw new Error(`Notification failed after ${maxRetries + 1} attempts; ${sent} of ${messages?.length ?? 'unknown'} message(s) confirmed: ${error.message} Re-running may send duplicates.`);
  }
  if (!messages.length) {
    logger.log('No successful transactions in this range. No Telegram message sent.');
    return { transactions: 0, messages: 0 };
  }
  logger.log(`Sent ${rows.length} transaction(s) in ${sent} Telegram message(s). Hourly progress is unchanged.`);
  return { transactions: rows.length, messages: sent };
}

async function main(args = process.argv.slice(2)) {
  const window = parseWindow(args);
  if (!window) { console.log(HELP); return; }
  const config = readTelegramConfig();
  const apiKey = readSetting('MAYAR_API_KEY');
  if (!apiKey || !config.token || !config.chatId) {
    throw new Error('Set MAYAR_API_KEY, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env first.');
  }
  await sendNotification({ ...window, timeZone: config.timeZone, maxRetries: config.maxRetries,
    client: createMayarClient({ apiKey }), telegram: createTelegramClient(config) });
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { parseLocalDate, parseWindow, sendNotification };
