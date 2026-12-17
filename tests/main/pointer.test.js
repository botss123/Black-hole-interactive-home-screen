import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { createPointerForwarder, toCss, isDesktopWindow } from '../../src/main/pointer.js';
import { createFakeWin32, addDesktop } from './fake-win32.js';

function fakeUiohook() {
  const u = new EventEmitter();
  u.start = vi.fn();
  u.stop = vi.fn();
  return u;
}

function setup({ scale = 1.5 } = {}) {
  const w = createFakeWin32();
  const d = addDesktop(w, '24H2');
  const me = w.add({ cls: 'Chrome_WidgetWin_1' });
  w.setParent(me, d.workerW);
  const other = w.add({ cls: 'Chrome_WidgetWin_1' });
  const uiohook = fakeUiohook();
  const send = vi.fn();
  const onOverDesktopChange = vi.fn();
  const fwd = createPointerForwarder({
    uiohook, win32: w, getBounds: () => ({ x: 0, y: 0, width: 2880, height: 1800 }), scaleFactor: scale,
    send, pollMs: 33, ownHwnd: () => me, onOverDesktopChange,
  });
  return { w, d, me, other, uiohook, send, fwd, onOverDesktopChange };
}

describe('toCss', () => {
  it('divides physical pixels by the scale factor', () => {
    expect(toCss({ x: 300, y: 150 }, 1.5)).toEqual({ x: 200, y: 100 });
    expect(toCss({ x: 301, y: 151 }, 1.25)).toEqual({ x: 240.8, y: 120.8 });
  });
});

describe('isDesktopWindow', () => {
  it('accepts the icon view chain and our window, rejects other apps (even their list views)', () => {
    const { w, d, me, other } = setup();
    expect(isDesktopWindow(w, d.listView, me)).toBe(true);
    expect(isDesktopWindow(w, d.defView, me)).toBe(true);
    expect(isDesktopWindow(w, d.workerW, me)).toBe(true);
    expect(isDesktopWindow(w, d.progman, me)).toBe(true);
    expect(isDesktopWindow(w, me, me)).toBe(true);
    const child = w.add({ cls: 'Chrome_RenderWidgetHostHWND', parent: me });
    expect(isDesktopWindow(w, child, me)).toBe(true);
    expect(isDesktopWindow(w, other, me)).toBe(false);
    const taskMgrList = w.add({ cls: 'SysListView32', parent: other });
    expect(isDesktopWindow(w, taskMgrList, me)).toBe(false);
    expect(isDesktopWindow(w, w.add({ cls: 'Shell_TrayWnd' }), me)).toBe(false);
    expect(isDesktopWindow(w, 0n, me)).toBe(false);
  });
});

describe('createPointerForwarder', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('forwards a move over the desktop in CSS pixels', () => {
    const { w, d, uiohook, send, fwd, onOverDesktopChange } = setup();
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    expect(uiohook.start).toHaveBeenCalledTimes(1);
    expect(fwd.isOverDesktop()).toBe(true);
    expect(onOverDesktopChange).toHaveBeenLastCalledWith(true);
    uiohook.emit('mousemove', { x: 300, y: 150 });
    expect(send).toHaveBeenCalledWith({ type: 'move', x: 200, y: 100, button: 0, deltaY: 0 });
    fwd.stop();
  });

  it('maps buttons and wheel like the DOM', () => {
    const { w, d, uiohook, send, fwd } = setup({ scale: 1 });
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    uiohook.emit('mousedown', { x: 10, y: 20, button: 1 });
    uiohook.emit('mouseup', { x: 10, y: 20, button: 1 });
    uiohook.emit('mousedown', { x: 10, y: 20, button: 2 });
    uiohook.emit('mousedown', { x: 10, y: 20, button: 3 });
    uiohook.emit('wheel', { x: 10, y: 20, rotation: 1, direction: 3 });
    uiohook.emit('wheel', { x: 10, y: 20, rotation: 2, direction: 4 }); // horizontal: ignored
    // Precision touchpads send small deltas: libuiohook reports rotation 0 until a full notch adds up.
    uiohook.emit('wheel', { x: 10, y: 20, rotation: 0, direction: 3 });
    expect(send.mock.calls.map((c) => c[0])).toEqual([
      { type: 'down', x: 10, y: 20, button: 0, deltaY: 0 },
      { type: 'up', x: 10, y: 20, button: 0, deltaY: 0 },
      { type: 'down', x: 10, y: 20, button: 2, deltaY: 0 },
      { type: 'down', x: 10, y: 20, button: 1, deltaY: 0 },
      { type: 'wheel', x: 10, y: 20, button: 0, deltaY: 100 },
    ]);
    fwd.stop();
  });

  it('sends nothing and does not hook the mouse while another app is under the cursor', () => {
    const { w, other, uiohook, send, fwd } = setup();
    w.underCursor = other;
    fwd.start();
    vi.advanceTimersByTime(500);
    expect(uiohook.start).not.toHaveBeenCalled();
    uiohook.emit('mousemove', { x: 300, y: 150 });
    uiohook.emit('mousedown', { x: 300, y: 150, button: 1 });
    expect(send).not.toHaveBeenCalled();
    fwd.stop();
  });

  it('re-checks the window under a click, so a fast move onto an app never clicks a star', () => {
    const { w, d, other, uiohook, send, fwd } = setup();
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    w.underCursor = other; // moved onto an app between two polls
    uiohook.emit('mousedown', { x: 300, y: 150, button: 1 });
    expect(send).not.toHaveBeenCalled();
    fwd.stop();
  });

  it('keeps forwarding a drag that started on the desktop until the button is released', () => {
    const { w, d, other, uiohook, send, fwd } = setup({ scale: 1 });
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    uiohook.emit('mousedown', { x: 10, y: 10, button: 1 });
    w.underCursor = other;
    vi.advanceTimersByTime(33);
    uiohook.emit('mousemove', { x: 50, y: 10 });
    uiohook.emit('mouseup', { x: 60, y: 10, button: 1 });
    uiohook.emit('mousemove', { x: 70, y: 10 });
    expect(send.mock.calls.map((c) => c[0].type)).toEqual(['down', 'move', 'up']);
    fwd.stop();
  });

  it('stops the hook 2 s after the cursor leaves the desktop, and restarts it on return', () => {
    const { w, d, other, uiohook, fwd, onOverDesktopChange } = setup();
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    w.underCursor = other;
    vi.advanceTimersByTime(33);
    expect(onOverDesktopChange).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(1900);
    expect(uiohook.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(uiohook.stop).toHaveBeenCalledTimes(1);
    w.underCursor = d.listView;
    vi.advanceTimersByTime(33);
    expect(uiohook.start).toHaveBeenCalledTimes(2);
    fwd.stop();
    expect(uiohook.stop).toHaveBeenCalledTimes(2);
  });

  it('a short trip away does not restart the hook', () => {
    const { w, d, other, uiohook, fwd } = setup();
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    w.underCursor = other;
    vi.advanceTimersByTime(500);
    w.underCursor = d.listView;
    vi.advanceTimersByTime(3000);
    expect(uiohook.start).toHaveBeenCalledTimes(1);
    expect(uiohook.stop).not.toHaveBeenCalled();
    fwd.stop();
  });

  it('subtracts the window origin and reads the scale factor lazily', () => {
    const w = createFakeWin32();
    const d = addDesktop(w, '24H2');
    const uiohook = fakeUiohook();
    const send = vi.fn();
    let scale = 1;
    const fwd = createPointerForwarder({
      uiohook, win32: w, getBounds: () => ({ x: 100, y: 50, width: 1000, height: 800 }), scaleFactor: () => scale,
      send, ownHwnd: () => 0n,
    });
    w.underCursor = d.listView;
    fwd.start();
    vi.advanceTimersByTime(33);
    scale = 2;
    uiohook.emit('mousemove', { x: 300, y: 150 });
    expect(send).toHaveBeenCalledWith({ type: 'move', x: 100, y: 50, button: 0, deltaY: 0 });
    fwd.stop();
  });
});

describe('coalesceMoves', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends at most one move per interval (the latest), and flushes it before any other event', async () => {
    const { coalesceMoves } = await import('../../src/main/pointer.js');
    const out = vi.fn();
    const send = coalesceMoves(out, 8);
    const mv = (x) => ({ type: 'move', x, y: 0, button: 0, deltaY: 0 });
    send(mv(1));
    expect(out).toHaveBeenCalledTimes(1); // first one goes straight through
    send(mv(2));
    send(mv(3));
    expect(out).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(8);
    expect(out).toHaveBeenLastCalledWith(mv(3));
    expect(out).toHaveBeenCalledTimes(2);
    send(mv(4));
    send({ type: 'down', x: 4, y: 0, button: 0, deltaY: 0 });
    expect(out.mock.calls.slice(2).map((c) => c[0].type)).toEqual(['move', 'down']);
    expect(out.mock.calls[2][0]).toEqual(mv(4));
    vi.advanceTimersByTime(100);
    expect(out).toHaveBeenCalledTimes(4);
  });
});
