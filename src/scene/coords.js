// Pure coordinate helpers (no DOM, no three.js) so they can be unit-tested in Node.

/** Physical-pixel point -> CSS-pixel point, by the window's scale factor (1.25, 1.5, ...). */
export function toCss(physical, scaleFactor) {
  const s = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return { x: physical.x / s, y: physical.y / s };
}
