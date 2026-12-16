import { describe, it, expect, vi } from 'vitest';
import { validateItem } from '../../src/shared/contract.js';
import { discover, parseJsonOutput, START_APPS_SCRIPT, watchItems } from '../../src/main/items/discover.js';

const D = 'C:\\Users\\me\\OneDrive\\Desktop';
const P = 'C:\\Users\\Public\\Desktop';

function fakeFs(tree) {
  return {
    readdir: async (dir) => {
      if (!(dir in tree)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return Object.keys(tree[dir]);
    },
    stat: async (p) => {
      const i = p.lastIndexOf('\\');
      const entry = tree[p.slice(0, i)]?.[p.slice(i + 1)];
      if (!entry) throw new Error('ENOENT');
      return { isDirectory: () => entry === 'dir' };
    },
  };
}

const tree = {
  [D]: { 'Steam.lnk': 'file', 'steamapps': 'dir', 'desktop.ini': 'file' },
  [P]: { 'Razer Cortex.lnk': 'file', 'desktop.ini': 'file' },
};

const psOk = async () => [
  'WARNING: some noise from a profile',
  JSON.stringify([
    { Name: 'Calculator', AppID: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' },
    { Name: 'Photos', AppID: 'Microsoft.Windows.Photos_8wekyb3d8bbwe!App' },
  ]),
].join('\r\n');

describe('discover', () => {
  it('returns desktop, public desktop, Recycle Bin and Start apps', async () => {
    const items = await discover({ ...fakeFs(tree), runPowerShell: psOk, paths: { desktop: D, publicDesktop: P } });
    const by = (s) => items.filter((i) => i.source === s);
    expect(by('desktop').map((i) => i.label).sort()).toEqual(['Steam', 'steamapps']);
    expect(by('desktop').find((i) => i.label === 'steamapps').kind).toBe('folder');
    expect(by('publicDesktop').map((i) => i.label)).toEqual(['Razer Cortex']);
    expect(by('system')).toMatchObject([{ label: 'Recycle Bin', kind: 'recycleBin', launchTarget: 'shell:RecycleBinFolder' }]);
    expect(by('startMenu').map((i) => i.launchTarget)).toEqual([
      'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
      'shell:AppsFolder\\Microsoft.Windows.Photos_8wekyb3d8bbwe!App',
    ]);
    expect(items).toHaveLength(6);
    for (const i of items) expect(validateItem(i)).toEqual({ ok: true });
  });

  it('still returns the desktop items when PowerShell fails', async () => {
    const log = vi.fn();
    const items = await discover({
      ...fakeFs(tree), runPowerShell: async () => { throw new Error('powershell missing'); },
      paths: { desktop: D, publicDesktop: P }, log,
    });
    expect(items).toHaveLength(4);
    expect(log).toHaveBeenCalled();
  });

  it('skips hidden files and survives a missing public desktop', async () => {
    const items = await discover({
      ...fakeFs({ [D]: { 'a.txt': 'file', '.hidden': 'file', '~$doc.docx': 'file', 'secret.txt': 'file' } }),
      isHidden: async (p) => p.endsWith('secret.txt'),
      runPowerShell: async () => '',
      paths: { desktop: D, publicDesktop: 'C:\\nope' },
    });
    expect(items.map((i) => i.label)).toEqual(['a', 'Recycle Bin']);
  });

  it('asks PowerShell for UTF-8 JSON from Get-StartApps', () => {
    expect(START_APPS_SCRIPT).toMatch(/Get-StartApps/);
    expect(START_APPS_SCRIPT).toMatch(/ConvertTo-Json/);
    expect(START_APPS_SCRIPT).toMatch(/UTF8/);
  });
});

describe('parseJsonOutput', () => {
  it('handles a single object, an array, noise lines and garbage', () => {
    expect(parseJsonOutput('{"Name":"A","AppID":"a"}')).toEqual([{ Name: 'A', AppID: 'a' }]);
    expect(parseJsonOutput('noise\n[{"Name":"A"}]\n')).toEqual([{ Name: 'A' }]);
    expect(parseJsonOutput('[\n  {"Name":"A"},\n  {"Name":"B"}\n]')).toHaveLength(2);
    expect(parseJsonOutput('not json at all')).toEqual([]);
    expect(parseJsonOutput('')).toEqual([]);
  });
});

describe('watchItems', () => {
  it('debounces folder changes and refreshes Start apps every 10 minutes', () => {
    vi.useFakeTimers();
    try {
      const handlers = [];
      const watch = vi.fn((dir, cb) => { handlers.push(cb); return { close: vi.fn() }; });
      const onChange = vi.fn();
      const stop = watchItems(onChange, { debounceMs: 800, paths: { desktop: D, publicDesktop: P }, watch });
      expect(watch).toHaveBeenCalledTimes(2);
      handlers[0]('rename', 'a.lnk');
      handlers[1]('change', 'b.lnk');
      vi.advanceTimersByTime(799);
      expect(onChange).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(10 * 60 * 1000);
      expect(onChange).toHaveBeenCalledTimes(2);
      stop();
      vi.advanceTimersByTime(30 * 60 * 1000);
      expect(onChange).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps going when a folder cannot be watched', () => {
    const watch = vi.fn((dir) => { if (dir === P) throw new Error('ENOENT'); return { close() {} }; });
    const stop = watchItems(() => {}, { paths: { desktop: D, publicDesktop: P }, watch });
    expect(typeof stop).toBe('function');
    stop();
  });
});
