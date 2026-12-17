'use strict';
// Puts our window into the desktop's wallpaper layer (behind the icons), the way Lively
// Wallpaper does, with a bottom-most fallback. All Win32 access goes through `win32`
// (see win32.js), so tests pass a fake.

const SPAWN_WORKERW = 0x052C;
const SMTO_NORMAL = 0x0;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const HWND_BOTTOM = 1n;
const GA_PARENT = 1;
const GW_HWNDPREV = 3;

/** Find the window to parent into. Returns {parent, layout} or null. */
function findWallpaperParent(win32, log) {
  const progman = win32.findWindow('Progman', null);
  log(`wallpaper: Progman = ${hex(progman)}`);
  if (!progman) return null;

  // Ask Explorer to create the WorkerW behind the icons (undocumented, used by every wallpaper engine).
  const sent = win32.sendMessageTimeout(progman, SPAWN_WORKERW, 0xD, 0x1, SMTO_NORMAL, 1000);
  log(`wallpaper: SendMessageTimeout(Progman, 0x052C, 0xD, 0x1) = ${JSON.stringify(sent, big)}`);

  // Windows 11 24H2+: the WorkerW is a child of Progman, below SHELLDLL_DefView.
  const inner = win32.findWindowEx(progman, 0n, 'WorkerW', null);
  log(`wallpaper: WorkerW child of Progman = ${hex(inner)}`);
  if (inner) {
    if (process.env.REVISELAB_24H2_PARENT === 'progman') {
      log('wallpaper: REVISELAB_24H2_PARENT=progman, parenting into Progman instead');
      return { parent: progman, layout: '24H2' };
    }
    return { parent: inner, layout: '24H2' };
  }

  // Classic: the top-level WorkerW that holds SHELLDLL_DefView, then the WorkerW right after it.
  let w = 0n;
  for (let guard = 0; guard < 500; guard++) {
    w = win32.findWindowEx(0n, w, 'WorkerW', null);
    if (!w) break;
    const defView = win32.findWindowEx(w, 0n, 'SHELLDLL_DefView', null);
    if (defView) {
      const behind = win32.findWindowEx(0n, w, 'WorkerW', null);
      log(`wallpaper: classic: icons WorkerW = ${hex(w)}, DefView = ${hex(defView)}, WorkerW behind = ${hex(behind)}`);
      return behind ? { parent: behind, layout: 'classic' } : null;
    }
  }
  log('wallpaper: no WorkerW found');
  return null;
}

/**
 * @param {bigint} hwnd our window
 * @param {object} win32
 * @returns {{ok: boolean, parent: bigint|null, layout: '24H2'|'classic'|'fallback'}}
 */
function attachToDesktop(hwnd, win32, { log = () => {} } = {}) {
  let found = null;
  try {
    found = findWallpaperParent(win32, log);
  } catch (e) {
    log(`wallpaper: finding the WorkerW threw: ${e.stack || e.message}`);
  }
  if (found) {
    try {
      const prev = win32.setParent(hwnd, found.parent);
      log(`wallpaper: SetParent(${hex(hwnd)}, ${hex(found.parent)}) = ${hex(prev)}`);
      if (prev) {
        const { monitor } = win32.getPrimaryMonitor();
        const pr = win32.getWindowRect(found.parent) || { left: 0, top: 0 };
        const x = monitor.left - pr.left;
        const y = monitor.top - pr.top;
        const ok = win32.setWindowPos(hwnd, 0n, x, y, monitor.right - monitor.left, monitor.bottom - monitor.top,
          SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        log(`wallpaper: SetWindowPos(${x}, ${y}, ${monitor.right - monitor.left}x${monitor.bottom - monitor.top}) = ${ok}; parent rect ${JSON.stringify(pr)}`);
        log(`wallpaper: attached, layout ${found.layout}`);
        return { ok: true, parent: found.parent, layout: found.layout };
      }
    } catch (e) {
      log(`wallpaper: SetParent/SetWindowPos threw: ${e.stack || e.message}`);
    }
  }
  sendToBottom(hwnd, win32, { log });
  log('wallpaper: using fallback (bottom-most full-screen window)');
  return { ok: false, parent: null, layout: 'fallback' };
}

/**
 * Fallback placement: full primary monitor, never activated, directly above Progman in the
 * z-order (below every other window). HWND_BOTTOM would put it under Progman, which paints
 * the whole screen, so it is only used when Progman cannot be found.
 */
function sendToBottom(hwnd, win32, { log = () => {} } = {}) {
  try {
    const { monitor } = win32.getPrimaryMonitor();
    const progman = win32.findWindow('Progman', null);
    const above = progman ? win32.getWindow(progman, GW_HWNDPREV) : 0n;
    let after = HWND_BOTTOM;
    let flags = SWP_NOACTIVATE | SWP_SHOWWINDOW;
    if (above && above === hwnd) flags |= SWP_NOZORDER; // already in place
    else if (above) after = above;
    const ok = win32.setWindowPos(hwnd, flags & SWP_NOZORDER ? 0n : after, monitor.left, monitor.top,
      monitor.right - monitor.left, monitor.bottom - monitor.top, flags);
    log(`wallpaper: fallback SetWindowPos(after ${flags & SWP_NOZORDER ? 'no change' : hex(after)}) = ${ok}`);
    return ok;
  } catch (e) {
    log(`wallpaper: sendToBottom threw: ${e.message}`);
    return false;
  }
}

/**
 * Re-attach when our parent is gone (Explorer restarted) or we were re-parented.
 * @param {() => ({parent: bigint|null}|Promise<{parent: bigint|null}>)} reattach
 * @returns {() => void} stop
 */
function watchAttachment(hwnd, win32, reattach, intervalMs = 2000, { log = () => {} } = {}) {
  let parent = win32.getAncestor(hwnd, GA_PARENT);
  let busy = false;
  let hiddenHandled = false; // re-attach once per hide, never in a loop
  const timer = setInterval(async () => {
    if (busy) return;
    try {
      if (!win32.isWindow(hwnd)) return; // our window itself is gone: main recreates it
      const current = win32.getAncestor(hwnd, GA_PARENT);
      if (win32.isWindow(parent) && current === parent) {
        // Explorer can hide the wallpaper WorkerW (e.g. after the wallpaper changes), which
        // hides us with it. Asking for the WorkerW again (0x052C) makes Explorer show it.
        if (win32.isWindowVisible(parent)) { hiddenHandled = false; return; }
        if (hiddenHandled) return;
        hiddenHandled = true;
        log(`wallpaper: parent ${hex(parent)} is hidden, re-attaching`);
      } else {
        log(`wallpaper: parent ${hex(parent)} gone or changed (now ${hex(current)}), re-attaching`);
      }
      busy = true;
      const r = await reattach();
      parent = (r && r.parent) || win32.getAncestor(hwnd, GA_PARENT);
    } catch (e) {
      log(`wallpaper: re-attach failed: ${e.message}`);
    } finally {
      busy = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}

function hex(v) {
  if (v === null || v === undefined) return String(v);
  return '0x' + BigInt(v).toString(16);
}
function big(k, v) { return typeof v === 'bigint' ? hex(v) : v; }

module.exports = { attachToDesktop, watchAttachment, sendToBottom, findWallpaperParent, HWND_BOTTOM, hex };
