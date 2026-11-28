const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_MAX_RETRIES, validateMaxRetries } = require('./notification-retry');

function readSetting(name) {
  if (Object.hasOwn(process.env, name)) return process.env[name].trim();
  try {
    const line = fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)
      .find(entry => entry.trimStart().startsWith(`${name}=`) || new RegExp(`^\\s*${name}\\s*=`).test(entry));
    if (!line) return '';
    return line.slice(line.indexOf('=') + 1).trim()
      .replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, double, single) => double ?? single);
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

function readTelegramConfig(setting = readSetting) {
  const enabled = setting('TELEGRAM_ENABLED');
  if (enabled && !['true', 'false'].includes(enabled)) throw new Error('TELEGRAM_ENABLED must be true or false.');
  const retries = setting('TELEGRAM_MAX_RETRIES');
  if (retries && !/^\d+$/.test(retries)) throw new Error('TELEGRAM_MAX_RETRIES must be an integer from 0 to 100.');
  const config = {
    enabled: enabled === 'true',
    token: setting('TELEGRAM_BOT_TOKEN'),
    chatId: setting('TELEGRAM_CHAT_ID'),
    timeZone: setting('TELEGRAM_TIMEZONE') || 'Asia/Jakarta',
    maxRetries: validateMaxRetries(retries === '' ? DEFAULT_MAX_RETRIES : Number(retries))
  };
  new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone });
  if (config.enabled && (!config.token || !config.chatId || !setting('MAYAR_API_KEY'))) {
    throw new Error('Telegram alerts require MAYAR_API_KEY, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
  }
  return config;
}

module.exports = { readSetting, readTelegramConfig };
