'use strict';
// Decides whether the scene runs at full speed, idles, or pauses (no frames at all),
// so it never takes GPU time from a game or a full-screen app.

const GA_ROOT = 2;
const WS_EX_TRANSPARENT = 0x20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_NOACTIVATE = 0x08000000;
const IGNORED_EX = WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE; // overlays, tool palettes

const DESKTOP_CLASSES = new Set(['Progman', 'WorkerW']);
const SHELL_CLASSES = new Set([
  'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow',
  'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland', 'Xaml_WindowedPopupClass',
]);

// SHQueryUserNotificationState
const QUNS_NOT_PRESENT = 1; // screen saver, locked, or another user's session
const QUNS_FULLSCREEN = new Set([2 /* BUSY */, 3 /* RUNNING_D3D_FULL_SCREEN */, 4 /* PRESENTATION_MODE */]);

/**
 * @param {{locked: boolean, fullscreenApp: boolean, maximisedOnPrimary: boolean, desktopCovered: boolean,
 *   foregroundIsDesktop: boolean, cursorOverDesktop: boolean}} s
 * @returns {'full'|'idle'|'paused'}
 */
function decideMode(s) {
  if (s.locked || s.fullscreenApp || s.maximisedOnPrimary || s.desktopCovered) return 'paused';
  if (s.foregroundIsDesktop || s.cursorOverDesktop) return 'full';
  return 'idle';
}

const covers = (r, area) => !!r && r.left <= area.left && r.top <= area.top && r.right >= area.right && r.bottom >= area.bottom;

/**
 * One snapshot of the window state, read through `win32`.
 * @param {object} win32
 * @param {{ownHwnds?: bigint[]}} opts
 */
function readWindowState(win32, { ownHwnds = [] } = {}) {
  const own = new Set(ownHwnds.filter(Boolean).map(BigInt));
  const primary = win32.getPrimaryMonitor();
  const quns = win32.queryUserNotificationState();

  const fg = win32.getForegroundWindow();
  const fgRoot = fg ? win32.getAncestor(fg, GA_ROOT) || fg : 0n;
  const fgClass = fgRoot ? win32.getClassName(fgRoot) : '';
  const foregroundIsDesktop = !!fgRoot && (own.has(fgRoot) || own.has(fg) || DESKTOP_CLASSES.has(fgClass));

  // pausedBy names what pauses the scene (for the log only), so a wrong pause on the laptop
  // points straight at the window class to add to the ignore lists.
  let pausedBy = null;
  let fullscreenApp = QUNS_FULLSCREEN.has(quns);
  if (fullscreenApp) pausedBy = `notification state ${quns}`;
  if (!fullscreenApp && fgRoot && !foregroundIsDesktop && !SHELL_CLASSES.has(fgClass)) {
    // Borderless full-screen games often do not change the notification state.
    fullscreenApp = win32.monitorFromWindow(fgRoot) === primary.handle && covers(win32.getWindowRect(fgRoot), primary.monitor);
    if (fullscreenApp) pausedBy = `full-screen: ${fgClass}`;
  }

  let maximisedOnPrimary = false;
  let desktopCovered = false;
  let coveredBy = null;
  for (const h of win32.enumTopLevel()) {
    if (own.has(h) || !win32.isWindowVisible(h)) continue;
    const cls = win32.getClassName(h);
    if (SHELL_CLASSES.has(cls)) continue;
    if (win32.isIconic(h) || win32.isCloaked(h)) continue;
    if (win32.getExStyle(h) & IGNORED_EX) continue;
    if (win32.monitorFromWindow(h) !== primary.handle) continue;
    if (win32.isZoomed(h)) {
      maximisedOnPrimary = true;
      if (!pausedBy) pausedBy = `maximised: ${cls}`;
      break;
    }
    if (!desktopCovered && covers(win32.getWindowRect(h), primary.work)) {
      desktopCovered = true;
      coveredBy = `covers desktop: ${cls}`;
    }
  }
  if (!pausedBy) pausedBy = coveredBy;

  return {
    locked: quns === QUNS_NOT_PRESENT, fullscreenApp, maximisedOnPrimary, desktopCovered, foregroundIsDesktop, pausedBy,
  };
}

/**
 * Polls the window state and emits the mode when it changes.
 * @param {{win32: object, powerMonitor: import('node:events').EventEmitter, onMode: (mode: string, state: object) => void,
 *   intervalMs?: number, ownHwnds?: () => bigint[], getCursorOverDesktop?: () => boolean, log?: Function}} opts
 */
function startVisibilityPoller({
  win32, powerMonitor, onMode, intervalMs = 400, ownHwnds = () => [], getCursorOverDesktop = () => false, log = () => {},
}) {
  let lockedByEvent = false;
  let suspended = false;
  let mode = null;
  let lastState = null;
  let lastError = '';

  const evaluate = () => {
    let state;
    try {
      state = readWindowState(win32, { ownHwnds: ownHwnds() });
      lastError = '';
    } catch (e) {
      if (e.message !== lastError) log(`visibility: reading window state failed: ${e.stack || e.message}`);
      lastError = e.message;
      if (!lastState) return;
      state = lastState; // keep the last good snapshot
    }
    lastState = state;
    const full = {
      ...state,
      locked: state.locked || lockedByEvent || suspended,
      cursorOverDesktop: !!getCursorOverDesktop(),
    };
    const next = decideMode(full);
    if (next !== mode) {
      mode = next;
      onMode(next, full);
    }
  };

  const listeners = {
    'lock-screen': () => { lockedByEvent = true; evaluate(); },
    'unlock-screen': () => { lockedByEvent = false; evaluate(); },
    suspend: () => { suspended = true; evaluate(); },
    resume: () => { suspended = false; evaluate(); },
  };
  for (const [ev, fn] of Object.entries(listeners)) powerMonitor.on(ev, fn);

  evaluate();
  const timer = setInterval(evaluate, intervalMs);
  return {
    refresh: evaluate,
    current: () => mode,
    stop() {
      clearInterval(timer);
      for (const [ev, fn] of Object.entries(listeners)) powerMonitor.removeListener(ev, fn);
    },
  };
}

module.exports = { decideMode, readWindowState, startVisibilityPoller, DESKTOP_CLASSES, SHELL_CLASSES };
