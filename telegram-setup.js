const { readTelegramConfig } = require('./config');
const { createTelegramClient } = require('./telegram');

async function main() {
  const config = readTelegramConfig();
  const client = createTelegramClient(config);
  const command = process.argv[2];
  if (command === 'chats') {
    const chats = await client.getChats();
    if (!chats.length) console.log('No chats found. Send /start to your bot (or /start@YourBotUsername in your group), then run this command again.');
    for (const chat of chats) console.log(`${chat.id}\t${chat.type}\t${chat.name}`);
  } else if (command === 'test') {
    await client.sendMessage(`Apex Mayar: Telegram setup works. Hourly alerts use ${config.timeZone}.`);
    console.log('Test message sent.');
  } else throw new Error('Use npm run telegram:chats or npm run telegram:test.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
