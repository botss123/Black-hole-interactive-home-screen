// Pure picking: screen point (CSS px) -> id of the star under it, or null.

/**
 * @param {{x:number, y:number}} point
 * @param {Array<{id:string, x:number, y:number, r:number}>} projected  on-screen star positions (after lensing)
 * @param {number} [maxDist=28]  pick radius in CSS px (a star's own radius wins if larger)
 * @returns {string|null}
 */
export function pickStar(point, projected, maxDist = 28) {
  let best = null;
  let bestD = Infinity;
  let bestR = -Infinity;
  for (const s of projected) {
    const d = Math.hypot(point.x - s.x, point.y - s.y);
    if (d > Math.max(s.r, maxDist)) continue;
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && s.r > bestR)) {
      best = s.id;
      bestD = d;
      bestR = s.r;
    }
  }
  return best;
}
