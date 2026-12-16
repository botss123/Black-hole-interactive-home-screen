import { describe, it, expect } from 'vitest';
import { layoutStars, starLocal, RING_RADII, ringRadius } from '../../src/scene/layout.js';
import { mockItems } from '../../src/scene/mock-items.js';

function hex12(n) {
  return n.toString(16).padStart(12, '0').slice(-12);
}
function makeItems(n, priority = 'main', offset = 0) {
  return Array.from({ length: n }, (_, i) => ({
    id: hex12(0xabc000 + offset + i * 7919),
    label: `Item ${offset + i}`,
    kind: 'shortcut',
    source: priority === 'main' ? 'desktop' : 'startMenu',
    priority,
    launchTarget: `C:\\x\\${offset + i}.lnk`,
    iconUrl: null,
  }));
}

function minSameRingDistance(stars) {
  let min = Infinity;
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      if (stars[i].ring !== stars[j].ring) continue;
      const a = starLocal(stars[i]);
      const b = starLocal(stars[j]);
      min = Math.min(min, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    }
  }
  return min;
}

describe('layoutStars', () => {
  it('returns one entry per item with the right shape', () => {
    const items = makeItems(3);
    const out = layoutStars(items);
    expect(out).toHaveLength(3);
    for (const s of out) {
      expect(typeof s.id).toBe('string');
      for (const k of ['ring', 'radius', 'angle', 'height', 'size']) expect(Number.isFinite(s[k])).toBe(true);
    }
    expect(new Set(out.map(s => s.id))).toEqual(new Set(items.map(i => i.id)));
  });

  it('handles zero items', () => {
    expect(layoutStars([])).toEqual([]);
  });

  for (const n of [0, 1, 25, 60]) {
    it(`keeps stars in a ring at least 0.9 apart for ${n} main items`, () => {
      const stars = layoutStars(makeItems(n));
      expect(stars).toHaveLength(n);
      if (n > 1) expect(minSameRingDistance(stars)).toBeGreaterThanOrEqual(0.9);
    });
  }

  it('fills rings 1 and 2 with 14 + 11 for 25 main items', () => {
    const stars = layoutStars(makeItems(25));
    expect(stars.filter(s => s.ring === 1)).toHaveLength(14);
    expect(stars.filter(s => s.ring === 2)).toHaveLength(11);
  });

  it('uses ring 3 and beyond for 60 main items', () => {
    const stars = layoutStars(makeItems(60));
    expect(stars.filter(s => s.ring === 1)).toHaveLength(14);
    expect(stars.filter(s => s.ring === 2)).toHaveLength(14);
    expect(stars.filter(s => s.ring >= 3)).toHaveLength(32);
  });

  it('never puts outer items in rings 1-3, and caps outer rings at 40', () => {
    const stars = layoutStars([...makeItems(25), ...makeItems(95, 'outer', 1000)]);
    const outer = stars.filter(s => s.size < 1);
    expect(outer).toHaveLength(95);
    for (const s of outer) expect(s.ring).toBeGreaterThanOrEqual(4);
    const perRing = {};
    for (const s of outer) perRing[s.ring] = (perRing[s.ring] || 0) + 1;
    for (const c of Object.values(perRing)) expect(c).toBeLessThanOrEqual(40);
    expect(minSameRingDistance(stars)).toBeGreaterThanOrEqual(0.9);
  });

  it('uses the plan radii and sizes', () => {
    expect(RING_RADII.slice(0, 3)).toEqual([3.2, 4.6, 5.9]);
    expect(ringRadius(4)).toBeCloseTo(7.5);
    expect(ringRadius(5)).toBeCloseTo(8.6);
    const stars = layoutStars([...makeItems(2), ...makeItems(2, 'outer', 50)]);
    expect(stars.filter(s => s.size === 1)).toHaveLength(2);
    expect(stars.filter(s => s.size === 0.45)).toHaveLength(2);
    for (const s of stars) expect(Math.abs(s.radius - ringRadius(s.ring))).toBeLessThan(0.3);
  });

  it('is deterministic for the same items and seed', () => {
    const a = layoutStars(mockItems, { seed: 7 });
    const b = layoutStars([...mockItems].reverse(), { seed: 7 });
    const byId = (arr) => Object.fromEntries(arr.map(s => [s.id, s]));
    expect(byId(b)).toEqual(byId(a));
  });

  it('keeps every existing item in its ring and angle when one item is added', () => {
    const items = makeItems(24);
    const before = layoutStars(items);
    // an id that sorts before everything else, so a naive sort would shift the rest
    const added = { ...items[0], id: '000000000001', label: 'New', launchTarget: 'C:\\new.lnk' };
    const after = layoutStars([added, ...items], { prev: before });
    const prevById = Object.fromEntries(before.map(s => [s.id, s]));
    for (const s of after) {
      if (s.id === added.id) continue;
      expect(s.ring).toBe(prevById[s.id].ring);
      expect(s.angle).toBe(prevById[s.id].angle);
    }
    expect(after.find(s => s.id === added.id)).toBeTruthy();
    expect(minSameRingDistance(after)).toBeGreaterThanOrEqual(0.9);
  });

  it('frees slots of removed items for new ones', () => {
    const items = makeItems(28);
    const before = layoutStars(items);
    const swapped = [...items.slice(1), { ...items[0], id: 'ffffffffff01' }];
    const after = layoutStars(swapped, { prev: before });
    expect(after.filter(s => s.ring <= 2)).toHaveLength(28);
    expect(minSameRingDistance(after)).toBeGreaterThanOrEqual(0.9);
  });
});
