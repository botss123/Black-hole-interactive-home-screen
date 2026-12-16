// Pure dynamic-resolution controller for the effects (bloom) render targets.
// Stars, icons and labels never change resolution; only effects scale.

const MIN = 0.35;
const MAX = 1.0;
const round2 = (x) => Math.round(x * 100) / 100;

/**
 * @param {{targetMs: number, start?: number}} opts  targetMs: frame budget (1000 / refresh rate)
 * @returns {{ sample(frameMs: number): {effectsScale: number}, readonly effectsScale: number }}
 */
export function createQualityController({ targetMs, start = 0.6 }) {
  let scale = start;
  let slow = 0;
  let fast = 0;
  return {
    sample(frameMs) {
      if (frameMs > targetMs * 1.15) { slow++; fast = 0; }
      else if (frameMs < targetMs * 0.8) { fast++; slow = 0; }
      else { slow = 0; fast = 0; }
      if (slow >= 30) { scale = round2(Math.max(MIN, scale - 0.1)); slow = 0; }
      if (fast >= 240) { scale = round2(Math.min(MAX, scale + 0.05)); fast = 0; }
      return { effectsScale: scale };
    },
    get effectsScale() { return scale; },
  };
}
