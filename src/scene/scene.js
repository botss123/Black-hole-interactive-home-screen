// The scene: renderer, camera rig, render loop, modes, resize. Owns the black hole, effects,
// stars and labels. No DOM or WebGL work happens at import time (tests import toCss from here).

import * as THREE from 'three';
import { createBlackHole, SHADOW_RADIUS } from './blackhole.js';
import { createSharedUniforms, createBackgroundStars, createDust, createOrbitArcs, createPipeline } from './effects.js';
import { createQualityController } from './quality.js';
import { SHELL_TILT_DEG, layoutStars } from './layout.js';
import { createStarSystem } from './stars.js';
import { createLabels } from './labels.js';
import { pickStar } from './picking.js';
import { introAt, arriveAt, launchAt, LAUNCH_FIRE_AT, INTRO_DURATION, LAUNCH } from './animate.js';

export { toCss } from './coords.js';

const DEG = Math.PI / 180;
export const CAMERA = {
  elevation: 17,       // degrees above the disc
  roll: -4,            // degrees
  driftDeg: 1.5,       // +- azimuth drift
  driftPeriod: 40,     // seconds
  fov: 30,
  halfHeight: 7.4,     // world units visible above the hole at rest
};
/** Vertical squash of the star shells (they read as slightly tilted orbits). */
export const SHELL_EY = 0.86;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function hashUnit(str, salt) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

const CLICK_SLOP_PX = 6;
const CLICK_MAX_MS = 350;
const FOCUS_ANGLE = -0.32; // front-right of the shells (radians, shell frame)

export class Scene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} labelLayer
   * @param {{targetMs?: number, debug?: {bloom?: boolean}}} [opts]
   */
  constructor(canvas, labelLayer, opts = {}) {
    this.canvas = canvas;
    this.labelLayer = labelLayer;
    this.listeners = { launch: [], ready: [] };
    this.debug = opts.debug || {};
    this.mode = 'full';
    this.time = 0;          // scene clock, seconds (only advances while rendering)
    this.timeScale = 1;
    this.frames = 0;
    this.items = [];
    this.itemsById = new Map();
    this.stars = new Map(); // id -> star state
    this.layout = [];
    this.zoom = 1;
    this.zoomTarget = 1;
    this.spin = 0;
    this.spinVel = 0;
    this.autoSpin = 0;
    this.frameCap = null;
    this.iconsHidden = false; // until told otherwise, clicks never launch anything
    this.hoveredId = null;
    this.introDone = false;
    this.intro = null;
    this.arrival = null;
    this.launch = null;
    this.focus = null;
    this.held = false;
    this._holdAt = null;
    this._holdLaunch = null;
    this._press = null;
    this._drag = null;
    this._pointer = null;
    this._proj = [];
    this._screen = new Map();

    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the composite pass encodes sRGB itself
    renderer.toneMapping = THREE.NoToneMapping;
    this.renderer = renderer;

    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 400);
    this.scene3 = new THREE.Scene();
    this.shared = createSharedUniforms();
    this.shellMatrix = this.shared.uShell.value;
    this.shared.uEy.value = SHELL_EY;
    this._computeShellFrame();

    const camDir = new THREE.Vector3(0, Math.sin(CAMERA.elevation * DEG), Math.cos(CAMERA.elevation * DEG));
    this.baseDist = CAMERA.halfHeight / Math.tan((CAMERA.fov / 2) * DEG);
    this.bgStars = createBackgroundStars(this.shared, { camDir, camDist: this.baseDist });
    this.dust = createDust(this.shared);
    this.arcs = createOrbitArcs(this.shared);
    this.hole = createBlackHole();
    this.starSystem = createStarSystem(this.shared);
    this.scene3.add(this.bgStars, this.arcs, this.hole.mesh, this.dust, this.starSystem.object);
    this.labels = createLabels(labelLayer);

    this.pipeline = createPipeline(renderer);
    this.quality = createQualityController({ targetMs: opts.targetMs ?? 1000 / 60 });
    this.effectsScale = this.quality.effectsScale;
    this._targetMsFixed = opts.targetMs != null;
    this._intervals = [];

    this._raf = 0;
    this._timer = 0;
    this._last = 0;
    this._lastRender = 0;
    this._tick = this._tick.bind(this);
    this._v = new THREE.Vector3();
    this.resize();
    this._start();
  }

  // ------------------------------------------------------------------ public API

  on(event, cb) {
    (this.listeners[event] ||= []).push(cb);
    return () => { this.listeners[event] = this.listeners[event].filter((f) => f !== cb); };
  }

  _emit(event, ...args) {
    return (this.listeners[event] || []).map((cb) => cb(...args));
  }

  setItems(items) {
    const first = this.items.length === 0 && this.stars.size === 0;
    this.items = items.slice();
    this.itemsById = new Map(items.map((i) => [i.id, i]));
    this.layout = layoutStars(items, { prev: this.layout });
    const t = this.time;
    const seen = new Set();
    for (const lay of this.layout) {
      seen.add(lay.id);
      const item = this.itemsById.get(lay.id);
      let st = this.stars.get(lay.id);
      if (!st) {
        const tintR = hashUnit(lay.id, 3);
        st = {
          id: lay.id,
          born: first ? -Infinity : t,
          dying: null,
          hover: 0,
          red: 0,
          pulse: 0,
          tint: tintR < 0.12 ? 1 : tintR < 0.2 ? 2 : 0,
          bright: (item.priority === 'main' ? 0.85 + 0.3 * hashUnit(lay.id, 5) : 0.22 + 0.22 * Math.pow(hashUnit(lay.id, 5), 2)),
          flare: item.priority === 'main' ? 0.8 + 0.45 * hashUnit(lay.id, 7) : 0.35 + 0.35 * hashUnit(lay.id, 7),
          phase: hashUnit(lay.id, 9) * 6.283,
          pos: new THREE.Vector3(),
        };
        this.stars.set(lay.id, st);
      }
      st.item = item;
      st.lay = lay;
      st.dying = null;
    }
    for (const st of this.stars.values()) if (!seen.has(st.id) && st.dying === null) st.dying = t;
    this.labels.setItems(items);
    if (first && items.length) {
      this.intro = { start: t };
      this.introDone = false;
    }
  }

  /** @param {'full'|'idle'|'paused'} m */
  setMode(m) {
    if (!['full', 'idle', 'paused'].includes(m) || m === this.mode) return;
    this.mode = m;
    this._stop();
    if (m !== 'paused') this._start();
  }

  /** Battery saver: cap full-mode frames per second (null = monitor refresh). */
  setFrameCap(fps) {
    this.frameCap = Number.isFinite(fps) && fps > 0 ? fps : null;
  }

  setIconsHidden(hidden) {
    this.iconsHidden = !!hidden;
  }

  /** Unlock / wake: a short arrival breath. */
  arrive() {
    if (!this.introDone) return;
    this.arrival = { start: this.time };
  }

  /** From search: bring the star to the front-right and pulse it. */
  focusItem(id) {
    const st = this.stars.get(id);
    if (!st || st.dying !== null) return;
    const now = st.lay.angle + this.spin + this.autoSpin;
    const delta = wrapAngle(FOCUS_ANGLE - now);
    this.spinVel = 0;
    this.focus = { id, from: this.spin, to: this.spin + delta, start: this.time };
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const dpr = window.devicePixelRatio || 1;
    this.view = { w, h, dpr };
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.pipeline.setSize(w, h, dpr, this.effectsScale);
    this.starSystem.setViewport(Math.round(w * dpr), Math.round(h * dpr));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.unit = Math.min(2.2, Math.max(0.7, h / 1080));
    this.shared.uPixelRatio.value = dpr;
    this.shared.uUnit.value = this.unit;
    this.shared.uAspect.value = w / h;
    // text never shrinks below its design size: CSS px already account for display scaling
    this.labelLayer.style.setProperty('--u', String(Math.max(1, this.unit)));
    this.labels.remeasure();
    // keep the whole main system in frame on narrow windows
    const fitW = (6.8 / (w / h)) / Math.tan((CAMERA.fov / 2) * DEG);
    this.fitDist = Math.max(this.baseDist, fitW);
    if (this.mode === 'paused') this._render(); // one frame so the window is not left blank
  }

  /** Bridge pointer event: {type, x, y, button, deltaY}, CSS px relative to the window. */
  pointer(e) {
    if (e.type === 'wheel') {
      if (!e.deltaY) return; // no direction: leave the zoom alone
      this.zoomTarget = Math.min(1.12, Math.max(0.88, this.zoomTarget * (e.deltaY > 0 ? 1.04 : 1 / 1.04)));
      return;
    }
    this._pointer = { x: e.x, y: e.y };
    if (e.button !== 0 && e.type !== 'move') return; // right / middle click: nothing in v1
    const now = performance.now();
    if (e.type === 'down') {
      this._press = { x: e.x, y: e.y, t: now };
      this._drag = null;
      this.spinVel = 0;
      return;
    }
    if (e.type === 'move') {
      if (this._press && !this._drag && Math.hypot(e.x - this._press.x, e.y - this._press.y) > CLICK_SLOP_PX) {
        this._drag = { ang: this._angleAt(e), t: now };
        this.focus = null;
        this.hoveredId = null;
      }
      if (this._drag) {
        const ang = this._angleAt(e);
        const c = this._centerPx();
        const weight = Math.min(1, Math.hypot(e.x - c.x, e.y - c.y) / 120); // near the core angles jump
        const d = wrapAngle(ang - this._drag.ang) * weight;
        const dt = Math.max(8, now - this._drag.t) / 1000;
        // screen y points down: a clockwise drag on screen is a negative spin in the shell frame
        this.spin -= d;
        this.spinVel = this.spinVel * 0.5 + (-d / dt) * 0.5;
        this._drag = { ang, t: now };
      } else {
        this._updateHover();
      }
      return;
    }
    if (e.type === 'up') {
      const p = this._press;
      const wasDrag = !!this._drag;
      this._press = null;
      this._drag = null;
      if (wasDrag) {
        if (now - (this._lastDragT || 0) > 80) this.spinVel *= 0.5;
        return;
      }
      if (p && Math.hypot(e.x - p.x, e.y - p.y) <= CLICK_SLOP_PX && now - p.t <= CLICK_MAX_MS) this._click(e);
    }
  }

  /** Stars' on-screen positions (CSS px, after lensing; item stars are not displaced). */
  project() {
    return this._proj;
  }

  // ------------------------------------------------------------------ test / debug helpers

  findByLabel(label) {
    return this.items.find((i) => i.label === label) || null;
  }

  /** Freeze the scene clock `sec` seconds after the next launch starts (deterministic frames). */
  holdAfterLaunch(sec) {
    this._holdLaunch = sec;
  }

  /** Freeze the scene clock at scene time `sec`. */
  holdAt(sec) {
    this._holdAt = sec;
  }

  release() {
    this._holdAt = null;
    this._holdLaunch = null;
    this.held = false;
  }

  // ------------------------------------------------------------------ interaction

  _angleAt(e) {
    const c = this._centerPx();
    return Math.atan2(e.y - c.y, e.x - c.x);
  }

  _pickAt(x, y) {
    return pickStar({ x, y }, this._proj, 26 * this.unit);
  }

  _updateHover() {
    if (!this._pointer) return;
    const id = this._pickAt(this._pointer.x, this._pointer.y);
    this.hoveredId = id;
    if (id) this.focus = this.focus && this.focus.id === id ? this.focus : null;
  }

  _click(e) {
    const id = this._pickAt(e.x, e.y);
    if (!id || !this.iconsHidden) return;           // empty space, or Windows icons showing
    if (this.launch && this.time - this.launch.start < LAUNCH.settleEnd) return;
    if (!this.introDone && this.intro) return;
    const L = { id, start: this.time, fired: false, failedAt: null, failPull: 0 };
    this.launch = L;
    if (this._holdLaunch != null) this._holdAt = this.time + this._holdLaunch;
    // fire on the wall clock too, so slow frames or a pause never delay or drop the launch
    setTimeout(() => { if (this.launch === L && !L.fired) this._fireLaunch(); }, LAUNCH_FIRE_AT * 1000);
  }

  _fireLaunch() {
    const L = this.launch;
    L.fired = true;
    const results = this._emit('launch', L.id);
    for (const r of results) {
      Promise.resolve(r).then((res) => {
        if (res && res.ok === false && this.launch === L && L.failedAt === null) {
          L.failedAt = this.time;
          L.failPull = launchAt(this.time - L.start).pull;
        }
      }, () => {
        if (this.launch === L && L.failedAt === null) { L.failedAt = this.time; L.failPull = launchAt(this.time - L.start).pull; }
      });
    }
  }

  // ------------------------------------------------------------------ frame loop

  _centerPx() {
    const v = this._v.set(0, 0, 0).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.view.w, y: (-v.y * 0.5 + 0.5) * this.view.h };
  }

  _computeShellFrame() {
    const e = (CAMERA.elevation + SHELL_TILT_DEG) * DEG;
    const n = new THREE.Vector3(0, Math.sin(e), Math.cos(e));
    const ex = new THREE.Vector3(1, 0, 0);
    const ey = new THREE.Vector3().crossVectors(n, ex).normalize();
    this.shellMatrix.makeBasis(ex, ey, n);
  }

  _updateCamera(t) {
    const ph = (2 * Math.PI * t) / CAMERA.driftPeriod;
    const az = CAMERA.driftDeg * DEG * Math.sin(ph);
    const el = (CAMERA.elevation + 0.6 * Math.sin(ph * 0.7 + 1.3)) * DEG;
    const d = this.fitDist * this.zoom;
    const cam = this.camera;
    cam.position.set(d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az));
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    cam.rotateZ(CAMERA.roll * DEG);
    cam.updateMatrixWorld();
  }

  _start() {
    if (this._raf || this._timer) return;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._tick);
  }

  _stop() {
    cancelAnimationFrame(this._raf);
    clearTimeout(this._timer);
    this._raf = 0;
    this._timer = 0;
  }

  _tick(now) {
    this._raf = 0;
    if (this.mode === 'paused') return; // nothing scheduled: zero GPU work
    const cap = this.mode === 'idle' ? Math.min(15, this.frameCap || 15) : this.frameCap;
    if (cap) {
      const wait = 1000 / cap - (now - this._lastRender);
      if (wait > 2) {
        this._timer = setTimeout(() => { this._timer = 0; this._raf = requestAnimationFrame(this._tick); }, wait - 1);
        return;
      }
    }
    const frameMs = now - this._last;
    this._last = now;
    this._lastRender = now;
    const dt = Math.min(0.1, Math.max(0, frameMs / 1000)) * this.timeScale;
    this._advance(dt);
    this._render();
    if (this.mode === 'full') this._sampleQuality(frameMs);
    this._raf = requestAnimationFrame(this._tick);
  }

  _sampleQuality(frameMs) {
    if (!this._targetMsFixed && this._intervals.length < 90) {
      this._intervals.push(frameMs);
      if (this._intervals.length === 90) {
        const s = [...this._intervals].sort((a, b) => a - b);
        const refresh = Math.min(34, Math.max(4, s[Math.floor(s.length * 0.2)]));
        this.quality = createQualityController({ targetMs: refresh, start: this.effectsScale });
      }
      return;
    }
    const { effectsScale } = this.quality.sample(frameMs);
    if (effectsScale !== this.effectsScale) {
      this.effectsScale = effectsScale;
      this.pipeline.setSize(this.view.w, this.view.h, this.view.dpr, effectsScale);
    }
  }

  /** Advance animation state by dt seconds of scene time. */
  _advance(dt) {
    if (this._holdAt != null && this.time + dt >= this._holdAt) {
      dt = Math.max(0, this._holdAt - this.time);
      this.held = true;
    }
    this.time += dt;
    const t = this.time;
    this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.pow(0.88, dt * 60));
    if (this.focus) {
      const k = (t - this.focus.start) / 1.0;
      this.spin = this.focus.from + (this.focus.to - this.focus.from) * easeInOut(k);
      if (k >= 2.6) this.focus = null;
    } else if (!this._drag) {
      this.spin += this.spinVel * dt;
      this.spinVel *= Math.pow(0.92, dt * 60);
      if (Math.abs(this.spinVel) < 1e-4) this.spinVel = 0;
    }
    this.autoSpin += dt * 0.014;

    if (this.intro && t - this.intro.start >= INTRO_DURATION + 0.1 && !this.introDone) {
      this.introDone = true;
      this.intro = null;
      this._emit('ready');
    }
    if (this.arrival && t - this.arrival.start > 1.3) this.arrival = null;
    if (this.launch) {
      const lt = t - this.launch.start;
      if (!this.launch.fired && lt >= LAUNCH_FIRE_AT) this._fireLaunch();
      const failDone = this.launch.failedAt !== null && t - this.launch.failedAt > 1.0;
      if ((lt > LAUNCH.settleEnd + 0.05 && this.launch.failedAt === null) || failDone) this.launch = null;
    }
    // hover easing
    const k = 1 - Math.pow(0.0001, dt); // ~ fast exponential approach
    for (const st of this.stars.values()) {
      const target = st.id === this.hoveredId || (this.focus && this.focus.id === st.id) ? 1 : 0;
      st.hover += (target - st.hover) * Math.min(1, k * 0.9);
      if (st.dying !== null && t - st.dying > 0.9) this.stars.delete(st.id);
    }
  }

  /** World position of a star at its slot, for a given global spread. */
  _slotPos(st, spread, out) {
    const L = st.lay;
    const ang = L.angle + this.spin + this.autoSpin + (1 - spread) * 1.1;
    const r = L.radius * (0.05 + 0.95 * spread);
    out.set(r * Math.cos(ang), r * Math.sin(ang) * SHELL_EY, L.height * spread);
    return out.applyMatrix4(this.shellMatrix);
  }

  _updateStars(t, spread, flare, glow) {
    const list = [];
    const proj = [];
    const screen = this._screen;
    screen.clear();
    const L = this.launch;
    const la = L ? launchAt(t - L.start) : null;
    const tmp = new THREE.Vector3();
    const camPos = this.camera.position;
    for (const st of this.stars.values()) {
      const main = st.item.priority === 'main';
      const born = clamp01((t - st.born) / 1.2);
      const s = spread * easeOut(born);
      this._slotPos(st, s, st.pos);
      let alpha = st.dying !== null ? 1 - clamp01((t - st.dying) / 0.8) : 1;
      if (st.born > -Infinity) alpha *= clamp01((t - st.born) / 0.4);
      let red = 0;
      let gold = 0;
      let sizeK = 1;
      if (L && L.id === st.id) {
        if (L.failedAt !== null) {
          const ft = t - L.failedAt;
          const back = 1 - easeOut(ft / 0.6);
          this._pulled(st.pos, L.failPull * back, tmp);
          st.pos.copy(tmp);
          red = ft < 0.8 ? Math.pow(Math.abs(Math.sin((ft / 0.8) * Math.PI * 2)), 0.6) : 0;
          gold = L.failPull * back;
        } else {
          const u = la.pull;
          this._pulled(st.pos, u, tmp);
          st.pos.copy(tmp);
          gold = u;
          sizeK = 1 - 0.65 * u;
          alpha *= la.phase === 'pull' ? 1 - clamp01((u - 0.7) / 0.3) : la.phase === 'flash' ? 0 : la.settle;
          if (la.phase !== 'pull') { this._slotPos(st, s * (0.6 + 0.4 * easeOut(la.settle)), st.pos); gold = 0; sizeK = 1; }
        }
      }
      const tw = 1 + 0.07 * Math.sin(t * 1.7 + st.phase) + 0.04 * Math.sin(t * 3.1 + st.phase * 2);
      const hv = st.hover;
      list.push({
        pos: st.pos,
        size: st.lay.size * sizeK * (1 + 0.35 * flare),
        bright: st.bright * tw * (1 + 1.4 * flare + 0.6 * glow),
        tint: st.tint,
        flare: st.flare * (1 + 0.9 * flare + 0.3 * glow),
        hover: hv,
        red,
        alpha,
        gold,
      });
      // screen position (CSS px)
      const v = this._v.copy(st.pos).project(this.camera);
      const x = (v.x * 0.5 + 0.5) * this.view.w;
      const y = (-v.y * 0.5 + 0.5) * this.view.h;
      const r = (main ? 13 : 8) * this.unit * (1 + 0.3 * hv);
      const lblAlpha = alpha * (spread > 0.94 ? 1 : 0) * (L && L.id === st.id ? 0 : 1);
      screen.set(st.id, { x, y, r, alpha: lblAlpha, ring: st.lay.ring, z: -st.pos.distanceTo(camPos) });
      if (alpha > 0.5 && st.dying === null && v.z < 1) proj.push({ id: st.id, x, y, r });
    }
    this._proj = proj;
    this.starSystem.write(list);
    this.labels.update(screen, this.view, this.view.dpr, this.hoveredId || (this.focus && this.focus.id) || null, this.itemsById);
  }

  /** A curved path from the star's slot into the disc (u: 0 at the slot, 1 in the disc). */
  _pulled(from, u, out) {
    if (u <= 0) return out.copy(from);
    // swing around the hole while falling: rotate about the disc axis and drop into the plane
    const ang = u * 1.6;
    const c = Math.cos(ang), s = Math.sin(ang);
    const x = from.x * c - from.z * s;
    const z = from.x * s + from.z * c;
    const shrink = Math.pow(1 - u, 1.4);
    const end = { x: -0.25, y: 0, z: 0.55 };
    out.set(x * shrink + end.x * (1 - shrink), from.y * Math.pow(1 - u, 2.2), z * shrink + end.z * (1 - shrink));
    return out;
  }

  _render() {
    const t = this.time;
    this._updateCamera(t);
    const intro = this.intro ? introAt(t - this.intro.start) : null;
    const arrive = this.arrival ? arriveAt(t - this.arrival.start) : null;
    const spread = intro ? intro.spread : arrive ? arrive.spread : (this.items.length ? 1 : 0);
    const flare = intro ? intro.flare : 0;
    const glow = arrive ? arrive.glow : 0;
    const la = this.launch && this.launch.failedAt === null ? launchAt(t - this.launch.start) : null;

    const sh = this.shared;
    sh.uTime.value = t;
    sh.uSpin.value = this.spin + this.autoSpin;
    sh.uSpread.value = spread;
    const full = this.mode === 'full';
    sh.uLensOn.value = full ? 1 : 0;
    sh.uRipple.value = la && t - this.launch.start >= LAUNCH.pullEnd ? t - this.launch.start - LAUNCH.pullEnd : -1;
    const hu = this.hole.uniforms;
    hu.uSteps.value = full ? 72 : 48;
    hu.uFlash.value = Math.max(la ? la.flash : 0, flare * 0.4);
    hu.uGlow.value = 1 + glow * 2 + flare * 2;
    this.hole.update(this.camera, t);
    const c = this._v.set(0, 0, 0).project(this.camera);
    sh.uLensCenter.value.set(c.x, c.y);
    const camDist = this.camera.position.length();
    sh.uLensDist.value = camDist;
    const shadowNdc = SHADOW_RADIUS / (camDist * Math.tan((CAMERA.fov / 2) * DEG));
    const thetaE = shadowNdc * 1.45;
    sh.uThetaE2.value = thetaE * thetaE;
    const comp = this.pipeline.composite;
    comp.uCenter.value.set(c.x * 0.5 + 0.5, c.y * 0.5 + 0.5);
    comp.uShadowR.value = shadowNdc * 0.5;
    comp.uExposure.value = 1 + (la ? la.flash * 0.25 : 0);

    if (this._drag === null && this._pointer && !this._press) this._updateHover();
    this._updateStars(t, spread, flare, glow);
    this.pipeline.render(this.scene3, this.camera, { bloom: full && this.debug.bloom !== false, time: t });
    this.frames++;
  }

  dispose() {
    this._stop();
    this.pipeline.dispose();
    this.renderer.dispose();
  }
}
