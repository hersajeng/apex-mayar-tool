// Test-only entry point, excluded from packaged apps.
const { app, shell, Tray } = require('electron');
if (!process.env.APEX_SMOKE_PROFILE) throw new Error('APEX_SMOKE_PROFILE is required');
app.setPath('userData', process.env.APEX_SMOKE_PROFILE);
global.apexSmoke = { opened: [], menu: null };
shell.openExternal = async url => { global.apexSmoke.opened.push(url); };
const originalMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  global.apexSmoke.menu = menu;
  return originalMenu.call(this, menu);
};
require('../desktop/main');
