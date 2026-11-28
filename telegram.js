const { setTimeout: delay } = require('node:timers/promises');

function createTelegramClient({ token, chatId, fetchImpl = fetch, wait = delay }) {
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required.');
  let nextSendAt = 0;

  async function request(method, data) {
    let response;
    let body;
    try {
      response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(20000)
      });
      body = await response.json();
    } catch {
      // Fetch errors can contain the URL, which includes the bot token.
      throw new Error('Telegram network error or invalid response.');
    }
    if (!response.ok || body?.ok !== true) {
      const code = Number(body?.error_code) || response.status;
      const error = new Error(`Telegram API error ${code}.`);
      const retry = Number(body?.parameters?.retry_after);
      if (code === 429 && Number.isFinite(retry) && retry > 0) error.retryAfterMs = retry * 1000;
      throw error;
    }
    return body.result;
  }

  return {
    async sendMessage(text) {
      if (!chatId) throw new Error('TELEGRAM_CHAT_ID is required.');
      if (!text || text.length > 4096) throw new Error('Invalid Telegram message length.');
      if (nextSendAt > Date.now()) await wait(nextSendAt - Date.now());
      // Plain text prevents customer/product names being interpreted as markup.
      try {
        return await request('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
      } finally {
        nextSendAt = Date.now() + 1100;
      }
    },
    async getChats() {
      const updates = await request('getUpdates', { timeout: 0, allowed_updates: ['message', 'channel_post'] });
      if (!Array.isArray(updates)) throw new Error('Invalid Telegram updates response.');
      const chats = new Map();
      for (const update of updates) {
        const chat = (update.message || update.channel_post)?.chat;
        if (chat) chats.set(String(chat.id), { id: String(chat.id), name: chat.title || chat.first_name || chat.username || '', type: chat.type });
      }
      return [...chats.values()];
    }
  };
}

module.exports = { createTelegramClient };
