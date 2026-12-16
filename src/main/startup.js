'use strict';
// Start with Windows, the persisted tray settings, and the static wallpaper frame
// (Windows' own wallpaper is set to a still of the scene so boot looks seamless).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_SETTINGS = Object.freeze({
  startWithWindows: true,
  batterySaver: true,
  showHeading: true,
  frameSavedAt: 0,
  frameItemsHash: '',
});

const wallpaperFramePath = (userData) => path.join(userData, 'frame.png');

function shouldRefreshFrame({ lastSaved, now, itemsChanged = false }) {
  if (itemsChanged || !lastSaved) return true;
  return now - lastSaved >= DAY_MS;
}

function itemsHash(items) {
  const keys = items.map((i) => `${i.id}\u0000${i.label}`).sort();
  return crypto.createHash('sha1').update(keys.join('\n')).digest('hex').slice(0, 16);
}

function loadSettings(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...DEFAULT_SETTINGS, ...(data && typeof data === 'object' ? data : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file);
}

/** Registers (or removes) the Run entry. Skipped in development so electron.exe is never registered. */
function applyStartWithWindows(app, enabled, exePath = process.execPath) {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({ openAtLogin: !!enabled, path: exePath, args: [] });
  return true;
}

/** capturePage -> <userData>/frame.png -> SystemParametersInfoW(SPI_SETDESKWALLPAPER). */
async function saveWallpaperFrame({ win, win32, userData, writeFile = fs.promises.writeFile, log = () => {} }) {
  const image = await win.webContents.capturePage();
  if (!image || image.isEmpty()) {
    log('frame: capturePage returned an empty image');
    return false;
  }
  const file = wallpaperFramePath(userData);
  await writeFile(file, image.toPNG());
  const ok = win32 ? win32.setWallpaper(file) : false;
  log(`frame: saved ${file}, SystemParametersInfoW(SPI_SETDESKWALLPAPER) = ${ok}`);
  return ok;
}

module.exports = {
  DEFAULT_SETTINGS, wallpaperFramePath, shouldRefreshFrame, itemsHash, loadSettings, saveSettings,
  applyStartWithWindows, saveWallpaperFrame,
};
