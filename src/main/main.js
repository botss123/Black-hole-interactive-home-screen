'use strict';
// Electron main process: wires items, icons, launching, the wallpaper layer, mouse
// forwarding, full/idle/paused modes, tray, search window and start-up together.
// Log: %APPDATA%\ReviseLab Desktop\logs\main.log (every Win32 step is logged there).

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, protocol, ipcMain, powerMonitor, screen, shell, globalShortcut, Tray, Menu, nativeImage,
} = require('electron');

const log = require('./log');
const { APP_SCHEME, APP_ORIGIN, createAppProtocolHandler, iconUrlFor } = require('./protocol');
const { discover, watchItems } = require('./items/discover');
const { getIcons } = require('./items/icons');
const { runPowerShell } = require('./powershell');
const { launchItem } = require('./launch');
const { attachToDesktop, watchAttachment, sendToBottom, hex } = require('./wallpaper');
const { startVisibilityPoller } = require('./visibility');
const { createPointerForwarder, coalesceMoves } = require('./pointer');
const { iconsHidden, setIconsHidden } = require('./desktop-icons');
const { createTray } = require('./tray');
const startup = require('./startup');

const IS_WIN = process.platform === 'win32';
const ROOT = path.resolve(__dirname, '..', '..'); // repo root, or resources/app.asar when packaged
const SCENE_URL = `${APP_ORIGIN}/src/scene/index.html`;
const SEARCH_URL = `${APP_ORIGIN}/src/search/search.html`;
const SEARCH_HOTKEY = 'Control+Alt+Space';
// PowerShell cannot read inside app.asar: electron-builder unpacks the helper (see asarUnpack).
const ICON_SCRIPT = path.join(__dirname, 'items', 'icon-helper.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

// Chromium on Windows stops painting windows it thinks are covered; our window is always
// "covered" by the desktop icons, so turn that off. Never throttle the hidden renderer either.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
if (IS_WIN) app.setAppUserModelId('app.reviselab.desktop');

protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
}]);

const S = {
  win32: null,
  validateItem: () => ({ ok: true }),
  settings: { ...startup.DEFAULT_SETTINGS },
  settingsFile: '',
  userData: '',
  iconDir: '',
  win: null,
  hwnd: 0n,
  attach: null,
  stopWatch: null,
  retryTimer: null,
  searchWin: null,
  items: [],
  itemsJson: '',
  itemsById: new Map(),
  iconsById: new Map(),
  pollerMode: 'full',
  userPaused: false,
  sent: {},
  iconsHidden: !IS_WIN, // off Windows there are no desktop icons to collide with
  onBattery: false,
  bounds: { x: 0, y: 0 },
  scale: 1,
  poller: null,
  pointer: null,
  tray: null,
  quitting: false,
};

// ---------------------------------------------------------------------------- helpers

function sendToScene(channel, value) {
  const wc = S.win && !S.win.isDestroyed() ? S.win.webContents : null;
  if (wc && !wc.isDestroyed()) wc.send(channel, value);
}

/** Send state channels only when they change (the preload replays the latest to late subscribers). */
function sendState(channel, value) {
  if (S.sent[channel] === value) return;
  S.sent[channel] = value;
  sendToScene(channel, value);
}

function resendState() {
  const sent = S.sent;
  S.sent = {};
  for (const [ch, v] of Object.entries(sent)) sendState(ch, v);
  if (S.items.length) sendToScene('desktop:items', S.items);
}

function saveSettings() {
  try {
    startup.saveSettings(S.settingsFile, S.settings);
  } catch (e) {
    log('settings: save failed', e);
  }
}

function pushMode() {
  const mode = S.userPaused ? 'paused' : S.pollerMode;
  if (S.sent['desktop:mode'] !== mode) log(`mode: ${mode}${S.userPaused ? ' (paused from tray)' : ''}`);
  sendState('desktop:mode', mode);
  if (S.attach && S.attach.layout === 'fallback' && mode !== 'paused') sendToBottom(S.hwnd, S.win32);
}

function pushFrameCap() {
  sendState('desktop:frameCap', S.settings.batterySaver && S.onBattery ? 30 : 0);
}

function refreshDisplayCache() {
  try {
    if (S.win32) {
      const { monitor } = S.win32.getPrimaryMonitor();
      S.bounds = { x: monitor.left, y: monitor.top };
    }
    S.scale = screen.getPrimaryDisplay().scaleFactor || 1;
    log(`display: primary origin ${JSON.stringify(S.bounds)} scale ${S.scale}`);
  } catch (e) {
    log('display: refresh failed', e);
  }
}

const withTimeout = (p, ms, what) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms)),
]);

async function loadContract() {
  const file = path.join(ROOT, 'src', 'shared', 'contract.js');
  try {
    return await import(pathToFileURL(file).href);
  } catch (e) {
    log('contract: import() failed, trying require()', e);
    return require(file); // Node 24 in Electron 45 can require() a synchronous ES module
  }
}

// ---------------------------------------------------------------------------- win32

function initWin32() {
  if (!IS_WIN) return null;
  try {
    const { loadBindings, createWin32 } = require('./win32');
    const w = createWin32(loadBindings({ log }), { log });
    selfTest(w);
    return w;
  } catch (e) {
    log('win32: unavailable, running without the wallpaper layer and mouse forwarding', e);
    return null;
  }
}

/** One line per Win32 piece at start-up, so the log shows what works on this machine. */
function selfTest(w) {
  const step = (name, fn) => {
    try {
      log(`selftest: ${name} = ${log.format([fn()])}`);
    } catch (e) {
      log(`selftest: ${name} threw ${e.message}`);
    }
  };
  step('Progman', () => w.findWindow('Progman', null));
  step('primary monitor', () => w.getPrimaryMonitor());
  step('notification state', () => w.queryUserNotificationState());
  step('cursor', () => w.getCursorPos());
  step('foreground class', () => w.getClassName(w.getForegroundWindow()));
  step('top-level windows', () => w.enumTopLevel().length);
  step('HideIcons registry', () => w.readHideIconsRegistry());
  step('icons hidden', () => iconsHidden(w));
}

// ---------------------------------------------------------------------------- scene window

function createSceneWindow() {
  const b = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    show: false,
    frame: false,
    backgroundColor: '#0b0e0c',
    skipTaskbar: true,
    focusable: !IS_WIN, // never takes focus from the desktop on Windows
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    hasShadow: false,
    title: 'ReviseLab Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  S.win = win;

  win.webContents.on('did-finish-load', () => { log('scene: loaded'); resendState(); });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => log(`scene: failed to load ${url}: ${code} ${desc}`));
  win.webContents.on('render-process-gone', (_e, d) => {
    log(`scene: renderer gone (${d.reason}), reloading`);
    setTimeout(() => { if (!win.isDestroyed()) win.reload(); }, 1000);
  });
  win.webContents.on('console-message', (e, level, message, line, source) => {
    const lvl = e && e.level !== undefined ? e.level : level;
    const msg = e && e.message !== undefined ? e.message : message;
    if (lvl === 'warning' || lvl === 'error' || lvl >= 2) {
      log(`scene console ${lvl}: ${msg} (${(e && e.sourceId) || source}:${(e && e.lineNumber) || line})`);
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(APP_ORIGIN)) e.preventDefault(); });

  win.once('ready-to-show', () => {
    if (S.win32) {
      win.showInactive();
      attachScene();
    } else {
      win.show();
    }
  });
  win.on('closed', () => {
    if (S.win === win) { S.win = null; S.hwnd = 0n; }
    if (S.stopWatch) { S.stopWatch(); S.stopWatch = null; }
    if (!S.quitting) {
      log('scene: window closed unexpectedly (Explorer restart?), recreating');
      setTimeout(createSceneWindow, 1000);
    }
  });
  win.loadURL(SCENE_URL);
}

function attachScene() {
  const { toHwnd } = require('./win32');
  S.hwnd = toHwnd(S.win.getNativeWindowHandle());
  log(`attach: our hwnd ${hex(S.hwnd)}`);
  const attach = () => {
    S.attach = attachToDesktop(S.hwnd, S.win32, { log });
    refreshDisplayCache();
    return S.attach;
  };
  attach();
  restartAttachWatch(attach);

  // Explorer may not be ready yet right after login: keep trying for a minute.
  clearInterval(S.retryTimer);
  if (S.attach.layout === 'fallback') {
    let tries = 0;
    S.retryTimer = setInterval(() => {
      if (!S.win || ++tries > 30) { clearInterval(S.retryTimer); return; }
      if (attach().ok) {
        clearInterval(S.retryTimer);
        restartAttachWatch(attach);
      }
    }, 2000);
  }
}

function restartAttachWatch(attach) {
  if (S.stopWatch) S.stopWatch();
  S.stopWatch = watchAttachment(S.hwnd, S.win32, attach, 2000, { log });
}

// ---------------------------------------------------------------------------- items

let refreshing = null;
let refreshAgain = false;

function refreshItems(reason) {
  if (refreshing) {
    refreshAgain = true;
    return refreshing;
  }
  refreshing = (async () => {
    do {
      refreshAgain = false;
      try {
        await doRefresh(reason);
      } catch (e) {
        log(`items: refresh (${reason}) failed`, e);
      }
    } while (refreshAgain);
  })().finally(() => { refreshing = null; });
  return refreshing;
}

function desktopPaths() {
  return {
    desktop: app.getPath('desktop'), // the real Desktop known folder (OneDrive-aware)
    publicDesktop: IS_WIN ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop') : null,
  };
}

async function doRefresh(reason) {
  const t0 = Date.now();
  const raw = await discover({
    readdir: (p) => fs.promises.readdir(p),
    stat: (p) => fs.promises.stat(p),
    runPowerShell: IS_WIN ? (script) => runPowerShell(script, { timeoutMs: 60000 }) : async () => '',
    paths: desktopPaths(),
    isHidden: S.win32 ? (p) => S.win32.isHiddenFile(p) : undefined,
    log,
  });
  const items = raw.filter((i) => {
    const v = S.validateItem(i);
    if (!v.ok) log(`items: dropping invalid item ${JSON.stringify(i)}: ${v.error}`);
    return v.ok;
  });
  const withIcons = () => items.map((i) => ({ ...i, iconUrl: S.iconsById.get(i.id) || null }));
  publishItems(withIcons()); // stars first, icons follow
  if (IS_WIN) {
    S.iconsById = await getIcons(items, {
      cacheDir: S.iconDir, runPowerShell, scriptPath: ICON_SCRIPT, toUrl: iconUrlFor, log,
    });
    publishItems(withIcons());
  }
  const main = items.filter((i) => i.priority === 'main').length;
  log(`items: ${reason}: ${main} main + ${items.length - main} outer, ${S.iconsById.size} icons, ${Date.now() - t0} ms`);
}

function publishItems(items) {
  const json = JSON.stringify(items);
  if (json === S.itemsJson) return;
  S.itemsJson = json;
  S.items = items;
  S.itemsById = new Map(items.map((i) => [i.id, i]));
  sendToScene('desktop:items', items);
}

function launchById(id, from) {
  const item = S.itemsById.get(String(id));
  log(`launch: ${from} asked for ${id} (${item ? item.label : 'unknown'})`);
  return launchItem(item, {
    shell,
    spawn: childProcess.spawn,
    exists: (p) => fs.promises.access(p).then(() => true, () => false),
    log,
  });
}

// ---------------------------------------------------------------------------- wallpaper frame

async function maybeSaveFrame() {
  if (!S.win32 || !S.win) return;
  const hash = startup.itemsHash(S.items);
  const due = startup.shouldRefreshFrame({
    lastSaved: S.settings.frameSavedAt, now: Date.now(), itemsChanged: hash !== S.settings.frameItemsHash,
  });
  if (!due) return;
  try {
    const ok = await withTimeout(
      startup.saveWallpaperFrame({ win: S.win, win32: S.win32, userData: S.userData, log }), 10000, 'capturePage',
    );
    if (ok) {
      S.settings.frameSavedAt = Date.now();
      S.settings.frameItemsHash = hash;
      saveSettings();
    }
  } catch (e) {
    log('frame: saving the wallpaper frame failed', e);
  }
}

// ---------------------------------------------------------------------------- search window

function closeSearch() {
  if (S.searchWin && !S.searchWin.isDestroyed()) S.searchWin.destroy();
  S.searchWin = null;
}

function toggleSearch() {
  if (S.searchWin && !S.searchWin.isDestroyed()) {
    closeSearch();
    return;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const width = 640;
  const height = 440;
  const win = new BrowserWindow({
    x: Math.round(wa.x + (wa.width - width) / 2), y: Math.round(wa.y + wa.height * 0.16), width, height,
    show: false, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false,
    skipTaskbar: true, alwaysOnTop: true, minimizable: false, maximizable: false, fullscreenable: false,
    title: 'Jump to anything',
    webPreferences: {
      preload: path.join(__dirname, 'search-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  S.searchWin = win;
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  win.on('blur', () => { if (S.searchWin === win) closeSearch(); });
  win.on('closed', () => { if (S.searchWin === win) S.searchWin = null; });
  win.webContents.on('did-fail-load', (_e, code, desc) => log(`search: failed to load: ${code} ${desc}`));
  win.loadURL(SEARCH_URL);
}

// ---------------------------------------------------------------------------- IPC

function setupIpc() {
  const fromScene = (e) => S.win && !S.win.isDestroyed() && e.sender === S.win.webContents;
  const fromSearch = (e) => S.searchWin && !S.searchWin.isDestroyed() && e.sender === S.searchWin.webContents;

  ipcMain.handle('desktop:launch', async (e, id) => {
    if (!fromScene(e)) return { ok: false, error: 'not allowed' };
    if (!S.iconsHidden) return { ok: false, error: 'icons-showing' }; // never open two things with one click
    return launchById(id, 'scene');
  });
  ipcMain.on('desktop:sceneReady', (e) => {
    if (!fromScene(e)) return;
    log('scene: ready');
    setTimeout(maybeSaveFrame, 500);
  });
  ipcMain.handle('search:items', (e) => (fromSearch(e) ? S.items : []));
  ipcMain.on('search:focus', (e, id) => { if (fromSearch(e)) sendToScene('desktop:focusItem', String(id)); });
  ipcMain.handle('search:launch', async (e, id) => {
    if (!fromSearch(e)) return { ok: false, error: 'not allowed' };
    closeSearch();
    sendToScene('desktop:focusItem', String(id));
    return launchById(id, 'search');
  });
  ipcMain.on('search:close', (e) => { if (fromSearch(e)) closeSearch(); });
}

// ---------------------------------------------------------------------------- tray

function setupTray() {
  S.tray = createTray({
    Tray, Menu, nativeImage,
    iconPath: path.join(__dirname, 'assets', 'tray.png'),
    getState: () => ({
      paused: S.userPaused,
      showHeading: S.settings.showHeading,
      iconsHidden: S.iconsHidden,
      startWithWindows: S.settings.startWithWindows,
      batterySaver: S.settings.batterySaver,
    }),
    actions: {
      togglePause: () => { S.userPaused = !S.userPaused; pushMode(); },
      refreshItems: () => refreshItems('tray'),
      setShowHeading: (v) => { S.settings.showHeading = v; saveSettings(); sendState('desktop:heading', v); },
      setIconsHidden: (v) => {
        if (!S.win32) return;
        setIconsHidden(S.win32, v, { log });
        setTimeout(pollIconsHidden, 300);
      },
      setStartWithWindows: (v) => { S.settings.startWithWindows = v; saveSettings(); startup.applyStartWithWindows(app, v); },
      setBatterySaver: (v) => { S.settings.batterySaver = v; saveSettings(); pushFrameCap(); },
      quit: () => { S.quitting = true; app.quit(); },
    },
  });
}

function pollIconsHidden() {
  if (!S.win32) return;
  try {
    const hidden = iconsHidden(S.win32);
    if (hidden !== S.iconsHidden) {
      S.iconsHidden = hidden;
      log(`icons: Windows desktop icons ${hidden ? 'hidden' : 'showing'}`);
      if (S.tray) S.tray.refresh();
    }
    sendState('desktop:iconsHidden', hidden);
  } catch (e) {
    log('icons: check failed', e);
  }
}

// ---------------------------------------------------------------------------- start

async function start() {
  S.userData = app.getPath('userData');
  log.init(path.join(S.userData, 'logs'));
  log(`start: ReviseLab Desktop ${app.getVersion()}, Electron ${process.versions.electron}, Node ${process.versions.node}, `
    + `${process.platform} ${process.arch}, packaged ${app.isPackaged}, root ${ROOT}`);
  process.on('uncaughtException', (e) => log('uncaughtException', e));
  process.on('unhandledRejection', (e) => log('unhandledRejection', e));

  try {
    S.validateItem = (await loadContract()).validateItem;
  } catch (e) {
    log('contract: could not load src/shared/contract.js, items are not validated', e);
  }

  S.settingsFile = path.join(S.userData, 'settings.json');
  S.settings = startup.loadSettings(S.settingsFile);
  S.iconDir = path.join(S.userData, 'icons');
  log(`settings: ${JSON.stringify(S.settings)}`);

  // electron-builder always drops node_modules/*/examples from the asar, so the packaged app
  // ships three's examples/jsm as an extra resource (see package.json build.extraResources).
  const aliases = app.isPackaged
    ? [{ prefix: '/node_modules/three/examples/', dir: path.join(process.resourcesPath, 'three', 'examples') }]
    : [];
  protocol.handle(APP_SCHEME, createAppProtocolHandler({ root: ROOT, iconDir: S.iconDir, aliases, log }));

  S.win32 = initWin32();
  refreshDisplayCache();
  setupIpc();
  createSceneWindow();

  // Initial state for the scene (the preload replays these when it subscribes).
  sendState('desktop:heading', S.settings.showHeading);
  S.onBattery = typeof powerMonitor.isOnBatteryPower === 'function' ? powerMonitor.isOnBatteryPower() : !!powerMonitor.onBatteryPower;
  pushFrameCap();
  sendState('desktop:iconsHidden', S.iconsHidden);
  pollIconsHidden();
  setInterval(pollIconsHidden, 2000);

  if (S.win32) {
    S.poller = startVisibilityPoller({
      win32: S.win32,
      powerMonitor,
      intervalMs: 400,
      ownHwnds: () => [S.hwnd, S.searchWin && !S.searchWin.isDestroyed() ? require('./win32').toHwnd(S.searchWin.getNativeWindowHandle()) : 0n],
      getCursorOverDesktop: () => !!(S.pointer && S.pointer.isOverDesktop()),
      onMode: (mode, state) => {
        log(`visibility: ${mode} ${JSON.stringify(state)}`);
        S.pollerMode = mode;
        pushMode();
      },
      log,
    });
    try {
      const { uIOhook } = require('uiohook-napi');
      S.pointer = createPointerForwarder({
        uiohook: uIOhook,
        win32: S.win32,
        getBounds: () => S.bounds,
        scaleFactor: () => S.scale,
        send: coalesceMoves((e) => sendToScene('desktop:pointer', e), 8),
        ownHwnd: () => S.hwnd,
        onOverDesktopChange: () => S.poller && S.poller.refresh(),
        log,
      });
      S.pointer.start();
    } catch (e) {
      log('pointer: uiohook-napi unavailable, stars cannot be clicked', e);
    }
  } else {
    pushMode();
  }

  // Unlock and wake: the poller has already sent the new mode (it listens first).
  const arrive = (why) => { log(`arrive: ${why}`); sendToScene('desktop:arrive'); };
  powerMonitor.on('unlock-screen', () => arrive('unlock'));
  powerMonitor.on('resume', () => setTimeout(() => arrive('resume'), 500));
  powerMonitor.on('on-battery', () => { S.onBattery = true; pushFrameCap(); });
  powerMonitor.on('on-ac', () => { S.onBattery = false; pushFrameCap(); });

  let displayTimer = null;
  const onDisplay = (what) => {
    clearTimeout(displayTimer);
    displayTimer = setTimeout(() => {
      log(`display: ${what}`);
      if (S.win && S.win32 && S.hwnd) {
        S.attach = attachToDesktop(S.hwnd, S.win32, { log });
      } else if (S.win && !S.win32) {
        S.win.setBounds(screen.getPrimaryDisplay().bounds);
      }
      refreshDisplayCache();
    }, 500);
  };
  screen.on('display-metrics-changed', () => onDisplay('metrics changed'));
  screen.on('display-added', () => onDisplay('added'));
  screen.on('display-removed', () => onDisplay('removed'));

  if (S.settings.startWithWindows) startup.applyStartWithWindows(app, true);
  setupTray();

  const registered = globalShortcut.register(SEARCH_HOTKEY, toggleSearch);
  log(`search: hotkey ${SEARCH_HOTKEY} ${registered ? 'registered' : 'NOT registered (taken by another app)'}`);

  await refreshItems('start');
  watchItems(() => refreshItems('watch'), { paths: desktopPaths(), log });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => toggleSearch());
  app.on('window-all-closed', () => { /* stay alive in the tray; the scene window is recreated */ });
  app.on('before-quit', () => {
    S.quitting = true;
    try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
    try { if (S.pointer) S.pointer.stop(); } catch { /* ignore */ }
    try { if (S.poller) S.poller.stop(); } catch { /* ignore */ }
    log('quit');
  });
  app.whenReady().then(start).catch((e) => log('start failed', e));
}
