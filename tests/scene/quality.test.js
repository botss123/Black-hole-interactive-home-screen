import { describe, it, expect } from 'vitest';
import { createQualityController } from '../../src/scene/quality.js';

const run = (q, ms, n) => { let r; for (let i = 0; i < n; i++) r = q.sample(ms); return r; };

describe('createQualityController', () => {
  it('starts at 0.6', () => {
    const q = createQualityController({ targetMs: 16.7 });
    expect(q.sample(10).effectsScale).toBe(0.6);
  });

  it('drops 0.1 after 30 consecutive slow frames', () => {
    const q = createQualityController({ targetMs: 16.7 });
    expect(run(q, 30, 29).effectsScale).toBe(0.6);
    expect(q.sample(30).effectsScale).toBe(0.5);
  });

  it('one fast frame in a slow run resets the count', () => {
    const q = createQualityController({ targetMs: 16.7 });
    run(q, 30, 29);
    q.sample(10);
    expect(run(q, 30, 29).effectsScale).toBe(0.6);
    expect(q.sample(30).effectsScale).toBe(0.5);
  });

  it('never goes below 0.35', () => {
    const q = createQualityController({ targetMs: 16.7 });
    expect(run(q, 100, 30 * 20).effectsScale).toBe(0.35);
  });

  it('rises 0.05 after 240 consecutive fast frames and never above 1.0', () => {
    const q = createQualityController({ targetMs: 16.7 });
    expect(run(q, 5, 239).effectsScale).toBe(0.6);
    expect(q.sample(5).effectsScale).toBe(0.65);
    expect(run(q, 5, 240 * 20).effectsScale).toBe(1.0);
  });

  it('frames in the comfortable band change nothing', () => {
    const q = createQualityController({ targetMs: 16.7 });
    expect(run(q, 16, 1000).effectsScale).toBe(0.6);
  });
});
