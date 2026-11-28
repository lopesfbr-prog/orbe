const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('orbe', {
  on: (ch, fn) => ipcRenderer.on(ch, (_e, d) => fn(d)),
  played: (id) => ipcRenderer.send('played', id),
  hover: (over) => ipcRenderer.send('hover', over),
  click: () => ipcRenderer.send('click'),
  bargein: () => ipcRenderer.send('bargein'),
  log: (s) => ipcRenderer.send('log', s),
});
