import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { PROTOTYPES, defineTypes, createWin32, toHwnd } from '../../src/main/win32.js';

const require = createRequire(import.meta.url);

describe('win32 prototypes', () => {
  it('every prototype parses with koffi (Linux build of koffi, same parser)', () => {
    const koffi = require('koffi');
    defineTypes(koffi);
    defineTypes(koffi); // idempotent
    const names = [];
    for (const [dll, protos] of Object.entries(PROTOTYPES)) {
      expect(dll).toMatch(/\.dll$/);
      for (const p of protos) {
        const t = koffi.proto(p);
        names.push(t.name);
      }
    }
    for (const n of ['FindWindowW', 'FindWindowExW', 'SendMessageTimeoutW', 'SetParent', 'SetWindowPos', 'IsWindow',
      'IsWindowVisible', 'IsZoomed', 'IsIconic', 'GetForegroundWindow', 'GetWindowRect', 'WindowFromPoint',
      'GetAncestor', 'GetClassNameW', 'GetCursorPos', 'MonitorFromWindow', 'MonitorFromPoint', 'GetMonitorInfoW',
      'SystemParametersInfoW', 'GetWindowLongPtrW', 'SHQueryUserNotificationState', 'DwmGetWindowAttribute',
      'GetFileAttributesW', 'RegGetValueW', 'GetWindow']) {
      expect(names).toContain(n);
    }
  });
  it('Win32 structs have their Windows sizes', () => {
    const koffi = require('koffi');
    const t = defineTypes(koffi);
    expect(koffi.sizeof(t.RECT)).toBe(16);
    expect(koffi.sizeof(t.POINT)).toBe(8);
    expect(koffi.sizeof(t.MONITORINFO)).toBe(40);
  });
});

function fakeRaw() {
  return {
    FindWindowW: vi.fn(() => 0x10ab),
    FindWindowExW: vi.fn(() => 0),
    SendMessageTimeoutW: vi.fn((h, m, w, l, f, t, out) => { out[0] = 7; return 1; }),
    SetParent: vi.fn(() => 0x20),
    SetWindowPos: vi.fn(() => 1),
    IsWindow: vi.fn(() => 1),
    IsWindowVisible: vi.fn(() => 0),
    IsZoomed: vi.fn(() => 1),
    IsIconic: vi.fn(() => 0),
    GetForegroundWindow: vi.fn(() => 0x30),
    GetWindowRect: vi.fn((h, out) => { Object.assign(out, { left: 1, top: 2, right: 3, bottom: 4 }); return 1; }),
    WindowFromPoint: vi.fn(() => 0x40),
    GetAncestor: vi.fn(() => 0x50),
    GetClassNameW: vi.fn((h, buf, n) => { const s = 'WorkerW'; buf.write(s, 'utf16le'); return s.length; }),
    GetCursorPos: vi.fn((out) => { Object.assign(out, { x: 300, y: 150 }); return 1; }),
    MonitorFromWindow: vi.fn(() => 0x60),
    MonitorFromPoint: vi.fn(() => 0x60),
    GetMonitorInfoW: vi.fn((h, mi) => {
      expect(mi.cbSize).toBe(40);
      Object.assign(mi, { rcMonitor: { left: 0, top: 0, right: 2880, bottom: 1800 }, rcWork: { left: 0, top: 0, right: 2880, bottom: 1752 }, dwFlags: 1 });
      return 1;
    }),
    SystemParametersInfoW: vi.fn(() => 1),
    GetWindowLongPtrW: vi.fn(() => 0x80),
    GetWindow: vi.fn(() => 0x70),
    SHQueryUserNotificationState: vi.fn((out) => { out[0] = 3; return 0; }),
    DwmGetWindowAttribute: vi.fn((h, a, out) => { out[0] = 2; return 0; }),
    GetFileAttributesW: vi.fn(() => 0x22),
    RegGetValueW: vi.fn((hkey, sub, name, flags, type, data, size) => { data[0] = 1; return 0; }),
  };
}

describe('createWin32 wrapper', () => {
  it('normalises handles to bigint and converts results', () => {
    const raw = fakeRaw();
    const w = createWin32(raw);
    expect(w.findWindow('Progman')).toBe(0x10abn);
    expect(w.findWindowEx(0n, 0n, 'WorkerW', null)).toBe(0n);
    expect(w.sendMessageTimeout(1n, 0x052C, 0xD, 1, 0, 1000)).toEqual({ ok: true, result: 7n });
    expect(w.setParent(1n, 2n)).toBe(0x20n);
    expect(w.setWindowPos(1n, 1n, 0, 0, 10, 10, 0x10)).toBe(true);
    expect(w.isWindowVisible(1n)).toBe(false);
    expect(w.isZoomed(1n)).toBe(true);
    expect(w.getForegroundWindow()).toBe(0x30n);
    expect(w.getWindowRect(1n)).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
    expect(w.windowFromPoint({ x: 3, y: 4 })).toBe(0x40n);
    expect(raw.WindowFromPoint).toHaveBeenCalledWith({ x: 3, y: 4 });
    expect(w.getClassName(1n)).toBe('WorkerW');
    expect(w.getCursorPos()).toEqual({ x: 300, y: 150 });
    expect(w.getPrimaryMonitor()).toEqual({
      handle: 0x60n, monitor: { left: 0, top: 0, right: 2880, bottom: 1800 }, work: { left: 0, top: 0, right: 2880, bottom: 1752 },
    });
    expect(w.monitorFromWindow(1n)).toBe(0x60n);
    expect(w.getExStyle(1n)).toBe(0x80);
    expect(w.getWindow(1n, 3)).toBe(0x70n);
    expect(raw.GetWindowLongPtrW).toHaveBeenCalledWith(1n, -20);
    expect(w.queryUserNotificationState()).toBe(3);
    expect(w.isCloaked(1n)).toBe(true);
    expect(raw.DwmGetWindowAttribute).toHaveBeenCalledWith(1n, 14, expect.any(Array), 4);
    expect(w.getFileAttributes('C:\\x')).toBe(0x22);
    expect(w.isHiddenFile('C:\\x')).toBe(true);
    expect(w.readHideIconsRegistry()).toBe(1);
    expect(raw.RegGetValueW.mock.calls[0][0]).toBe(-2147483647); // HKEY_CURRENT_USER, sign-extended
    expect(w.setWallpaper('C:\\frame.png')).toBe(true);
    expect(raw.SystemParametersInfoW).toHaveBeenCalledWith(0x14, 0, 'C:\\frame.png', 3);
  });

  it('handles failures: zero results, bad HRESULTs, invalid attributes', () => {
    const raw = fakeRaw();
    raw.GetWindowRect.mockReturnValue(0);
    raw.GetCursorPos.mockReturnValue(0);
    raw.SendMessageTimeoutW.mockReturnValue(0);
    raw.SHQueryUserNotificationState.mockReturnValue(-2147467259);
    raw.DwmGetWindowAttribute.mockReturnValue(-2147024809);
    raw.GetFileAttributesW.mockReturnValue(0xFFFFFFFF);
    raw.RegGetValueW.mockReturnValue(2);
    const w = createWin32(raw);
    expect(w.getWindowRect(1n)).toBeNull();
    expect(w.getCursorPos()).toBeNull();
    expect(w.sendMessageTimeout(1n, 1, 0, 0, 0, 10).ok).toBe(false);
    expect(w.queryUserNotificationState()).toBe(5);
    expect(w.isCloaked(1n)).toBe(false);
    expect(w.isHiddenFile('C:\\x')).toBe(false);
    expect(w.readHideIconsRegistry()).toBeNull();
  });

  it('enumerates top-level windows with FindWindowExW until 0', () => {
    const raw = fakeRaw();
    const seq = [0x10, 0x20, 0x30, 0];
    raw.FindWindowExW.mockImplementation((parent, after) => seq[seq.indexOf(Number(after)) + 1] ?? seq[0]);
    const w = createWin32(raw);
    expect(w.enumTopLevel()).toEqual([0x10n, 0x20n, 0x30n]);
  });

  it('logs and rethrows when a native call throws', () => {
    const raw = fakeRaw();
    raw.IsWindow.mockImplementation(() => { throw new Error('access violation'); });
    const log = vi.fn();
    const w = createWin32(raw, { log });
    expect(() => w.isWindow(1n)).toThrow('access violation');
    expect(log.mock.calls[0][0]).toMatch(/IsWindow.*access violation/);
  });

  it('toHwnd makes signed 64-bit bigints from numbers, bigints and native handle buffers', () => {
    expect(toHwnd(0)).toBe(0n);
    expect(toHwnd(null)).toBe(0n);
    expect(toHwnd(0x1234)).toBe(0x1234n);
    const buf = Buffer.alloc(8);
    buf.writeBigInt64LE(0x5678n);
    expect(toHwnd(buf)).toBe(0x5678n);
  });
});
