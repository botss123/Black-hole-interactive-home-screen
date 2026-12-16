'use strict';
// window.searchBridge for src/search/search.html (the "Jump to anything" window).

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('searchBridge', {
  items: () => ipcRenderer.invoke('search:items'),
  focus: (id) => ipcRenderer.send('search:focus', String(id)),
  launch: (id) => ipcRenderer.invoke('search:launch', String(id)),
  close: () => ipcRenderer.send('search:close'),
});
