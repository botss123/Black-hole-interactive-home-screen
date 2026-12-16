// Pure animation timelines (seconds in, numbers out). No DOM, no three.js.

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOutQuart = (x) => 1 - Math.pow(1 - x, 4);
const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
const easeInCubic = (x) => x * x * x;
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export const INTRO_DURATION = 2.2;
export const ARRIVE_DURATION = 1.2;
/** The launch command fires this long after the click; the animation carries on after. */
export const LAUNCH_FIRE_AT = 0.3;
export const LAUNCH = { pullEnd: 0.55, flashEnd: 0.8, settleEnd: 1.4 };

/**
 * Start-up: everything packed in a bright cluster at the core, then spreading to the orbits.
 * @returns {{spread: number, flare: number}} spread 0..1, flare 0..1
 */
export function introAt(t) {
  const hold = 0.25;
  const spread = t <= hold ? 0 : t >= INTRO_DURATION ? 1 : easeOutQuart((t - hold) / (INTRO_DURATION - hold));
  const flare = t >= INTRO_DURATION ? 0 : Math.pow(clamp01(1 - Math.max(0, t) / 1.6), 1.5);
  return { spread, flare };
}

/** Unlock / wake: a shorter breath outwards from 85 % with a glow. */
export function arriveAt(t) {
  const x = clamp01(t / ARRIVE_DURATION);
  const spread = x >= 1 ? 1 : 0.85 + 0.15 * easeOutCubic(x);
  const glow = x >= 1 ? 0 : Math.pow(1 - x, 1.2) * smooth(0, 0.15, t);
  return { spread, glow };
}

/**
 * Click on a star: pulled along a curve into the disc, the photon ring flashes, then settle.
 * @returns {{phase: 'pull'|'flash'|'settle'|'done', pull: number, flash: number, settle: number}}
 */
export function launchAt(t) {
  const { pullEnd, flashEnd, settleEnd } = LAUNCH;
  const pull = t >= pullEnd ? 1 : easeInCubic(clamp01(t / pullEnd));
  let flash = 0;
  if (t >= pullEnd && t < flashEnd) {
    const f = (t - pullEnd) / (flashEnd - pullEnd);
    flash = f < 0.2 ? f / 0.2 : 1 - (f - 0.2) / 0.8;
  }
  const settle = clamp01((t - flashEnd) / (settleEnd - flashEnd));
  const phase = t < pullEnd ? 'pull' : t < flashEnd ? 'flash' : t < settleEnd ? 'settle' : 'done';
  return { phase, pull, flash, settle };
}
