import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  wallpaperFramePath, shouldRefreshFrame, itemsHash, loadSettings, saveSettings, DEFAULT_SETTINGS,
  applyStartWithWindows, saveWallpaperFrame,
} from '../../src/main/startup.js';

const DAY = 24 * 60 * 60 * 1000;

describe('wallpaper frame', () => {
  it('lives at <userData>/frame.png', () => {
    expect(wallpaperFramePath('/u/data')).toBe(path.join('/u/data', 'frame.png'));
  });

  it('refreshes when never saved, after 24 h, or when the items changed', () => {
    const now = 10 * DAY;
    expect(shouldRefreshFrame({ lastSaved: 0, now })).toBe(true);
    expect(shouldRefreshFrame({ lastSaved: now - DAY + 1, now })).toBe(false);
    expect(shouldRefreshFrame({ lastSaved: now - DAY, now })).toBe(true);
    expect(shouldRefreshFrame({ lastSaved: now - 1000, now, itemsChanged: true })).toBe(true);
  });

  it('hashes items by id and label, order-independent', () => {
    const a = { id: 'aaaaaaaaaaaa', label: 'A' };
    const b = { id: 'bbbbbbbbbbbb', label: 'B' };
    expect(itemsHash([a, b])).toBe(itemsHash([b, a]));
    expect(itemsHash([a, b])).not.toBe(itemsHash([a, { ...b, label: 'C' }]));
    expect(itemsHash([])).toMatch(/^[0-9a-f]+$/);
  });

  it('captures the page, writes frame.png and sets it as the Windows wallpaper', async () => {
    const writeFile = vi.fn(async () => {});
    const image = { isEmpty: () => false, toPNG: () => Buffer.from('png') };
    const win = { webContents: { capturePage: vi.fn(async () => image) } };
    const win32 = { setWallpaper: vi.fn(() => true) };
    const r = await saveWallpaperFrame({ win, win32, userData: '/u', writeFile });
    expect(writeFile).toHaveBeenCalledWith(path.join('/u', 'frame.png'), Buffer.from('png'));
    expect(win32.setWallpaper).toHaveBeenCalledWith(path.join('/u', 'frame.png'));
    expect(r).toBe(true);
    image.isEmpty = () => true;
    expect(await saveWallpaperFrame({ win, win32, userData: '/u', writeFile })).toBe(false);
  });
});

describe('settings', () => {
  it('loads defaults when missing or corrupt, and round-trips', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-settings-'));
    const file = path.join(dir, 'settings.json');
    expect(loadSettings(file)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({ startWithWindows: true, batterySaver: true, showHeading: true });
    fs.writeFileSync(file, '{not json');
    expect(loadSettings(file)).toEqual(DEFAULT_SETTINGS);
    saveSettings(file, { ...DEFAULT_SETTINGS, showHeading: false });
    expect(loadSettings(file).showHeading).toBe(false);
    expect(loadSettings(file).batterySaver).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('start with Windows', () => {
  it('sets the login item only for the packaged app', () => {
    const app = { isPackaged: true, setLoginItemSettings: vi.fn() };
    applyStartWithWindows(app, true, 'C:\\ReviseLab\\ReviseLab Desktop.exe');
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, path: 'C:\\ReviseLab\\ReviseLab Desktop.exe', args: [] });
    const dev = { isPackaged: false, setLoginItemSettings: vi.fn() };
    applyStartWithWindows(dev, true, 'electron.exe');
    expect(dev.setLoginItemSettings).not.toHaveBeenCalled();
  });
});
