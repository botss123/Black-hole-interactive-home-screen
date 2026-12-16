import { describe, it, expect } from 'vitest';
import { toCss } from '../../src/scene/scene.js';

describe('toCss', () => {
  it('converts physical pixels to CSS pixels by the scale factor', () => {
    expect(toCss({ x: 300, y: 150 }, 1.5)).toEqual({ x: 200, y: 100 });
  });
  it('is the identity at 100 %', () => {
    expect(toCss({ x: 37, y: 12 }, 1)).toEqual({ x: 37, y: 12 });
  });
  it('handles 125 %', () => {
    expect(toCss({ x: 250, y: 125 }, 1.25)).toEqual({ x: 200, y: 100 });
  });
  it('treats a missing or invalid scale factor as 1', () => {
    expect(toCss({ x: 10, y: 20 }, 0)).toEqual({ x: 10, y: 20 });
    expect(toCss({ x: 10, y: 20 }, undefined)).toEqual({ x: 10, y: 20 });
  });
});
