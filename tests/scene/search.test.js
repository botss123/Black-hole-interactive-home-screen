import { describe, it, expect } from 'vitest';
import { filterItems } from '../../src/scene/search.js';
import { mockItems } from '../../src/scene/mock-items.js';

const labels = (arr) => arr.map((i) => i.label);

describe('filterItems', () => {
  it("'eld' starts with ELDEN RING then ELDEN VINS", () => {
    const r = labels(filterItems(mockItems, 'eld'));
    expect(r[0]).toBe('ELDEN RING');
    expect(r[1]).toBe('ELDEN VINS');
  });
  it("'sp' includes Marvel's Spider-Man", () => {
    expect(labels(filterItems(mockItems, 'sp'))).toContain("Marvel's Spider-Man Remastered");
  });
  it("'zzz' gives nothing", () => {
    expect(filterItems(mockItems, 'zzz')).toEqual([]);
  });
  it('empty or blank query gives nothing', () => {
    expect(filterItems(mockItems, '')).toEqual([]);
    expect(filterItems(mockItems, '   ')).toEqual([]);
  });
  it('never returns more than limit', () => {
    expect(filterItems(mockItems, 'e').length).toBeLessThanOrEqual(8);
    expect(filterItems(mockItems, 'e', 3)).toHaveLength(3);
  });
  it('is case-insensitive', () => {
    expect(labels(filterItems(mockItems, 'DISCORD'))).toEqual(['Discord']);
  });
  it('ranks word-prefix matches before substring before subsequence', () => {
    const items = [
      { id: '000000000001', label: 'Xbox Game Bar', priority: 'main' },     // subsequence of "gb"? no: g..b yes
      { id: '000000000002', label: 'Debugger', priority: 'main' },           // substring "gg"? no
      { id: '000000000003', label: 'Gbox', priority: 'outer' },              // prefix "gb"
      { id: '000000000004', label: 'Rugby', priority: 'main' },              // substring "gb"
    ];
    expect(labels(filterItems(items, 'gb'))).toEqual(['Gbox', 'Rugby', 'Xbox Game Bar']);
  });
  it('puts main items before outer items within a group', () => {
    const items = [
      { id: '000000000001', label: 'Steam VR', priority: 'outer' },
      { id: '000000000002', label: 'Steam', priority: 'main' },
    ];
    expect(labels(filterItems(items, 'ste'))).toEqual(['Steam', 'Steam VR']);
  });
  it('matches multi-word queries against word prefixes', () => {
    expect(labels(filterItems(mockItems, 'god war'))[0]).toBe('God of War');
  });
});
