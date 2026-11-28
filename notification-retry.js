const { setTimeout: delay } = require('node:timers/promises');

const DEFAULT_MAX_RETRIES = 3;

function validateMaxRetries(value) {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new Error('TELEGRAM_MAX_RETRIES must be an integer from 0 to 100.');
  }
  return value;
}

function retryDelay(error) {
  return Math.max(60000, Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : 0);
}

function safeReason(error) {
  return /^(Mayar HTTP \d+|Telegram API error \d+\.|Telegram network error or invalid response\.|Invalid hourly notification state or changed timezone\. See README\.md\.)$/.test(error.message)
    ? error.message : 'Check API access and notification state file permissions.';
}

async function withNotificationRetries(operation, { maxRetries = DEFAULT_MAX_RETRIES, wait = delay, logger = console } = {}) {
  validateMaxRetries(maxRetries);
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt >= maxRetries) throw error;
      const ms = retryDelay(error);
      logger.log(`Notification failed: ${safeReason(error)} Retry ${attempt + 1}/${maxRetries} in ${Math.ceil(ms / 1000)} seconds.`);
      await wait(ms);
    }
  }
}

module.exports = { DEFAULT_MAX_RETRIES, validateMaxRetries, retryDelay, safeReason, withNotificationRetries };
