// Browser stand-in for window.desktop (the Electron preload bridge). Same methods as the
// contract in src/shared/contract.js: real mouse events, mock items, launches logged.
// URL options: ?icons=shown (Windows icons visible: star clicks do nothing),
// ?heading=0, ?mode=idle|paused.

import { mockItems } from './mock-items.js';

export function createMockBridge({ items = mockItems, win = window } = {}) {
  const params = new URLSearchParams(win.location.search);
  const subs = { items: [], pointer: [], mode: [], arrive: [], iconsHidden: [], focusItem: [], heading: [] };
  const state = {
    items,
    mode: ['full', 'idle', 'paused'].includes(params.get('mode')) ? params.get('mode') : 'full',
    iconsHidden: params.get('icons') !== 'shown',
    heading: params.get('heading') !== '0',
  };
  const later = (fn) => win.setTimeout(fn, 0);
  const launches = [];

  const bridge = {
    onItems(cb) { subs.items.push(cb); later(() => cb(state.items)); },
    onPointer(cb) {
      subs.pointer.push(cb);
      if (subs.pointer.length > 1) return;
      const send = (type) => (e) => {
        const ev = { type, x: e.clientX, y: e.clientY, button: e.button ?? 0, deltaY: e.deltaY ?? 0 };
        for (const f of subs.pointer) f(ev);
      };
      win.addEventListener('pointermove', send('move'), { passive: true });
      win.addEventListener('pointerdown', send('down'));
      win.addEventListener('pointerup', send('up'));
      win.addEventListener('wheel', send('wheel'), { passive: true });
    },
    onMode(cb) {
      subs.mode.push(cb);
      if (state.mode !== 'full') later(() => cb(state.mode));
      if (subs.mode.length === 1) {
        win.document.addEventListener('visibilitychange', () => {
          bridge.emit('mode', win.document.hidden ? 'paused' : 'full');
        });
      }
    },
    onArrive(cb) { subs.arrive.push(cb); },
    onIconsHidden(cb) { subs.iconsHidden.push(cb); later(() => cb(state.iconsHidden)); },
    onFocusItem(cb) { subs.focusItem.push(cb); },
    onHeading(cb) { subs.heading.push(cb); later(() => cb(state.heading)); },
    async launch(id) {
      const item = state.items.find((i) => i.id === id);
      launches.push(id);
      const res = !item || item.label === 'steamapps' ? { ok: false, error: 'missing' } : { ok: true };
      console.info('[mock] launch', item ? item.label : id, res);
      return res;
    },
    sceneReady() { bridge.readyCount = (bridge.readyCount || 0) + 1; console.info('[mock] sceneReady'); },

    // --- test helpers (not part of the contract) ---
    launches,
    emit(event, payload) {
      if (event === 'items') state.items = payload;
      if (event === 'mode') state.mode = payload;
      const map = { items: 'items', mode: 'mode', arrive: 'arrive', iconsHidden: 'iconsHidden', focusItem: 'focusItem', heading: 'heading' };
      for (const f of subs[map[event]] || []) f(payload);
    },
  };
  return bridge;
}
