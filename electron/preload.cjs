const { contextBridge, ipcRenderer, webUtils } = require('electron');

Object.defineProperty(File.prototype, 'path', {
  get() {
    return webUtils.getPathForFile(this);
  }
});

contextBridge.exposeInMainWorld('caelura', {
  minimize: () => ipcRenderer.send('window-minimize'),
  close: () => ipcRenderer.send('window-close'),
  toggleAlwaysOnTop: (flag) => ipcRenderer.send('window-toggle-ontop', flag),
  setWindowMode: (mode) => ipcRenderer.send('set-window-mode', mode),
  setPillExpanded: (isExpanded) => ipcRenderer.send('set-pill-expanded', isExpanded),
  startDrag: (filePath) => ipcRenderer.send('start-drag', filePath),
  extractFileText: (filePath) => ipcRenderer.invoke('extract-file-text', filePath),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  getScreenContext: () => ipcRenderer.invoke('get-screen-context'),
  saveToVault: (key, value) => ipcRenderer.invoke('vault-save', { key, value }),
  loadVault: () => ipcRenderer.invoke('vault-load'),
  clearVault: () => ipcRenderer.invoke('vault-clear-cache'),
  speakNeural: (text, voice) => ipcRenderer.invoke('speak-neural', { text, voice }),
  captureScreen: () => ipcRenderer.invoke('capture-screen'),
  saveChat: (id, title, messages) => ipcRenderer.invoke('chat-save', { id, title, messages }),
  loadChats: () => ipcRenderer.invoke('chat-load'),
  deleteChat: (id) => ipcRenderer.invoke('chat-delete', id),
  askOllama: (prompt, options) => ipcRenderer.invoke('ask-ollama', { prompt, ...options }),
  executeTask: (command) => ipcRenderer.invoke('execute-task', command),
  onProactiveTrigger: (callback) => ipcRenderer.on('proactive-trigger', (e, text) => callback(text)),
  getActiveWindowInfo: () => ipcRenderer.invoke('get-active-window-info'),
  getAllWindowsInfo: () => ipcRenderer.invoke('get-all-windows-info'),
  getDesktopAudioSourceId: () => ipcRenderer.invoke('get-desktop-audio-source-id'),
  getMainWindowBounds: () => ipcRenderer.invoke('get-main-window-bounds'),
  onLaserPointerTriggered: (callback) => ipcRenderer.on('laser-pointer-triggered', (e, data) => callback(data)),
  triggerLaserPointer: (x, y, label) => ipcRenderer.invoke('trigger-laser-pointer', { x, y, label }),
  transcribeAudio: (audioBuffer) => ipcRenderer.invoke('transcribe-audio', audioBuffer)
});
