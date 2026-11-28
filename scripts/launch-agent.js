const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const label = 'id.apex.mayar-tools';
const domain = `gui/${process.getuid()}`;
const target = `${domain}/${label}`;
const installed = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const data = path.join(root, '.data');
const prepared = path.join(data, `${label}.plist`);

function run(command, args, required = true) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (required && (result.error || result.status !== 0)) {
    throw new Error(`${command} failed: ${result.error?.message || result.stderr.trim()}`);
  }
  return result;
}

function prepare() {
  const xml = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]));
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(process.execPath)}</string><string>${xml(path.join(root, 'server.js'))}</string></array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>${xml(path.join(data, 'service.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(path.join(data, 'service-error.log'))}</string>
</dict>
</plist>
`;
  fs.writeFileSync(prepared, body, { mode: 0o600 });
  run('/usr/bin/plutil', ['-lint', prepared]);
  return prepared;
}

function existingApp() {
  const result = run('/usr/sbin/lsof', ['-nP', '-iTCP:3000', '-sTCP:LISTEN', '-t'], false);
  const pids = [...new Set(result.stdout.trim().split(/\s+/).filter(Boolean))];
  if (!pids.length) return null;
  if (pids.length !== 1 || !/^\d+$/.test(pids[0])) throw new Error('Port 3000 is occupied. Stop its listener before installing.');
  const pid = pids[0];
  const cwd = run('/usr/sbin/lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).stdout;
  const command = run('/bin/ps', ['-p', pid, '-o', 'command=']).stdout.trim();
  const expected = new Set(['node server.js', `${process.execPath} server.js`, `${process.execPath} ${path.join(root, 'server.js')}`]);
  if (!cwd.split('\n').includes(`n${root}`) || !expected.has(command)) {
    throw new Error('Port 3000 belongs to another process. Stop it before installing; no process was changed.');
  }
  return Number(pid);
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('Automatic startup requires macOS.');
  const action = process.argv[2];
  if (action === 'prepare') { console.log(`Validated: ${prepare()}`); return; }
  if (action === 'status') {
    const result = run('/bin/launchctl', ['print', target], false);
    if (result.status !== 0) { console.log('Automatic startup service is not loaded.'); return; }
    console.log(result.stdout.split('\n').filter(line => /^\s*(state|pid|runs|last exit code|program|path) =/.test(line)).join('\n'));
    return;
  }
  if (action === 'disable') {
    run('/bin/launchctl', ['disable', target]);
    run('/bin/launchctl', ['bootout', target], false);
    console.log('Automatic startup disabled and service stopped. Use npm run auto:install to re-enable.');
    return;
  }
  if (action !== 'install') throw new Error('Use prepare, install, status, or disable.');
  prepare();
  const loaded = run('/bin/launchctl', ['print', target], false).status === 0;
  if (loaded) { console.log('Service is already loaded. Use npm run auto:status to check it.'); return; }
  const pid = existingApp();
  fs.mkdirSync(path.dirname(installed), { recursive: true, mode: 0o700 });
  fs.copyFileSync(prepared, installed);
  fs.chmodSync(installed, 0o600);
  if (pid) {
    console.log(`Moving the existing app (PID ${pid}) under macOS supervision.`);
    process.kill(pid, 'SIGTERM');
    for (let attempt = 0; attempt < 50; attempt++) {
      try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') break; throw error; }
      if (attempt === 49) throw new Error('The existing app has not stopped. Wait and rerun the installer.');
      await delay(100);
    }
  }
  run('/bin/launchctl', ['enable', target]);
  run('/bin/launchctl', ['bootstrap', domain, installed]);
  console.log(`Installed: ${installed}`);
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(500);
    const status = run('/bin/launchctl', ['print', target], false);
    if (!/state = running/.test(status.stdout)) continue;
    try {
      const response = await fetch('http://127.0.0.1:3000/', { signal: AbortSignal.timeout(1000) });
      if (response.ok && (await response.text()).includes('app.js')) {
        console.log('Automatic startup is running; http://localhost:3000 is responding.');
        return;
      }
    } catch { /* Allow the server time to start. */ }
  }
  throw new Error('Service installed but startup was not verified. Check .data/service-error.log.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
