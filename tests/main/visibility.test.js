import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { decideMode, readWindowState, startVisibilityPoller } from '../../src/main/visibility.js';
import { createFakeWin32, addDesktop } from './fake-win32.js';

const base = {
  locked: false, fullscreenApp: false, maximisedOnPrimary: false, desktopCovered: false,
  foregroundIsDesktop: false, cursorOverDesktop: false,
};

describe('decideMode', () => {
  it('follows the truth table', () => {
    expect(decideMode({ ...base, locked: true, foregroundIsDesktop: true })).toBe('paused');
    expect(decideMode({ ...base, fullscreenApp: true, cursorOverDesktop: true })).toBe('paused');
    expect(decideMode({ ...base, maximisedOnPrimary: true })).toBe('paused');
    expect(decideMode({ ...base, desktopCovered: true })).toBe('paused');
    expect(decideMode({ ...base, foregroundIsDesktop: true })).toBe('full');
    expect(decideMode({ ...base, cursorOverDesktop: true })).toBe('full');
    expect(decideMode(base)).toBe('idle');
  });
});

function setup() {
  const w = createFakeWin32();
  const d = addDesktop(w, '24H2');
  const me = w.add({ cls: 'Chrome_WidgetWin_1', rect: { left: 0, top: 0, right: 2880, bottom: 1800 } });
  w.setParent(me, d.workerW);
  w.foreground = d.progman;
  return { w, d, me };
}

describe('readWindowState', () => {
  it('desktop in front, nothing else', () => {
    const { w, me } = setup();
    expect(readWindowState(w, { ownHwnds: [me] })).toEqual({
      locked: false, fullscreenApp: false, maximisedOnPrimary: false, desktopCovered: false, foregroundIsDesktop: true,
      pausedBy: null,
    });
  });

  it('names the window that pauses the scene, so the log shows which app or overlay did it', () => {
    const { w, me } = setup();
    const cover = w.add({ cls: 'AMDOverlayThing', rect: { left: -8, top: -8, right: 2888, bottom: 1760 } });
    expect(readWindowState(w, { ownHwnds: [me] }).pausedBy).toBe('covers desktop: AMDOverlayThing');
    w.destroy(cover);
    w.add({ cls: 'Notepad', zoomed: true });
    expect(readWindowState(w, { ownHwnds: [me] }).pausedBy).toBe('maximised: Notepad');
    w.quns = 3;
    expect(readWindowState(w, { ownHwnds: [me] }).pausedBy).toBe('notification state 3');
    w.quns = 5;
    w.foreground = w.add({ cls: 'UnityWndClass', rect: { left: 0, top: 0, right: 2880, bottom: 1800 } });
    expect(readWindowState(w, { ownHwnds: [me] }).pausedBy).toBe('full-screen: UnityWndClass');
  });

  it('a normal window in front is not the desktop', () => {
    const { w, me } = setup();
    w.foreground = w.add({ cls: 'Chrome_WidgetWin_1' });
    expect(readWindowState(w, { ownHwnds: [me] })).toMatchObject({ foregroundIsDesktop: false, maximisedOnPrimary: false });
  });

  it('a child of the desktop in front (the icon list view) counts as the desktop', () => {
    const { w, d, me } = setup();
    w.foreground = d.listView;
    expect(readWindowState(w, { ownHwnds: [me] }).foregroundIsDesktop).toBe(true);
  });

  it('a maximised window on the primary monitor, but not a cloaked, minimised, tool or other-monitor one', () => {
    const { w, me } = setup();
    const max = w.add({ cls: 'X', zoomed: true });
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(true);
    w.wins.get(max).cloaked = true;
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(false);
    w.wins.get(max).cloaked = false;
    w.wins.get(max).iconic = true;
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(false);
    w.wins.get(max).iconic = false;
    w.wins.get(max).monitor = 2n;
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(false);
    w.wins.get(max).monitor = 1n;
    w.wins.get(max).exStyle = 0x80; // WS_EX_TOOLWINDOW
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(false);
    w.wins.get(max).exStyle = 0;
    w.wins.get(max).visible = false;
    expect(readWindowState(w, { ownHwnds: [me] }).maximisedOnPrimary).toBe(false);
  });

  it('ignores our own windows and the shell windows even when they cover the monitor', () => {
    const w = createFakeWin32();
    addDesktop(w, 'bare');
    const full = { left: 0, top: 0, right: 2880, bottom: 1800 };
    const me = w.add({ cls: 'Chrome_WidgetWin_1', rect: full, zoomed: true }); // fallback mode: top-level
    w.add({ cls: 'Shell_TrayWnd', rect: { left: 0, top: 1752, right: 2880, bottom: 1800 } });
    w.add({ cls: 'WorkerW', rect: full });
    w.foreground = me;
    expect(readWindowState(w, { ownHwnds: [me] })).toMatchObject({
      maximisedOnPrimary: false, desktopCovered: false, fullscreenApp: false, foregroundIsDesktop: true,
    });
  });

  it('a window that covers the work area covers the desktop', () => {
    const { w, me } = setup();
    w.add({ cls: 'X', rect: { left: -8, top: -8, right: 2888, bottom: 1760 } });
    expect(readWindowState(w, { ownHwnds: [me] }).desktopCovered).toBe(true);
  });

  it('full-screen: notification state busy / D3D / presentation, or a foreground window covering the monitor', () => {
    const { w, me } = setup();
    for (const [q, fs] of [[2, true], [3, true], [4, true], [5, false], [7, false]]) {
      w.quns = q;
      expect(readWindowState(w, { ownHwnds: [me] }).fullscreenApp).toBe(fs);
    }
    w.quns = 5;
    w.foreground = w.add({ cls: 'UnityWndClass', rect: { left: 0, top: 0, right: 2880, bottom: 1800 } });
    expect(readWindowState(w, { ownHwnds: [me] }).fullscreenApp).toBe(true);
  });

  it('notification state "not present" (locked, screen saver) counts as locked', () => {
    const { w, me } = setup();
    w.quns = 1;
    expect(readWindowState(w, { ownHwnds: [me] }).locked).toBe(true);
  });
});

describe('startVisibilityPoller', () => {
  it('emits only on change, and follows lock/unlock and the cursor', () => {
    vi.useFakeTimers();
    try {
      const { w, me } = setup();
      const powerMonitor = new EventEmitter();
      const onMode = vi.fn();
      let over = false;
      const poller = startVisibilityPoller({
        win32: w, powerMonitor, onMode, intervalMs: 400, ownHwnds: () => [me], getCursorOverDesktop: () => over,
      });
      expect(onMode).toHaveBeenLastCalledWith('full', expect.any(Object));
      vi.advanceTimersByTime(2000);
      expect(onMode).toHaveBeenCalledTimes(1);

      w.foreground = w.add({ cls: 'Notepad' });
      vi.advanceTimersByTime(400);
      expect(onMode).toHaveBeenLastCalledWith('idle', expect.any(Object));

      over = true;
      poller.refresh();
      expect(onMode).toHaveBeenLastCalledWith('full', expect.any(Object));

      powerMonitor.emit('lock-screen');
      expect(onMode).toHaveBeenLastCalledWith('paused', expect.any(Object));
      vi.advanceTimersByTime(1200);
      expect(onMode).toHaveBeenCalledTimes(4);
      powerMonitor.emit('unlock-screen');
      expect(onMode).toHaveBeenLastCalledWith('full', expect.any(Object));
      expect(poller.current()).toBe('full');

      poller.stop();
      w.foreground = w.add({ cls: 'Other' });
      over = false;
      vi.advanceTimersByTime(4000);
      expect(onMode).toHaveBeenCalledTimes(5);
      expect(powerMonitor.listenerCount('lock-screen')).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps polling when a Win32 call throws', () => {
    vi.useFakeTimers();
    try {
      const { w, me } = setup();
      const onMode = vi.fn();
      const log = vi.fn();
      const poller = startVisibilityPoller({ win32: w, powerMonitor: new EventEmitter(), onMode, ownHwnds: () => [me], log });
      w.enumTopLevel.mockImplementationOnce(() => { throw new Error('ffi'); });
      vi.advanceTimersByTime(400);
      expect(log).toHaveBeenCalled();
      w.foreground = w.add({ cls: 'Notepad' });
      vi.advanceTimersByTime(400);
      expect(onMode).toHaveBeenLastCalledWith('idle', expect.any(Object));
      poller.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
