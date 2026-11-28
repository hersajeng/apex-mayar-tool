// Inspect staged blobs without printing any matching credential values.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { readSetting } = require('../config');
const names = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).toString().split('\0').filter(Boolean);
const localSecrets = [];
if (fs.existsSync('.env')) for (const line of fs.readFileSync('.env','utf8').split(/\r?\n/)) {
  const name = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line)?.[1];
  if (name && /KEY|TOKEN|SECRET|PASSWORD|CHAT_ID/.test(name)) {
    const value = readSetting(name);
    if (value.length >= 6) localSecrets.push(value);
  }
}
const patterns = [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, /\bgithub_pat_[A-Za-z0-9_]{40,}\b/, /\bAKIA[A-Z0-9]{16}\b/, /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/];
const blocked = [];
for (const name of names) {
  if (/(^|\/)(?:\.env(?:\..*)?|\.data|node_modules|dist|\.aws|\.codex|\.agents)(\/|$)|\.(?:pem|key|p12|pfx)$|(^|\/)settings\.json$/.test(name) && name !== '.env.example') { blocked.push(name); continue; }
  const body = execFileSync('git', ['show', `:${name}`], {maxBuffer:10*1024*1024}).toString();
  if (patterns.some(pattern=>pattern.test(body)) || localSecrets.some(secret=>body.includes(secret))) blocked.push(name);
}
if (blocked.length) {
  console.error('Secret check blocked these paths (values redacted):\n'+blocked.join('\n'));
  process.exitCode=1;
} else console.log(`PASS: ${names.length} staged files checked; no known local secrets, credential patterns, or forbidden paths found.`);
