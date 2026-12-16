import { describe, it, expect } from 'vitest';
import { validateItem, MODES } from '../../src/shared/contract.js';
import { mockItems } from '../../src/scene/mock-items.js';

describe('contract', () => {
  it('accepts a mock item', () => {
    expect(validateItem(mockItems[0]).ok).toBe(true);
  });
  it('rejects a missing launchTarget', () => {
    const { launchTarget, ...rest } = mockItems[0];
    const r = validateItem(rest);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('launchTarget');
  });
  it('rejects an unknown kind', () => {
    expect(validateItem({ ...mockItems[0], kind: 'exe' }).ok).toBe(false);
  });
  it('every mock item validates', () => {
    for (const i of mockItems) expect(validateItem(i)).toEqual({ ok: true });
  });
  it('has the 25 desktop items as main stars', () => {
    expect(mockItems.filter(i => i.priority === 'main').length).toBe(25);
  });
  it('ids are unique', () => {
    expect(new Set(mockItems.map(i => i.id)).size).toBe(mockItems.length);
  });
  it('exports the three modes', () => {
    expect(MODES).toEqual(['full', 'idle', 'paused']);
  });
});
