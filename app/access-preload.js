const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('access', {
  drag: () => ipcRenderer.send('access:drag'),
  onStep: (cb) => ipcRenderer.on('access:step', (_e, step) => cb(step)),
});
