'use strict';
// Whether Windows' own desktop icons are showing, and toggling them.

const WM_COMMAND = 0x0111;
const TOGGLE_DESKTOP_ICONS = 0x7402; // the desktop menu's View > Show desktop icons command

/** SHELLDLL_DefView lives in Progman (24H2, or before 0x052C) or in a top-level WorkerW (classic). */
function findDefView(win32) {
  const progman = win32.findWindow('Progman', null);
  if (progman) {
    const dv = win32.findWindowEx(progman, 0n, 'SHELLDLL_DefView', null);
    if (dv) return dv;
  }
  let w = 0n;
  for (let guard = 0; guard < 500; guard++) {
    w = win32.findWindowEx(0n, w, 'WorkerW', null);
    if (!w) break;
    const dv = win32.findWindowEx(w, 0n, 'SHELLDLL_DefView', null);
    if (dv) return dv;
  }
  return 0n;
}

/** @returns {boolean} true when the desktop icons are hidden. */
function iconsHidden(win32) {
  const defView = findDefView(win32);
  const listView = defView ? win32.findWindowEx(defView, 0n, 'SysListView32', null) : 0n;
  if (listView) return !win32.isWindowVisible(listView);
  return win32.readHideIconsRegistry() === 1;
}

/** Make the icons hidden or shown. Explorer persists the HideIcons setting itself. */
function setIconsHidden(win32, hidden, { log = () => {} } = {}) {
  if (iconsHidden(win32) === hidden) return true;
  const defView = findDefView(win32);
  if (!defView) {
    log('icons: SHELLDLL_DefView not found, cannot toggle desktop icons');
    return false;
  }
  const r = win32.sendMessageTimeout(defView, WM_COMMAND, TOGGLE_DESKTOP_ICONS, 0, 0, 1000);
  log(`icons: toggle desktop icons -> hidden=${hidden}: ${JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v))}`);
  return !!(r && r.ok);
}

module.exports = { iconsHidden, setIconsHidden, findDefView };
