const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DesktopUpdates, RELEASES_URL, newer } = require('./updates');
const asset = version => ({name:`Apex-Mayar-Tools-${version}-mac-universal.dmg`,browser_download_url:`${RELEASES_URL}/download/v${version}/Apex-Mayar-Tools-${version}-mac-universal.dmg`});
const response = value => ({ok:true,json:async()=>value});

test('stable version comparison excludes prereleases and downgrades', () => {
  assert.equal(newer('0.10.0','0.2.0'),true);
  for (const v of ['0.2.0','0.1.9','0.3.0-beta.1','bad']) assert.equal(newer(v,'0.2.0'),false);
});
test('macOS checks a public release and opens only its expected installer URL', async () => {
  const updates = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',fetchImpl:async(url,options)=>{
    assert.match(url,/api.github.com/);
    assert.equal(options.headers.Authorization,undefined);
    return response({tag_name:'v0.3.0',assets:[asset('0.3.0')]});
  }});
  await updates.check();
  assert.equal(updates.state.status,'available');
  assert.equal(updates.installerUrl(),asset('0.3.0').browser_download_url);
  await assert.rejects(updates.download());
});
test('empty releases, offline failures, missing installers and untrusted URLs have usable states', async () => {
  for (const [fetchImpl,status] of [
    [async()=>({status:404}),'empty'],
    [async()=>{throw new Error('secret token must not reach UI');},'error'],
    [async()=>response({tag_name:'v0.3.0',assets:[{...asset('0.3.0'),browser_download_url:'https://evil.example/setup.dmg'}]}),'empty'],
    [async()=>response({tag_name:'v0.2.0',assets:[]}), 'current']
  ]) {
    const updates = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',fetchImpl});
    await updates.check();
    assert.equal(updates.state.status,status);
    assert.doesNotMatch(updates.state.message,/secret token/);
    assert.throws(()=>updates.installerUrl());
  }
});
test('macOS in-app update downloads the ZIP, then installs only after a click', async () => {
  const base = `${RELEASES_URL}/download/v0.3.0/`;
  const assets = ['Apex-Mayar-Tools-0.3.0-mac-universal.dmg','Apex-Mayar-Tools-0.3.0-mac-universal.zip','latest-mac.yml'].map(name => ({name,browser_download_url:base+name}));
  const calls = [];
  const macInstaller = {
    blocker: () => '',
    download: async (update, progress) => { calls.push(['download', update]); progress(50); progress(100); },
    install: () => calls.push(['install'])
  };
  const updates = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',macInstaller,fetchImpl:async()=>response({tag_name:'v0.3.0',assets})});
  assert.equal(updates.state.manual,false);
  await updates.check();
  assert.equal(updates.state.status,'available');
  assert.equal(calls.length,0);
  assert.throws(()=>updates.install(),/belum siap/);
  await updates.download();
  assert.deepEqual(calls[0][1],{version:'0.3.0',filename:assets[1].name,zipUrl:base+assets[1].name,manifestUrl:base+'latest-mac.yml'});
  assert.equal(updates.state.status,'ready');
  updates.install();
  assert.deepEqual(calls.at(-1),['install']);
  assert.equal(updates.state.status,'installing');

  const blocked = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',macInstaller:{...macInstaller,blocker:()=>'Pindahkan ke Applications.'},fetchImpl:async()=>response({tag_name:'v0.3.0',assets})});
  await blocked.check();
  assert.equal(blocked.state.manual,true);
  assert.match(blocked.state.message,/Applications/);
  assert.equal(blocked.installerUrl(),assets[0].browser_download_url);

  const failing = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',macInstaller:{...macInstaller,download:async()=>{throw new Error('Checksum mismatch');}},fetchImpl:async()=>response({tag_name:'v0.3.0',assets})});
  await failing.check();
  await failing.download();
  assert.equal(failing.state.status,'error');
  assert.doesNotMatch(failing.state.message,/Checksum/);
});
test('macOS picks the ZIP and DMG built for its own architecture, falling back to universal', async () => {
  const base = `${RELEASES_URL}/download/v0.3.0/`;
  const names = ['arm64','x64','universal'].flatMap(arch => [`Apex-Mayar-Tools-0.3.0-mac-${arch}.zip`,`Apex-Mayar-Tools-0.3.0-mac-${arch}.dmg`]).concat('latest-mac.yml');
  const macInstaller = { blocker: () => '', download: async () => {}, install: () => {} };
  for (const [arch, available, expected] of [['arm64', names, 'arm64'], ['x64', names, 'x64'], ['arm64', names.filter(n => !n.includes('arm64')), 'universal']]) {
    const assets = available.map(name => ({name,browser_download_url:base+name}));
    const updates = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'darwin',arch,macInstaller,fetchImpl:async()=>response({tag_name:'v0.3.0',assets})});
    await updates.check();
    assert.equal(updates.macUpdate.filename,`Apex-Mayar-Tools-0.3.0-mac-${expected}.zip`);
    assert.equal(updates.installerUrl(),`${base}Apex-Mayar-Tools-0.3.0-mac-${expected}.dmg`);
  }
});
test('Windows update flow requires explicit download and preserves a ready update', async () => {
  const updater = new EventEmitter();
  let checks=0, downloads=0;
  updater.checkForUpdates=async()=>{checks++;updater.emit('update-available',{version:'0.3.0'});};
  updater.downloadUpdate=async()=>{downloads++;updater.emit('download-progress',{percent:75.5});updater.emit('update-downloaded',{version:'0.3.0'});};
  const updates = new DesktopUpdates({version:'0.2.0',packaged:true,platform:'win32',updater});
  assert.equal(updater.autoDownload,false);
  assert.equal(updater.autoInstallOnAppQuit,false);
  await updates.check();
  assert.equal(downloads,0);
  await updates.download();
  assert.equal(updates.state.status,'ready');
  await updates.check();
  assert.equal(checks,1);
  assert.equal(downloads,1);
});
test('development app never checks production releases', async () => {
  const updates = new DesktopUpdates({version:'0.2.0',packaged:false,fetchImpl:()=>{throw new Error('unexpected fetch');}});
  assert.equal((await updates.check()).status,'idle');
});

test('Linux and Chromebook get the .deb for their architecture as a manual download', async () => {
  const base = `${RELEASES_URL}/download/v0.4.0/`;
  const assets = ['amd64', 'arm64'].map(arch => `Apex-Mayar-Tools-0.4.0-linux-${arch}.deb`).map(name => ({name,browser_download_url:base+name}));
  for (const [arch, debArch] of [['x64', 'amd64'], ['arm64', 'arm64']]) {
    const updates = new DesktopUpdates({version:'0.3.0',packaged:true,platform:'linux',arch,fetchImpl:async()=>response({tag_name:'v0.4.0',assets})});
    assert.equal(updates.state.manual, true);
    await updates.check();
    assert.equal(updates.state.status, 'available');
    assert.equal(updates.installerUrl(), `${base}Apex-Mayar-Tools-0.4.0-linux-${debArch}.deb`);
    await assert.rejects(updates.download());
  }
  const missing = new DesktopUpdates({version:'0.3.0',packaged:true,platform:'linux',arch:'arm64',fetchImpl:async()=>response({tag_name:'v0.4.0',assets:assets.slice(0,1)})}); // amd64 only
  await missing.check();
  assert.equal(missing.state.status, 'empty');
});
