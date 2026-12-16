import { describe, it, expect, vi } from 'vitest';
import { buildTrayMenu } from '../../src/main/tray.js';

const state = { paused: false, showHeading: true, iconsHidden: false, startWithWindows: true, batterySaver: true };
const actions = () => ({
  togglePause: vi.fn(), refreshItems: vi.fn(), setShowHeading: vi.fn(), setIconsHidden: vi.fn(),
  setStartWithWindows: vi.fn(), setBatterySaver: vi.fn(), quit: vi.fn(),
});

describe('buildTrayMenu', () => {
  it('has the spec entries in order', () => {
    const labels = buildTrayMenu(state, actions()).filter((i) => i.type !== 'separator').map((i) => i.label);
    expect(labels).toEqual(['Pause', 'Refresh items', 'Show heading', 'Hide Windows desktop icons', 'Start with Windows', 'Battery saver (30 fps on battery)', 'Quit']);
    expect(buildTrayMenu({ ...state, paused: true }, actions())[0].label).toBe('Resume');
  });
  it('checkboxes reflect state and clicks call the actions with the new value', () => {
    const a = actions();
    const menu = buildTrayMenu(state, a);
    const by = (l) => menu.find((i) => i.label && i.label.startsWith(l));
    expect(by('Show heading')).toMatchObject({ type: 'checkbox', checked: true });
    expect(by('Hide Windows')).toMatchObject({ type: 'checkbox', checked: false });
    by('Pause').click();
    by('Refresh').click();
    by('Show heading').click({ checked: false });
    by('Hide Windows').click({ checked: true });
    by('Start with').click({ checked: false });
    by('Battery').click({ checked: false });
    by('Quit').click();
    expect(a.togglePause).toHaveBeenCalled();
    expect(a.refreshItems).toHaveBeenCalled();
    expect(a.setShowHeading).toHaveBeenCalledWith(false);
    expect(a.setIconsHidden).toHaveBeenCalledWith(true);
    expect(a.setStartWithWindows).toHaveBeenCalledWith(false);
    expect(a.setBatterySaver).toHaveBeenCalledWith(false);
    expect(a.quit).toHaveBeenCalled();
  });
});
