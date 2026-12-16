import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { BRIDGE_METHODS } from '../../src/shared/contract.js';

const require = createRequire(import.meta.url);

function fakeElectron() {
  const listeners = {};
  const exposed = {};
  const ipcRenderer = {
    on: vi.fn((ch, fn) => { (listeners[ch] ||= []).push(fn); }),
    removeListener: vi.fn((ch, fn) => { listeners[ch] = (listeners[ch] || []).filter((f) => f !== fn); }),
    send: vi.fn(),
    invoke: vi.fn(async (ch, ...args) => ({ ch, args })),
  };
  return {
    electron: { ipcRenderer, contextBridge: { exposeInMainWorld: vi.fn((k, v) => { exposed[k] = v; }) } },
    exposed,
    emit: (ch, v) => (listeners[ch] || []).forEach((fn) => fn({}, v)),
  };
}

function load(file, fake) {
  const electronPath = require.resolve('electron');
  const prev = require.cache[electronPath];
  require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: fake.electron };
  const p = require.resolve(file);
  delete require.cache[p];
  try {
    require(p);
  } finally {
    if (prev) require.cache[electronPath] = prev; else delete require.cache[electronPath];
  }
}

describe('preload (window.desktop)', () => {
  let fake;
  beforeEach(() => { fake = fakeElectron(); load('../../src/main/preload.js', fake); });

  it('exposes exactly the contract methods', () => {
    expect(Object.keys(fake.exposed.desktop).sort()).toEqual([...BRIDGE_METHODS].sort());
    for (const m of BRIDGE_METHODS) expect(typeof fake.exposed.desktop[m]).toBe('function');
  });

  it('delivers events, and replays the latest state to late subscribers', async () => {
    const d = fake.exposed.desktop;
    fake.emit('desktop:items', [{ id: 'a' }]);
    fake.emit('desktop:mode', 'idle');
    const items = vi.fn();
    const mode = vi.fn();
    d.onItems(items);
    d.onMode(mode);
    await Promise.resolve();
    expect(items).toHaveBeenCalledWith([{ id: 'a' }]);
    expect(mode).toHaveBeenCalledWith('idle');
    fake.emit('desktop:mode', 'full');
    expect(mode).toHaveBeenLastCalledWith('full');

    // events (pointer, arrive, focus) are not replayed
    fake.emit('desktop:pointer', { type: 'move', x: 1, y: 2, button: 0, deltaY: 0 });
    const pointer = vi.fn();
    d.onPointer(pointer);
    await Promise.resolve();
    expect(pointer).not.toHaveBeenCalled();
    fake.emit('desktop:pointer', { type: 'down', x: 1, y: 2, button: 0, deltaY: 0 });
    expect(pointer).toHaveBeenCalledTimes(1);

    const arrive = vi.fn();
    d.onArrive(arrive);
    fake.emit('desktop:arrive');
    expect(arrive).toHaveBeenCalledTimes(1);
    const unsub = d.onIconsHidden(vi.fn());
    expect(typeof unsub).toBe('function');
  });

  it('launch invokes main, sceneReady notifies it', async () => {
    const d = fake.exposed.desktop;
    await expect(d.launch('abc')).resolves.toEqual({ ch: 'desktop:launch', args: ['abc'] });
    d.sceneReady();
    expect(fake.electron.ipcRenderer.send).toHaveBeenCalledWith('desktop:sceneReady');
  });

  it('exposes the frame cap outside window.desktop', () => {
    expect(typeof fake.exposed.desktopExtras.onFrameCap).toBe('function');
  });
});

describe('search preload (window.searchBridge)', () => {
  it('exposes items, focus, launch and close', async () => {
    const fake = fakeElectron();
    load('../../src/main/search-preload.js', fake);
    const s = fake.exposed.searchBridge;
    expect(Object.keys(s).sort()).toEqual(['close', 'focus', 'items', 'launch']);
    await expect(s.items()).resolves.toEqual({ ch: 'search:items', args: [] });
    await expect(s.launch('x')).resolves.toEqual({ ch: 'search:launch', args: ['x'] });
    s.focus('y');
    s.close();
    expect(fake.electron.ipcRenderer.send).toHaveBeenCalledWith('search:focus', 'y');
    expect(fake.electron.ipcRenderer.send).toHaveBeenCalledWith('search:close');
  });
});
