import { describe, it, expect, vi } from 'vitest';
import { launchItem } from '../../src/main/launch.js';

const item = (launchTarget, kind = 'shortcut') =>
  ({ id: 'aaaaaaaaaaaa', label: 'x', kind, source: 'desktop', priority: 'main', launchTarget, iconUrl: null });

function deps({ exists = true, openPath = '' } = {}) {
  const child = { on: vi.fn(), unref: vi.fn() };
  return {
    shell: { openPath: vi.fn(async () => openPath) },
    spawn: vi.fn(() => child),
    exists: vi.fn(async () => exists),
    child,
  };
}

describe('launchItem', () => {
  it('resolves missing without opening anything when the target is gone', async () => {
    const d = deps({ exists: false });
    await expect(launchItem(item('C:\\D\\gone.lnk'), d)).resolves.toEqual({ ok: false, error: 'missing' });
    expect(d.shell.openPath).not.toHaveBeenCalled();
    expect(d.spawn).not.toHaveBeenCalled();
  });

  it('opens shell: targets through explorer.exe, detached, without an existence check', async () => {
    const d = deps();
    await expect(launchItem(item('shell:RecycleBinFolder', 'recycleBin'), d)).resolves.toEqual({ ok: true });
    expect(d.spawn).toHaveBeenCalledWith('explorer.exe', ['shell:RecycleBinFolder'], expect.objectContaining({ detached: true }));
    expect(d.child.unref).toHaveBeenCalled();
    expect(d.exists).not.toHaveBeenCalled();
    await launchItem(item('shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', 'storeApp'), d);
    expect(d.spawn).toHaveBeenLastCalledWith('explorer.exe', ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'], expect.anything());
  });

  it('opens files, folders, .lnk and .url through shell.openPath', async () => {
    const d = deps();
    for (const [t, k] of [['C:\\D\\ELDEN RING.url', 'url'], ['C:\\D\\steamapps', 'folder'], ['C:\\D\\a.pdf', 'file'], ['C:\\D\\Steam.lnk', 'shortcut']]) {
      await expect(launchItem(item(t, k), d)).resolves.toEqual({ ok: true });
      expect(d.shell.openPath).toHaveBeenLastCalledWith(t);
    }
    expect(d.spawn).not.toHaveBeenCalled();
  });

  it('turns an openPath error string into ok:false', async () => {
    const d = deps({ openPath: 'Failed' });
    await expect(launchItem(item('C:\\D\\steamapps', 'folder'), d)).resolves.toEqual({ ok: false, error: 'Failed' });
  });

  it('never throws: exceptions and a missing item become ok:false', async () => {
    const d = deps();
    d.shell.openPath.mockRejectedValueOnce(new Error('boom'));
    await expect(launchItem(item('C:\\D\\x.lnk'), d)).resolves.toEqual({ ok: false, error: 'boom' });
    d.spawn.mockImplementationOnce(() => { throw new Error('no explorer'); });
    await expect(launchItem(item('shell:RecycleBinFolder', 'recycleBin'), d)).resolves.toEqual({ ok: false, error: 'no explorer' });
    await expect(launchItem(undefined, d)).resolves.toEqual({ ok: false, error: 'unknown item' });
  });
});
