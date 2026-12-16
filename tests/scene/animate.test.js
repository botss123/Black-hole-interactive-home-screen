import { describe, it, expect } from 'vitest';
import { introAt, arriveAt, launchAt, LAUNCH_FIRE_AT } from '../../src/scene/animate.js';

describe('introAt', () => {
  it('starts packed and ends spread at 2.2 s', () => {
    expect(introAt(0).spread).toBe(0);
    expect(introAt(2.2).spread).toBe(1);
    expect(introAt(5).spread).toBe(1);
  });
  it('is monotonic', () => {
    let prev = -1;
    for (let t = 0; t <= 2.5; t += 0.01) {
      const s = introAt(t).spread;
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
  it('has a flare that is bright early and gone at the end', () => {
    expect(introAt(0.1).flare).toBeGreaterThan(0.5);
    expect(introAt(2.2).flare).toBe(0);
    for (let t = 0; t <= 2.5; t += 0.05) {
      expect(introAt(t).flare).toBeGreaterThanOrEqual(0);
      expect(introAt(t).flare).toBeLessThanOrEqual(1);
    }
  });
  it('clamps negative time', () => {
    expect(introAt(-1).spread).toBe(0);
  });
});

describe('arriveAt', () => {
  it('starts at 0.85, ends at 1 after 1.2 s, monotonic', () => {
    expect(arriveAt(0).spread).toBeCloseTo(0.85);
    expect(arriveAt(1.2).spread).toBe(1);
    let prev = 0;
    for (let t = 0; t <= 1.5; t += 0.01) {
      const s = arriveAt(t).spread;
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
  it('glows during the arrival and not after', () => {
    expect(arriveAt(0.2).glow).toBeGreaterThan(0.3);
    expect(arriveAt(1.2).glow).toBe(0);
  });
});

describe('launchAt', () => {
  it('fires at 0.3 s', () => {
    expect(LAUNCH_FIRE_AT).toBe(0.3);
  });
  it('has the pull, flash, settle, done phases', () => {
    expect(launchAt(0).phase).toBe('pull');
    expect(launchAt(0.5).phase).toBe('pull');
    expect(launchAt(0.6).phase).toBe('flash');
    expect(launchAt(0.79).phase).toBe('flash');
    expect(launchAt(1.0).phase).toBe('settle');
    expect(launchAt(2).phase).toBe('done');
  });
  it('pull goes 0 -> 1 over the pull phase and stays 1', () => {
    expect(launchAt(0).pull).toBe(0);
    expect(launchAt(0.55).pull).toBe(1);
    expect(launchAt(1.0).pull).toBe(1);
    let prev = -1;
    for (let t = 0; t <= 0.55; t += 0.01) {
      expect(launchAt(t).pull).toBeGreaterThanOrEqual(prev);
      prev = launchAt(t).pull;
    }
  });
  it('flash peaks in the flash phase and is 0 outside it', () => {
    expect(launchAt(0.3).flash).toBe(0);
    expect(launchAt(0.62).flash).toBeGreaterThan(0.8);
    expect(launchAt(2).flash).toBe(0);
  });
});
