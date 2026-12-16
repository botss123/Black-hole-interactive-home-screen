'use strict';
// Exposes window.desktop, exactly the bridge in src/shared/contract.js (BRIDGE_METHODS).
// Sandboxed preload: it can only require('electron'), so the method names are listed here
// and tests/main/preload.test.js checks them against BRIDGE_METHODS.

const { contextBridge, ipcRenderer } = require('electron');

// State channels remember their latest value and replay it to late subscribers,
// so the scene never misses items/mode sent before it subscribed. Event channels do not.
const STATE = ['desktop:items', 'desktop:mode', 'desktop:iconsHidden', 'desktop:heading', 'desktop:frameCap'];
const latest = new Map();
for (const ch of STATE) ipcRenderer.on(ch, (_e, v) => latest.set(ch, v));

function subscribe(channel) {
  return (cb) => {
    if (typeof cb !== 'function') throw new TypeError(`${channel}: callback must be a function`);
    const handler = (_e, v) => cb(v);
    ipcRenderer.on(channel, handler);
    if (latest.has(channel)) {
      const v = latest.get(channel);
      queueMicrotask(() => cb(v));
    }
    return () => ipcRenderer.removeListener(channel, handler);
  };
}

contextBridge.exposeInMainWorld('desktop', {
  onItems: subscribe('desktop:items'),
  onPointer: subscribe('desktop:pointer'),
  onMode: subscribe('desktop:mode'),
  onArrive: subscribe('desktop:arrive'),
  onIconsHidden: subscribe('desktop:iconsHidden'),
  onFocusItem: subscribe('desktop:focusItem'),
  onHeading: subscribe('desktop:heading'),
  launch: (id) => ipcRenderer.invoke('desktop:launch', String(id)),
  sceneReady: () => ipcRenderer.send('desktop:sceneReady'),
});

// Not part of the contract (yet): the battery-saver frame cap. cb(fps) with fps = 30 or 0 (no cap).
contextBridge.exposeInMainWorld('desktopExtras', {
  onFrameCap: subscribe('desktop:frameCap'),
});
