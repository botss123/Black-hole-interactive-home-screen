import { describe, it, expect } from 'vitest';
import { truncateLabel, placeLabels } from '../../src/scene/labels.js';

describe('truncateLabel', () => {
  it('truncates long names to 22 characters with an ellipsis', () => {
    const t = truncateLabel('Sekiro™ Shadows Die Twice');
    expect(t).toHaveLength(22);
    expect(t.endsWith('…')).toBe(true);
    expect(t).toBe('Sekiro™ Shadows Die T…');
  });
  it("truncates Marvel's Spider-Man Remastered", () => {
    const t = truncateLabel("Marvel's Spider-Man Remastered");
    expect(t).toHaveLength(22);
    expect(t.endsWith('…')).toBe(true);
  });
  it('leaves short names unchanged', () => {
    expect(truncateLabel('Steam')).toBe('Steam');
    expect(truncateLabel('Razer Virtual Ring Lig')).toBe('Razer Virtual Ring Lig'); // exactly 22
  });
  it('honours a custom max', () => {
    expect(truncateLabel('ELDEN RING', 6)).toBe('ELDEN…');
  });
  it('does not split a surrogate pair', () => {
    const t = truncateLabel('😀'.repeat(30), 5);
    expect(Array.from(t)).toHaveLength(5);
    expect(t.endsWith('…')).toBe(true);
  });
  it('trims trailing spaces before the ellipsis', () => {
    expect(truncateLabel('Hello World Again', 7)).toBe('Hello…');
  });
});

describe('placeLabels', () => {
  const rect = (id, x, y, w = 100, h = 16, priority = 0) => ({ id, x, y, w, h, priority });
  it('shows labels that do not overlap', () => {
    const vis = placeLabels([rect('a', 0, 0), rect('b', 0, 40)]);
    expect(vis).toEqual(new Set(['a', 'b']));
  });
  it('hides the lower-priority one of two colliding labels', () => {
    const vis = placeLabels([rect('a', 0, 0, 100, 16, 1), rect('b', 50, 5, 100, 16, 5)]);
    expect(vis).toEqual(new Set(['b']));
  });
  it('never returns two overlapping labels', () => {
    const rs = Array.from({ length: 40 }, (_, i) => rect(String(i), (i * 37) % 300, (i * 13) % 120, 90, 16, i % 3));
    const vis = placeLabels(rs);
    const shown = rs.filter(r => vis.has(r.id));
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i], b = shown[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
    expect(shown.length).toBeGreaterThan(0);
  });
});
