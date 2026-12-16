// Pure layout: items -> star slots on concentric shells around the black hole.
//
// Rings 1 and 2 hold `main` items (14 each), ring 3 takes overflow `main` items, and rings
// 4+ hold `outer` items (max 40 per ring). Each ring has a fixed number of evenly spaced
// slots; an item's slot comes from its id hash, so the result is deterministic. Pass the
// previous layout as `opts.prev` to keep every existing item in its ring and slot when items
// are added or removed (a pure function of the item set alone cannot guarantee that).

export const RING_RADII = [3.2, 4.6, 5.9];
export const OUTER_START = 7.5;
export const OUTER_STEP = 1.1;
/** Tilt of the star shells away from face-on, degrees (applied by the scene). */
export const SHELL_TILT_DEG = 12;
export const MAIN_SIZE = 1.0;
export const OUTER_SIZE = 0.45;
const MIN_GAP = 0.9;

/** Radius of ring k (1-based), world units. */
export function ringRadius(k) {
  return k <= 3 ? RING_RADII[k - 1] : OUTER_START + (k - 4) * OUTER_STEP;
}

/** Number of slots in ring k. */
export function ringCapacity(k) {
  if (k <= 2) return 14;
  if (k === 3) return 36;
  return 40;
}

/** Local (shell-plane) position of a laid-out star: x right, y up, z towards the viewer. */
export function starLocal(s) {
  return { x: s.radius * Math.cos(s.angle), y: s.radius * Math.sin(s.angle), z: s.height };
}

function hash32(str, seed) {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0;
  }
  // final avalanche (murmur3 fmix)
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
const unit = (h) => h / 4294967296; // [0,1)

/** Per-ring jitter amplitudes that can never bring two neighbours closer than MIN_GAP. */
function jitterFor(k) {
  const r = ringRadius(k);
  const n = ringCapacity(k);
  const chord = 2 * r * Math.sin(Math.PI / n);
  const delta = Math.max(0, Math.min(0.45 * (chord - MIN_GAP), 0.4));
  // outer rings: mostly radial scatter (up to 0.28) so they read as a loose field, not a dial
  if (k >= 4) return { rad: Math.min(0.28, 0.75 * delta), ang: (0.25 * delta) / r };
  return { rad: 0.4 * delta, ang: (0.6 * delta) / r };
}

function slotAngle(k, slot) {
  const n = ringCapacity(k);
  return (2 * Math.PI * slot) / n + k * 0.61;
}

/**
 * @param {import('../shared/contract.js').Item[]} items
 * @param {{seed?: number, prev?: Array<{id:string, ring:number, slot?:number, size?:number}>}} [opts]
 * @returns {Array<{id:string, ring:number, slot:number, radius:number, angle:number, height:number, size:number}>}
 */
export function layoutStars(items, opts = {}) {
  const seed = opts.seed ?? 0;
  const prevById = new Map((opts.prev || []).map((s) => [s.id, s]));

  const sortByHash = (arr) =>
    arr
      .map((it) => ({ it, h: hash32(it.id, seed) }))
      .sort((a, b) => a.h - b.h || (a.it.id < b.it.id ? -1 : a.it.id > b.it.id ? 1 : 0));

  const mains = sortByHash(items.filter((i) => i.priority === 'main'));
  const outers = sortByHash(items.filter((i) => i.priority !== 'main'));

  // How many rings the main items need; outer rings start after them (never before ring 4).
  let mainRings = 0;
  for (let left = mains.length, k = 1; left > 0; k++) { left -= ringCapacity(k); mainRings = k; }
  const outerBase = Math.max(4, mainRings + 1);

  /** occupancy: ring -> Set(slot) */
  const occupied = new Map();
  const isFree = (k, slot) => !(occupied.get(k)?.has(slot));
  const take = (k, slot) => {
    if (!occupied.has(k)) occupied.set(k, new Set());
    occupied.get(k).add(slot);
  };
  const count = (k) => occupied.get(k)?.size ?? 0;

  const placed = new Map(); // id -> {ring, slot}

  // 1. keep previous placements that are still valid
  const keepPrev = (list, minRing, maxRing, size) => {
    for (const { it } of list) {
      const p = prevById.get(it.id);
      if (!p || p.slot === undefined || (p.size !== undefined && p.size !== size)) continue;
      if (p.ring < minRing || p.ring > maxRing) continue;
      if (p.slot < 0 || p.slot >= ringCapacity(p.ring) || !isFree(p.ring, p.slot)) continue;
      take(p.ring, p.slot);
      placed.set(it.id, { ring: p.ring, slot: p.slot });
    }
  };
  keepPrev(mains, 1, outerBase - 1, MAIN_SIZE);
  keepPrev(outers, outerBase, Infinity, OUTER_SIZE);

  // 2. place the rest greedily: first ring with room, preferred slot from the hash
  const placeNew = (list, firstRing) => {
    let k = firstRing;
    for (const { it, h } of list) {
      if (placed.has(it.id)) continue;
      while (count(k) >= ringCapacity(k)) k++;
      const n = ringCapacity(k);
      let slot = hash32(it.id + '#slot', seed) % n;
      while (!isFree(k, slot)) slot = (slot + 1) % n;
      take(k, slot);
      placed.set(it.id, { ring: k, slot, h });
    }
  };
  placeNew(mains, 1);
  placeNew(outers, outerBase);

  const out = [];
  for (const it of items) {
    const p = placed.get(it.id);
    if (!p) continue;
    const j = jitterFor(p.ring);
    const h1 = hash32(it.id + '#r', seed);
    const h2 = hash32(it.id + '#a', seed);
    const h3 = hash32(it.id + '#z', seed);
    const isMain = it.priority === 'main';
    out.push({
      id: it.id,
      ring: p.ring,
      slot: p.slot,
      radius: ringRadius(p.ring) + (unit(h1) * 2 - 1) * j.rad,
      angle: slotAngle(p.ring, p.slot) + (unit(h2) * 2 - 1) * j.ang,
      height: (unit(h3) * 2 - 1) * (isMain ? 0.35 : 0.6),
      size: isMain ? MAIN_SIZE : OUTER_SIZE,
    });
  }
  return out;
}
