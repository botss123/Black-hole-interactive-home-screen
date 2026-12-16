import { describe, it, expect } from 'vitest';
import { pickStar } from '../../src/scene/picking.js';

describe('pickStar', () => {
  const stars = [
    { id: 'a', x: 100, y: 100, r: 10 },
    { id: 'b', x: 200, y: 100, r: 10 },
  ];

  it('returns null 40 px away from everything', () => {
    expect(pickStar({ x: 100, y: 140 }, stars)).toBeNull();
    expect(pickStar({ x: 150, y: 140 }, stars)).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(pickStar({ x: 0, y: 0 }, [])).toBeNull();
  });

  it('returns the nearer of two stars', () => {
    expect(pickStar({ x: 110, y: 100 }, stars)).toBe('a');
    expect(pickStar({ x: 185, y: 105 }, stars)).toBe('b');
  });

  it('prefers the larger star on a tie', () => {
    const tie = [
      { id: 'small', x: 100, y: 100, r: 6 },
      { id: 'big', x: 120, y: 100, r: 14 },
    ];
    expect(pickStar({ x: 110, y: 100 }, tie)).toBe('big');
    expect(pickStar({ x: 110, y: 100 }, [...tie].reverse())).toBe('big');
  });

  it('uses the star radius when it is larger than maxDist', () => {
    const big = [{ id: 'huge', x: 0, y: 0, r: 50 }];
    expect(pickStar({ x: 45, y: 0 }, big)).toBe('huge');
    expect(pickStar({ x: 45, y: 0 }, big, 28)).toBe('huge');
    expect(pickStar({ x: 55, y: 0 }, big)).toBeNull();
  });

  it('respects a custom maxDist', () => {
    expect(pickStar({ x: 100, y: 112 }, stars, 8)).toBeNull();
    expect(pickStar({ x: 100, y: 112 }, stars, 14)).toBe('a');
  });
});
