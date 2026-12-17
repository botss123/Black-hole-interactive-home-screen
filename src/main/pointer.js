'use strict';
// Our window sits behind the desktop icons, so it gets no mouse input. This module
// watches the global mouse (uiohook, observe-only, never swallows events) and forwards
// events to the scene, but only while the cursor is over the bare desktop. The hook is
// installed only while the cursor is over the desktop, so it adds nothing to games.

const GA_PARENT = 1;
const SHELL_TOP = new Set(['Progman', 'WorkerW']);
const BUTTONS = { 1: 0, 2: 2, 3: 1 }; // libuiohook -> DOM (left, right, middle)
const WHEEL_VERTICAL = 3;

/** Physical pixels -> CSS pixels. Same as the scene's toCss (Track B may not import src/scene). */
function toCss(physical, scaleFactor) {
  return { x: physical.x / scaleFactor, y: physical.y / scaleFactor };
}

/**
 * True when `h` is our window (or a child of it), or belongs to Explorer's desktop
 * (SysListView32 / SHELLDLL_DefView under a top-level Progman or WorkerW).
 */
function isDesktopWindow(win32, h, ownHwnd) {
  const own = ownHwnd ? BigInt(ownHwnd) : 0n;
  let top = 0n;
  for (let i = 0; i < 10 && h; i++) {
    if (own && h === own) return true;
    const cls = win32.getClassName(h);
    if (cls === '#32769') break; // the desktop window: h's child was top-level
    top = h;
    h = win32.getAncestor(h, GA_PARENT);
  }
  return !!top && SHELL_TOP.has(win32.getClassName(top));
}

/**
 * @param {{uiohook: import('node:events').EventEmitter & {start: Function, stop: Function}, win32: object,
 *   getBounds: () => {x: number, y: number}, scaleFactor: number | (() => number),
 *   send: (e: {type: string, x: number, y: number, button: number, deltaY: number}) => void,
 *   pollMs?: number, leaveStopMs?: number, ownHwnd?: () => bigint, onOverDesktopChange?: (over: boolean) => void,
 *   log?: Function}} opts
 */
function createPointerForwarder({
  uiohook, win32, getBounds, scaleFactor, send, pollMs = 33, leaveStopMs = 2000,
  ownHwnd = () => 0n, onOverDesktopChange = () => {}, log = () => {},
}) {
  let over = false;
  let hooked = false;
  let dragging = false;
  let pollTimer = null;
  let stopTimer = null;
  let lastError = '';

  const scale = () => (typeof scaleFactor === 'function' ? scaleFactor() : scaleFactor) || 1;
  const at = (x, y) => {
    try {
      return isDesktopWindow(win32, win32.windowFromPoint({ x, y }), ownHwnd());
    } catch (e) {
      if (e.message !== lastError) log(`pointer: WindowFromPoint failed: ${e.message}`);
      lastError = e.message;
      return false;
    }
  };
  const emit = (type, e, button = 0, deltaY = 0) => {
    const b = getBounds();
    const { x, y } = toCss({ x: e.x - b.x, y: e.y - b.y }, scale());
    send({ type, x, y, button, deltaY });
  };

  const hook = () => {
    clearTimeout(stopTimer);
    stopTimer = null;
    if (hooked) return;
    try {
      uiohook.start();
      hooked = true;
      log('pointer: mouse hook started');
    } catch (e) {
      log(`pointer: uiohook.start failed: ${e.message}`);
    }
  };
  const unhook = () => {
    clearTimeout(stopTimer);
    stopTimer = null;
    if (!hooked) return;
    try { uiohook.stop(); } catch (e) { log(`pointer: uiohook.stop failed: ${e.message}`); }
    hooked = false;
    dragging = false;
    log('pointer: mouse hook stopped');
  };

  const poll = () => {
    let now = false;
    try {
      const pt = win32.getCursorPos();
      now = !!pt && at(pt.x, pt.y);
    } catch (e) {
      if (e.message !== lastError) log(`pointer: GetCursorPos failed: ${e.message}`);
      lastError = e.message;
    }
    if (now) hook();
    else if (hooked && !stopTimer && !dragging) stopTimer = setTimeout(unhook, leaveStopMs);
    if (now !== over) {
      over = now;
      onOverDesktopChange(now);
    }
  };

  const onMove = (e) => { if (dragging || over) emit('move', e); };
  const onDown = (e) => {
    const button = BUTTONS[e.button];
    if (button === undefined || !at(e.x, e.y)) return;
    dragging = true;
    emit('down', e, button);
  };
  const onUp = (e) => {
    const button = BUTTONS[e.button];
    if (button === undefined) return;
    if (dragging || at(e.x, e.y)) emit('up', e, button);
    dragging = false;
  };
  const onWheel = (e) => {
    if (e.direction !== undefined && e.direction !== WHEEL_VERTICAL) return;
    // Precision touchpads send small deltas: libuiohook reports rotation 0 until a whole notch
    // (120) adds up. Forwarding those as wheel events would zoom the scene the wrong way.
    if (!e.rotation) return;
    if (!at(e.x, e.y)) return;
    emit('wheel', e, 0, e.rotation * 100); // libuiohook: positive = towards the user = scroll down
  };

  return {
    start() {
      if (pollTimer) return;
      uiohook.on('mousemove', onMove);
      uiohook.on('mousedown', onDown);
      uiohook.on('mouseup', onUp);
      uiohook.on('wheel', onWheel);
      pollTimer = setInterval(poll, pollMs);
    },
    stop() {
      clearInterval(pollTimer);
      pollTimer = null;
      uiohook.removeListener('mousemove', onMove);
      uiohook.removeListener('mousedown', onDown);
      uiohook.removeListener('mouseup', onUp);
      uiohook.removeListener('wheel', onWheel);
      unhook();
      if (over) { over = false; onOverDesktopChange(false); }
    },
    isOverDesktop: () => over,
  };
}

/**
 * Gaming mice report up to 1000 moves/s; send at most one move per `intervalMs` (the latest),
 * and flush a pending move before any other event so order is kept.
 */
function coalesceMoves(send, intervalMs = 8) {
  let last = -Infinity;
  let pending = null;
  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const p = pending;
    pending = null;
    last = Date.now();
    send(p);
  };
  return (e) => {
    if (e.type !== 'move') {
      flush();
      send(e);
      return;
    }
    const now = Date.now();
    if (!pending && now - last >= intervalMs) {
      last = now;
      send(e);
      return;
    }
    pending = e;
    if (!timer) timer = setTimeout(flush, Math.max(0, intervalMs - (now - last)));
  };
}

module.exports = { createPointerForwarder, isDesktopWindow, toCss, coalesceMoves };
