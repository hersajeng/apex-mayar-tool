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
