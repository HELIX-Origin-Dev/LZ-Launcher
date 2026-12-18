const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('installerApi', {
  getState: () => ipcRenderer.invoke('get-state'),
  getEngineStatus: () => ipcRenderer.invoke('get-engine-status'),
  retryEnginePrep: () => ipcRenderer.send('retry-engine-prep'),
  browseDir: (current) => ipcRenderer.invoke('browse-dir', current),
  freeSpace: (dir) => ipcRenderer.invoke('free-space', dir),
  startInstall: (opts) => ipcRenderer.send('start-install', opts),
  cancelInstall: () => ipcRenderer.send('cancel-install'),
  startUninstall: (opts) => ipcRenderer.send('start-uninstall', opts),
  launchApp: (dir) => ipcRenderer.send('launch-app', dir),
  finish: (code) => ipcRenderer.send('finish', code),
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close'),
  onInstallProgress: (cb) => ipcRenderer.on('install-progress', (_e, data) => cb(data)),
  onInstallDone: (cb) => ipcRenderer.on('install-done', (_e, data) => cb(data)),
  onUninstallDone: (cb) => ipcRenderer.on('uninstall-done', (_e, data) => cb(data)),
  onEngineStatus: (cb) => ipcRenderer.on('engine-status', (_e, data) => cb(data)),
  onTheme: (cb) => ipcRenderer.on('theme', (_e, data) => cb(data)),
});
