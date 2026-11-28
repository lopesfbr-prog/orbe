const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('entrada', {
  pergunta: (fn) => ipcRenderer.on('pergunta', (_e, q) => fn(q)),
  enviar: (texto) => ipcRenderer.send('entrada', texto),
});
