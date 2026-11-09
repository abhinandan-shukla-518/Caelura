const { contextBridge, ipcRenderer } = require('electron');

// Expose secure, isolated API to React renderer
contextBridge.exposeInMainWorld('caelura', {
  minimize: () => ipcRenderer.send('window-minimize'),
  close: () => ipcRenderer.send('window-close'),
  toggleAlwaysOnTop: (flag) => ipcRenderer.send('window-toggle-ontop', flag),
  getScreenContext: () => ipcRenderer.invoke('get-screen-context'),
  saveToVault: (key, value) => ipcRenderer.invoke('vault-save', { key, value }),
  loadVault: () => ipcRenderer.invoke('vault-load'),
  clearVault: () => ipcRenderer.invoke('vault-clear-cache')
});
