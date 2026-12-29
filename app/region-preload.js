// For region.html (pick the area to record) and recbar.html (Stop while recording).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('region', {
  done: (rect) => ipcRenderer.send('region:done', rect),
  esc: () => ipcRenderer.send('region:esc'),
  cancel: () => ipcRenderer.send('region:cancel'),
  windows: () => ipcRenderer.invoke('region:windows'),   // open windows, front to back
  stop: () => ipcRenderer.send('region:stop'),
  discard: () => ipcRenderer.send('region:discard'),     // stop, and don't keep it
});
