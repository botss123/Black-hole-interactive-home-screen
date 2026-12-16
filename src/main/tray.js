'use strict';
// Tray icon and menu. buildTrayMenu is pure (tested); createTray wires it to Electron.

/**
 * @param {{paused: boolean, showHeading: boolean, iconsHidden: boolean, startWithWindows: boolean, batterySaver: boolean}} s
 * @param {Record<string, Function>} a actions
 */
function buildTrayMenu(s, a) {
  return [
    { label: s.paused ? 'Resume' : 'Pause', click: () => a.togglePause() },
    { label: 'Refresh items', click: () => a.refreshItems() },
    { type: 'separator' },
    { label: 'Show heading', type: 'checkbox', checked: !!s.showHeading, click: (mi) => a.setShowHeading(!!mi.checked) },
    { label: 'Hide Windows desktop icons', type: 'checkbox', checked: !!s.iconsHidden, click: (mi) => a.setIconsHidden(!!mi.checked) },
    { label: 'Start with Windows', type: 'checkbox', checked: !!s.startWithWindows, click: (mi) => a.setStartWithWindows(!!mi.checked) },
    { label: 'Battery saver (30 fps on battery)', type: 'checkbox', checked: !!s.batterySaver, click: (mi) => a.setBatterySaver(!!mi.checked) },
    { type: 'separator' },
    { label: 'Quit', click: () => a.quit() },
  ];
}

/**
 * @param {{Tray: any, Menu: any, nativeImage: any, iconPath: string, getState: () => object, actions: object}} deps
 * @returns {{refresh: () => void, destroy: () => void}}
 */
function createTray({ Tray, Menu, nativeImage, iconPath, getState, actions }) {
  const tray = new Tray(nativeImage.createFromPath(iconPath));
  tray.setToolTip('ReviseLab Desktop');
  const refresh = () => tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenu(getState(), wrap(actions, () => refresh()))));
  refresh();
  tray.on('click', () => tray.popUpContextMenu());
  return { refresh, destroy: () => tray.destroy() };
}

// Rebuild the menu after every action so labels (Pause/Resume) and checkboxes stay in sync.
function wrap(actions, after) {
  const out = {};
  for (const [k, fn] of Object.entries(actions)) {
    out[k] = async (...args) => {
      try { await fn(...args); } finally { after(); }
    };
  }
  return out;
}

module.exports = { buildTrayMenu, createTray };
