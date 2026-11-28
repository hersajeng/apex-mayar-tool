const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcher', {
  state: () => ipcRenderer.invoke('launcher:state'),
  save: settings => ipcRenderer.invoke('launcher:save', settings),
  start: () => ipcRenderer.invoke('launcher:start'),
  restart: () => ipcRenderer.invoke('launcher:restart'),
  stop: () => ipcRenderer.invoke('launcher:stop'),
  open: () => ipcRenderer.invoke('launcher:open'),
  checkUpdates: () => ipcRenderer.invoke('launcher:update-check'),
  downloadUpdate: () => ipcRenderer.invoke('launcher:update-download'),
  installUpdate: () => ipcRenderer.invoke('launcher:update-install'),
  openInstaller: () => ipcRenderer.invoke('launcher:update-installer'),
  openReleases: () => ipcRenderer.invoke('launcher:update-releases'),
  quit: () => ipcRenderer.invoke('launcher:quit'),
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('launcher:changed', listener);
    return () => ipcRenderer.removeListener('launcher:changed', listener);
  }
});
