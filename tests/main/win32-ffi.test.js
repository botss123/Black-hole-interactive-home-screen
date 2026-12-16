// Binds src/main/win32.js PROTOTYPES to a compiled fake library (fixtures/fake-win32.c) with the
// real koffi, then drives createWin32() through it. Skipped when no C compiler is available.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const W = require('../../src/main/win32.js');
const here = path.dirname(fileURLToPath(import.meta.url));

let so = null;
if (process.platform === 'linux') {
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-ffi-'));
    so = path.join(dir, 'libfake.so');
    execFileSync('cc', ['-shared', '-fPIC', '-o', so, path.join(here, 'fixtures', 'fake-win32.c')], { stdio: 'ignore' });
  } catch {
    so = null;
  }
}

describe.skipIf(!so)('win32 through real koffi marshalling', () => {
  it('passes and returns every argument kind correctly', () => {
    const koffi = require('koffi');
    W.defineTypes(koffi);
    const lib = koffi.load(so);
    const raw = {};
    for (const protos of Object.values(W.PROTOTYPES)) {
      for (const p of protos) raw[p.match(/\s\*?(\w+)\(/)[1]] = lib.func(p);
    }
    const w = W.createWin32(raw);
    expect(w.findWindow('Progman')).toBe(7000n);
    expect(w.findWindowEx(2n, 3n, 'WorkerW', null)).toBe(30n);
    expect(w.sendMessageTimeout(1n, 0x052C, 0xD, 1, 0, 1000)).toEqual({ ok: true, result: BigInt(1 + 0x052C + 0xD + 1 + 1000) });
    expect(w.setParent(1n, 2n)).toBe(3n);
    expect(w.setWindowPos(5n, 1n, -3, 0, 2880, 1800, 0x50)).toBe(true);
    expect(w.isWindow(0x1234n)).toBe(true);
    expect(w.isWindowVisible(1n)).toBe(true); // TRUE that is not 1
    expect(w.isIconic(-1n)).toBe(true);
    expect(w.getForegroundWindow()).toBe(-5n);
    expect(w.getWindowRect(1n)).toEqual({ left: -8, top: -8, right: 2888, bottom: 1760 });
    expect(w.windowFromPoint({ x: 3, y: 4 })).toBe(300004n); // POINT by value
    expect(w.getAncestor(10n, 2)).toBe(12n);
    expect(w.getClassName(1n)).toBe('SHELLDLL_DefView');
    expect(w.getCursorPos()).toEqual({ x: 300, y: 150 });
    expect(w.monitorFromWindow(1n)).toBe(0x6000n);
    expect(w.getPrimaryMonitor()).toEqual({
      handle: 0x6001n, monitor: { left: 0, top: 0, right: 2880, bottom: 1800 }, work: { left: 0, top: 0, right: 2880, bottom: 1752 },
    });
    expect(w.getExStyle(1n)).toBe(0x80);
    expect(w.getWindow(4n, 3)).toBe(43n);
    expect(w.queryUserNotificationState()).toBe(3);
    expect(w.isCloaked(1n)).toBe(true);
    expect(w.isHiddenFile('C:\\x')).toBe(false); // INVALID_FILE_ATTRIBUTES
    expect(w.readHideIconsRegistry()).toBe(1); // HKCU sign extension, in/out size
    expect(w.setWallpaper('C:\\frame.png')).toBe(true);
    expect(w.enumTopLevel()).toEqual([0x10n, 0x20n, 0x30n]);
  });
});
