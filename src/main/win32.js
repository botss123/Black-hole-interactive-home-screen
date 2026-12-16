'use strict';
// Win32 access through koffi (FFI). Only loaded on Windows (main.js checks process.platform).
//
// Two layers, so the wrapper can be unit-tested on Linux:
//   loadBindings()      koffi.load(...) + lib.func(prototype) for every PROTOTYPES entry (Windows only)
//   createWin32(raw)    a small JS-friendly API over those raw functions: HWNDs are signed 64-bit
//                       BigInts (0n = none), BOOLs are booleans, out-params are returned.
// Every other module receives the createWin32() object as a parameter (tests pass a fake).
//
// Notes for debugging on the laptop:
//   - x64 has one calling convention, so no __stdcall is needed.
//   - BOOL is a 4-byte int: declared as `int`, never `bool`.
//   - Set REVISELAB_TRACE_WIN32=1 to log every call with its arguments and result.
//   - Any call that throws is logged (name, args, error) and rethrown.

const PROTOTYPES = {
  'user32.dll': [
    'intptr_t FindWindowW(const char16_t *lpClassName, const char16_t *lpWindowName)',
    'intptr_t FindWindowExW(intptr_t hWndParent, intptr_t hWndChildAfter, const char16_t *lpszClass, const char16_t *lpszWindow)',
    'intptr_t SendMessageTimeoutW(intptr_t hWnd, uint32_t Msg, uintptr_t wParam, intptr_t lParam, uint32_t fuFlags, uint32_t uTimeout, _Out_ uintptr_t *lpdwResult)',
    'intptr_t SetParent(intptr_t hWndChild, intptr_t hWndNewParent)',
    'int SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)',
    'int IsWindow(intptr_t hWnd)',
    'int IsWindowVisible(intptr_t hWnd)',
    'int IsZoomed(intptr_t hWnd)',
    'int IsIconic(intptr_t hWnd)',
    'intptr_t GetForegroundWindow()',
    'int GetWindowRect(intptr_t hWnd, _Out_ RECT *lpRect)',
    'intptr_t WindowFromPoint(POINT Point)',
    'intptr_t GetAncestor(intptr_t hwnd, uint32_t gaFlags)',
    'int GetClassNameW(intptr_t hWnd, _Out_ uint16_t *lpClassName, int nMaxCount)',
    'int GetCursorPos(_Out_ POINT *lpPoint)',
    'intptr_t MonitorFromWindow(intptr_t hwnd, uint32_t dwFlags)',
    'intptr_t MonitorFromPoint(POINT pt, uint32_t dwFlags)',
    'int GetMonitorInfoW(intptr_t hMonitor, _Inout_ MONITORINFO *lpmi)',
    'int SystemParametersInfoW(uint32_t uiAction, uint32_t uiParam, const char16_t *pvParam, uint32_t fWinIni)',
    'intptr_t GetWindowLongPtrW(intptr_t hWnd, int nIndex)',
    'intptr_t GetWindow(intptr_t hWnd, uint32_t uCmd)',
  ],
  'shell32.dll': [
    'int SHQueryUserNotificationState(_Out_ int *pquns)',
  ],
  'dwmapi.dll': [
    'int DwmGetWindowAttribute(intptr_t hwnd, uint32_t dwAttribute, _Out_ int *pvAttribute, uint32_t cbAttribute)',
  ],
  'kernel32.dll': [
    'uint32_t GetFileAttributesW(const char16_t *lpFileName)',
  ],
  'advapi32.dll': [
    'int RegGetValueW(intptr_t hkey, const char16_t *lpSubKey, const char16_t *lpValue, uint32_t dwFlags, _Out_ uint32_t *pdwType, _Out_ uint32_t *pvData, _Inout_ uint32_t *pcbData)',
  ],
};

const GWL_EXSTYLE = -20;
const DWMWA_CLOAKED = 14;
const MONITOR_DEFAULTTONULL = 0;
const MONITOR_DEFAULTTOPRIMARY = 1;
const SPI_SETDESKWALLPAPER = 0x0014;
const SPIF_UPDATEINIFILE_SENDCHANGE = 0x01 | 0x02;
const QUNS_ACCEPTS_NOTIFICATIONS = 5;
const INVALID_FILE_ATTRIBUTES = 0xFFFFFFFF;
const FILE_ATTRIBUTE_HIDDEN = 0x2;
const FILE_ATTRIBUTE_SYSTEM = 0x4;
const HKEY_CURRENT_USER = -2147483647; // (HKEY)(LONG)0x80000001, sign-extended to 64 bits
const RRF_RT_REG_DWORD = 0x10;
const EXPLORER_ADVANCED = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';

let types = null;
/** Define the structs once per process (koffi type names are global). */
function defineTypes(koffi) {
  if (types) return types;
  const RECT = koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  const POINT = koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
  const MONITORINFO = koffi.struct('MONITORINFO', { cbSize: 'uint32_t', rcMonitor: 'RECT', rcWork: 'RECT', dwFlags: 'uint32_t' });
  types = { RECT, POINT, MONITORINFO };
  return types;
}

/** Windows only: load the DLLs and bind every prototype. Returns { [FunctionName]: fn }. */
function loadBindings({ log = () => {} } = {}) {
  const koffi = require('koffi');
  defineTypes(koffi);
  const raw = {};
  for (const [dll, protos] of Object.entries(PROTOTYPES)) {
    const lib = koffi.load(dll);
    for (const proto of protos) {
      const name = proto.match(/\s\*?(\w+)\(/)[1];
      try {
        raw[name] = lib.func(proto);
      } catch (e) {
        log(`win32: binding ${dll}!${name} failed: ${e.message}`);
        throw e;
      }
    }
  }
  log(`win32: bound ${Object.keys(raw).length} functions with koffi ${koffi.version || ''}`);
  return raw;
}

/** Signed 64-bit BigInt handle from a Number, BigInt, null, or getNativeWindowHandle() Buffer. */
function toHwnd(v) {
  if (v === null || v === undefined) return 0n;
  if (Buffer.isBuffer(v)) return v.length >= 8 ? v.readBigInt64LE(0) : BigInt(v.readInt32LE(0));
  return BigInt.asIntN(64, BigInt(v));
}

const fmt = (v) => (typeof v === 'bigint' ? '0x' + v.toString(16) : typeof v === 'string' ? JSON.stringify(v) : Buffer.isBuffer(v) ? '<buf>' : JSON.stringify(v));

/**
 * @param {Record<string, Function>} raw   functions from loadBindings() (or fakes)
 * @param {{log?: Function, trace?: boolean}} [opts]
 */
function createWin32(raw, { log = () => {}, trace = process.env.REVISELAB_TRACE_WIN32 === '1' } = {}) {
  const call = (name, ...args) => {
    let r;
    try {
      r = raw[name](...args);
    } catch (e) {
      log(`win32: ${name}(${args.map(fmt).join(', ')}) threw: ${e.message}`);
      throw e;
    }
    if (trace) log(`win32: ${name}(${args.map(fmt).join(', ')}) = ${fmt(r)}`);
    return r;
  };
  const h = (v) => toHwnd(v);
  const rect = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

  const api = {
    findWindow: (cls, title = null) => h(call('FindWindowW', cls, title)),
    findWindowEx: (parent, after, cls, title = null) => h(call('FindWindowExW', h(parent), h(after), cls, title)),
    sendMessageTimeout(hwnd, msg, wParam, lParam, flags, timeoutMs) {
      const out = [0];
      const ok = call('SendMessageTimeoutW', h(hwnd), msg, wParam, lParam, flags, timeoutMs, out);
      return { ok: !!ok, result: BigInt(out[0] ?? 0) };
    },
    setParent: (child, parent) => h(call('SetParent', h(child), h(parent))),
    setWindowPos: (hwnd, after, x, y, cx, cy, flags) => !!call('SetWindowPos', h(hwnd), h(after), x, y, cx, cy, flags),
    isWindow: (hwnd) => !!call('IsWindow', h(hwnd)),
    isWindowVisible: (hwnd) => !!call('IsWindowVisible', h(hwnd)),
    isZoomed: (hwnd) => !!call('IsZoomed', h(hwnd)),
    isIconic: (hwnd) => !!call('IsIconic', h(hwnd)),
    getForegroundWindow: () => h(call('GetForegroundWindow')),
    getWindowRect(hwnd) {
      const r = {};
      return call('GetWindowRect', h(hwnd), r) ? rect(r) : null;
    },
    windowFromPoint: (pt) => h(call('WindowFromPoint', { x: Math.round(pt.x), y: Math.round(pt.y) })),
    getAncestor: (hwnd, flags) => h(call('GetAncestor', h(hwnd), flags)),
    /** uCmd: 2 GW_HWNDNEXT (below), 3 GW_HWNDPREV (above). */
    getWindow: (hwnd, cmd) => h(call('GetWindow', h(hwnd), cmd)),
    getClassName(hwnd) {
      const buf = Buffer.alloc(512);
      const n = call('GetClassNameW', h(hwnd), buf, 256);
      return n > 0 ? buf.toString('utf16le', 0, n * 2) : '';
    },
    getCursorPos() {
      const p = {};
      return call('GetCursorPos', p) ? { x: p.x, y: p.y } : null;
    },
    monitorFromWindow: (hwnd) => h(call('MonitorFromWindow', h(hwnd), MONITOR_DEFAULTTONULL)),
    /** Primary monitor rectangles in physical pixels. */
    getPrimaryMonitor() {
      const handle = h(call('MonitorFromPoint', { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY));
      const zero = { left: 0, top: 0, right: 0, bottom: 0 };
      const mi = { cbSize: 40, rcMonitor: { ...zero }, rcWork: { ...zero }, dwFlags: 0 };
      if (!call('GetMonitorInfoW', handle, mi)) throw new Error('GetMonitorInfoW failed');
      return { handle, monitor: rect(mi.rcMonitor), work: rect(mi.rcWork) };
    },
    getExStyle: (hwnd) => Number(call('GetWindowLongPtrW', h(hwnd), GWL_EXSTYLE)),
    /** 1 not present (locked), 2 busy, 3 D3D full screen, 4 presentation, 5 normal, 6 quiet time, 7 app. */
    queryUserNotificationState() {
      const out = [0];
      return call('SHQueryUserNotificationState', out) === 0 ? out[0] : QUNS_ACCEPTS_NOTIFICATIONS;
    },
    isCloaked(hwnd) {
      const out = [0];
      return call('DwmGetWindowAttribute', h(hwnd), DWMWA_CLOAKED, out, 4) === 0 && out[0] !== 0;
    },
    getFileAttributes: (p) => call('GetFileAttributesW', p) >>> 0,
    isHiddenFile(p) {
      const a = api.getFileAttributes(p);
      return a !== INVALID_FILE_ATTRIBUTES && (a & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)) !== 0;
    },
    /** HKCU\...\Explorer\Advanced\HideIcons: 1, 0, or null when unset. */
    readHideIconsRegistry() {
      const type = [0];
      const data = [0];
      const size = [4];
      const err = call('RegGetValueW', HKEY_CURRENT_USER, EXPLORER_ADVANCED, 'HideIcons', RRF_RT_REG_DWORD, type, data, size);
      return err === 0 ? data[0] : null;
    },
    setWallpaper: (file) => !!call('SystemParametersInfoW', SPI_SETDESKWALLPAPER, 0, file, SPIF_UPDATEINIFILE_SENDCHANGE),
    /** Top-level windows, topmost first. */
    enumTopLevel() {
      const out = [];
      let w = 0n;
      for (let i = 0; i < 5000; i++) {
        w = api.findWindowEx(0n, w, null, null);
        if (!w) break;
        out.push(w);
      }
      return out;
    },
  };
  return api;
}

module.exports = { PROTOTYPES, defineTypes, loadBindings, createWin32, toHwnd };
