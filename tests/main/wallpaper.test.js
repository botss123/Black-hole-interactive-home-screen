import { describe, it, expect, vi } from 'vitest';
import { createFakeWin32, addDesktop, PRIMARY } from './fake-win32.js';
import { attachToDesktop, watchAttachment, sendToBottom, HWND_BOTTOM } from '../../src/main/wallpaper.js';
import { iconsHidden, setIconsHidden } from '../../src/main/desktop-icons.js';

describe('attachToDesktop', () => {
  it('uses the WorkerW inside Progman on Windows 11 24H2', () => {
    const w = createFakeWin32();
    const d = addDesktop(w, '24H2');
    const me = w.add({ cls: 'Chrome_WidgetWin_1' });
    const r = attachToDesktop(me, w);
    expect(r).toEqual({ ok: true, parent: d.workerW, layout: '24H2' });
    expect(w.sendMessageTimeout).toHaveBeenCalledWith(d.progman, 0x052C, 0xD, 0x1, 0, 1000);
    expect(w.setParent).toHaveBeenCalledWith(me, d.workerW);
    // sized to the primary monitor in physical pixels, relative to the parent
    expect(w.setWindowPos).toHaveBeenCalledWith(me, 0n, 0, 0, PRIMARY.right, PRIMARY.bottom, expect.any(Number));
  });

  it('uses the top-level WorkerW after the icons one on the classic layout', () => {
    const w = createFakeWin32();
    const d = addDesktop(w, 'classic');
    const me = w.add({ cls: 'Chrome_WidgetWin_1' });
    expect(attachToDesktop(me, w)).toEqual({ ok: true, parent: d.workerW, layout: 'classic' });
  });

  it('offsets the window when the parent starts left of the primary monitor', () => {
    const w = createFakeWin32();
    const d = addDesktop(w, '24H2');
    w.wins.get(d.workerW).rect = { left: -1920, top: 0, right: 2880, bottom: 1800 };
    const me = w.add({ cls: 'Chrome_WidgetWin_1' });
    attachToDesktop(me, w);
    expect(w.setWindowPos).toHaveBeenCalledWith(me, 0n, 1920, 0, 2880, 1800, expect.any(Number));
  });

  it('falls back to a full-screen window just above Progman when there is no WorkerW', () => {
    const w = createFakeWin32();
    addDesktop(w, 'bare');
    const me = w.add({ cls: 'Chrome_WidgetWin_1' });
    const app = w.add({ cls: 'Notepad' }); // z-order: app, me, Progman
    const r = attachToDesktop(me, w);
    expect(r).toEqual({ ok: false, parent: null, layout: 'fallback' });
    expect(w.setParent).not.toHaveBeenCalled();
    // already right above Progman: keep the z-order
    expect(w.setWindowPos).toHaveBeenLastCalledWith(me, 0n, 0, 0, 2880, 1800, 0x0004 | 0x0010 | 0x0040);
    // something slipped in between: go back under it
    const other = w.add({ cls: 'Other' });
    w.getWindow.mockImplementation((h, cmd) => (cmd === 3 ? other : 0n));
    sendToBottom(me, w);
    expect(w.setWindowPos).toHaveBeenLastCalledWith(me, other, 0, 0, 2880, 1800, 0x0010 | 0x0040);
    expect(app).toBeTruthy();
  });

  it('falls back when Progman is missing or SetParent fails', () => {
    const w = createFakeWin32();
    const me = w.add({ cls: 'Chrome_WidgetWin_1' });
    expect(attachToDesktop(me, w).layout).toBe('fallback');
    addDesktop(w, '24H2');
    w.setParent.mockReturnValueOnce(0n);
    expect(attachToDesktop(me, w).layout).toBe('fallback');
  });

  it('logs every step', () => {
    const w = createFakeWin32();
    addDesktop(w, '24H2');
    const log = vi.fn();
    attachToDesktop(w.add({}), w, { log });
    expect(log.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('sendToBottom uses HWND_BOTTOM when there is no Progman, without activating', () => {
    const w = createFakeWin32();
    sendToBottom(5n, w);
    expect(w.setWindowPos).toHaveBeenCalledWith(5n, HWND_BOTTOM, 0, 0, 2880, 1800, 0x0010 | 0x0040);
  });
});

describe('watchAttachment', () => {
  it('calls reattach once when the parent disappears (Explorer restart)', () => {
    vi.useFakeTimers();
    try {
      const w = createFakeWin32();
      const d = addDesktop(w, '24H2');
      const me = w.add({ cls: 'Chrome_WidgetWin_1' });
      attachToDesktop(me, w);
      const reattach = vi.fn(() => {
        const d2 = addDesktop(w, '24H2');
        w.setParent(me, d2.workerW);
        return { ok: true, parent: d2.workerW, layout: '24H2' };
      });
      const stop = watchAttachment(me, w, reattach, 2000);
      vi.advanceTimersByTime(4000);
      expect(reattach).not.toHaveBeenCalled();
      // Explorer dies: its windows go away, but ours is kept alive here (re-parented to the desktop)
      w.setParent(me, 0n);
      w.destroy(d.progman);
      vi.advanceTimersByTime(2000);
      expect(reattach).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(10000);
      expect(reattach).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('watchAttachment when Explorer hides our parent', () => {
  it('re-attaches once when the parent WorkerW is hidden (e.g. after a wallpaper change), not on every tick', async () => {
    vi.useFakeTimers();
    try {
      const w = createFakeWin32();
      addDesktop(w, 'classic');
      const me = w.add({ cls: 'Chrome_WidgetWin_1' });
      const first = attachToDesktop(me, w);
      expect(first.ok).toBe(true);
      const reattach = vi.fn(() => attachToDesktop(me, w));
      const stop = watchAttachment(me, w, reattach, 2000);
      await vi.advanceTimersByTimeAsync(4000);
      expect(reattach).not.toHaveBeenCalled();
      w.wins.get(first.parent).visible = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(reattach).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10000); // still hidden: no re-attach loop
      expect(reattach).toHaveBeenCalledTimes(1);
      w.wins.get(first.parent).visible = true;
      await vi.advanceTimersByTimeAsync(2000);
      w.wins.get(first.parent).visible = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(reattach).toHaveBeenCalledTimes(2);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('desktop icons', () => {
  it('reads the list view visibility on both layouts', () => {
    for (const layout of ['24H2', 'classic']) {
      const w = createFakeWin32();
      const d = addDesktop(w, layout);
      expect(iconsHidden(w)).toBe(false);
      w.wins.get(d.listView).visible = false;
      expect(iconsHidden(w)).toBe(true);
    }
  });
  it('falls back to the HideIcons registry value when the list view cannot be found', () => {
    const w = createFakeWin32();
    w.hideIconsRegistry = 1;
    expect(iconsHidden(w)).toBe(true);
    w.hideIconsRegistry = 0;
    expect(iconsHidden(w)).toBe(false);
  });
  it('toggles through the desktop view command only when the state differs', () => {
    const w = createFakeWin32();
    const d = addDesktop(w, '24H2');
    expect(setIconsHidden(w, false)).toBe(true);
    expect(w.sendMessageTimeout).not.toHaveBeenCalled();
    expect(setIconsHidden(w, true)).toBe(true);
    expect(w.sendMessageTimeout).toHaveBeenCalledWith(d.defView, 0x0111, 0x7402, 0, 0, 1000);
  });
});
