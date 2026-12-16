// A fake of the object returned by createWin32() (src/main/win32.js), backed by an
// in-memory window tree. HWNDs are bigints; 0n means "none", like the real wrapper.
import { vi } from 'vitest';

export const PRIMARY = { left: 0, top: 0, right: 2880, bottom: 1800 };
export const WORK = { left: 0, top: 0, right: 2880, bottom: 1752 };

export function createFakeWin32() {
  const wins = new Map(); // hwnd -> props
  let next = 0x100n;
  const order = []; // top-level z-order, topmost first (Progman, added first, ends up at the bottom)
  const w = {
    wins,
    add(props) {
      const hwnd = next; next += 0x10n;
      wins.set(hwnd, {
        cls: 'Window', title: '', parent: 0n, visible: true, zoomed: false, iconic: false, cloaked: false,
        exStyle: 0, rect: { left: 100, top: 100, right: 900, bottom: 700 }, monitor: 1n, ...props,
      });
      if (!wins.get(hwnd).parent) order.unshift(hwnd); // new top-level windows open on top
      return hwnd;
    },
    destroy(hwnd) {
      wins.delete(hwnd);
      const i = order.indexOf(hwnd);
      if (i >= 0) order.splice(i, 1);
      for (const [h, p] of wins) if (p.parent === hwnd) w.destroy(h);
    },
    foreground: 0n,
    cursor: { x: 0, y: 0 },
    underCursor: 0n,
    quns: 5,
    hideIconsRegistry: null,
    children(parent) { return [...wins].filter(([, p]) => p.parent === parent).map(([h]) => h); },
  };
  const match = (h, cls, title) => {
    const p = wins.get(h);
    return p && (cls == null || p.cls === cls) && (title == null || p.title === title);
  };
  Object.assign(w, {
    findWindow: vi.fn((cls, title = null) => order.find((h) => match(h, cls, title)) ?? 0n),
    findWindowEx: vi.fn((parent, after, cls, title = null) => {
      const list = parent ? w.children(parent) : order;
      const start = after ? list.indexOf(after) + 1 : 0;
      return list.slice(start).find((h) => match(h, cls, title)) ?? 0n;
    }),
    sendMessageTimeout: vi.fn(() => ({ ok: true, result: 0n })),
    setParent: vi.fn((child, parent) => {
      const p = wins.get(child);
      if (!p || (parent && !wins.has(parent))) return 0n;
      const prev = p.parent;
      if (!prev) order.splice(order.indexOf(child), 1);
      p.parent = parent;
      if (!parent) order.unshift(child);
      return prev || 0x10010n; // real SetParent returns the desktop window for top-level windows
    }),
    setWindowPos: vi.fn(() => true),
    isWindow: vi.fn((h) => wins.has(h)),
    isWindowVisible: vi.fn((h) => !!wins.get(h)?.visible),
    isZoomed: vi.fn((h) => !!wins.get(h)?.zoomed),
    isIconic: vi.fn((h) => !!wins.get(h)?.iconic),
    isCloaked: vi.fn((h) => !!wins.get(h)?.cloaked),
    getExStyle: vi.fn((h) => wins.get(h)?.exStyle ?? 0),
    getForegroundWindow: vi.fn(() => w.foreground),
    getWindowRect: vi.fn((h) => (wins.get(h) ? { ...wins.get(h).rect } : null)),
    windowFromPoint: vi.fn(() => w.underCursor),
    getCursorPos: vi.fn(() => ({ ...w.cursor })),
    getAncestor: vi.fn((h, flags) => {
      const p = wins.get(h);
      if (!p) return 0n;
      if (flags === 1) return p.parent || 0x10010n; // GA_PARENT: top-level -> desktop window
      let cur = h; // GA_ROOT / GA_ROOTOWNER
      while (wins.get(cur)?.parent) cur = wins.get(cur).parent;
      return cur;
    }),
    getWindow: vi.fn((h, cmd) => {
      const i = order.indexOf(h);
      if (i < 0) return 0n;
      if (cmd === 3) return order[i - 1] ?? 0n; // GW_HWNDPREV: the window above
      if (cmd === 2) return order[i + 1] ?? 0n; // GW_HWNDNEXT: the window below
      return 0n;
    }),
    getClassName: vi.fn((h) => (h === 0x10010n ? '#32769' : wins.get(h)?.cls ?? '')),
    getPrimaryMonitor: vi.fn(() => ({ handle: 1n, monitor: { ...PRIMARY }, work: { ...WORK } })),
    monitorFromWindow: vi.fn((h) => wins.get(h)?.monitor ?? 0n),
    queryUserNotificationState: vi.fn(() => w.quns),
    enumTopLevel: vi.fn(() => [...order]),
    readHideIconsRegistry: vi.fn(() => w.hideIconsRegistry),
    setWallpaper: vi.fn(() => true),
    getFileAttributes: vi.fn(() => 0x20),
  });
  return w;
}

/** Explorer's desktop windows. layout: '24H2' | 'classic' | 'bare' (Progman only, no WorkerW). */
export function addDesktop(w, layout) {
  const full = { left: 0, top: 0, right: 2880, bottom: 1800 };
  const progman = w.add({ cls: 'Progman', title: 'Program Manager', rect: full });
  const out = { progman };
  if (layout === 'classic') {
    // After 0x052C: a WorkerW holding the icons, then (below it) the empty WorkerW behind it.
    out.workerW = w.add({ cls: 'WorkerW', rect: full });
    out.iconsWorkerW = w.add({ cls: 'WorkerW', rect: full });
    out.defView = w.add({ cls: 'SHELLDLL_DefView', parent: out.iconsWorkerW, rect: full });
    out.listView = w.add({ cls: 'SysListView32', title: 'FolderView', parent: out.defView, rect: full });
  } else {
    out.defView = w.add({ cls: 'SHELLDLL_DefView', parent: progman, rect: full });
    out.listView = w.add({ cls: 'SysListView32', title: 'FolderView', parent: out.defView, rect: full });
    if (layout === '24H2') out.workerW = w.add({ cls: 'WorkerW', parent: progman, rect: full });
  }
  return out;
}
