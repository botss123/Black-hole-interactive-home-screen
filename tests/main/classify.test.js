import { describe, it, expect } from 'vitest';
import { validateItem } from '../../src/shared/contract.js';
import { classify, itemId } from '../../src/main/items/classify.js';

const D = 'C:\\Users\\me\\OneDrive\\Desktop\\';
const P = 'C:\\Users\\Public\\Desktop\\';

describe('classify', () => {
  it('drops Start-menu noise like uninstallers but keeps the app', () => {
    const items = classify([
      { name: 'Uninstall Steam', appId: 'C:\\Program Files (x86)\\Steam\\uninstall.exe', source: 'startMenu' },
      { name: 'Steam', appId: 'Valve.Steam', source: 'startMenu' },
      { name: 'Steam Help', appId: 'Valve.Steam.Help', source: 'startMenu' },
      { name: 'Read Me', appId: 'X.ReadMe', source: 'startMenu' },
    ]);
    expect(items.map((i) => i.label)).toEqual(['Steam']);
  });

  it('dedupes a Start-menu shortcut that is also on the desktop, keeping the desktop one', () => {
    const items = classify([
      { name: 'Discord.lnk', path: D + 'Discord.lnk', source: 'desktop' },
      { name: 'Discord.lnk', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Discord.lnk', source: 'startMenu' },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].source).toBe('desktop');
    expect(items[0].label).toBe('Discord');
  });

  it('dedupes a Get-StartApps app whose name matches a desktop item (case-insensitive)', () => {
    const items = classify([
      { name: 'brave.lnk', path: D + 'brave.lnk', source: 'desktop' },
      { name: 'Brave', appId: 'Brave', source: 'startMenu' },
      { name: 'Calculator', appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', source: 'startMenu' },
    ]);
    expect(items.map((i) => i.label)).toEqual(['brave', 'Calculator']);
  });

  it('dedupes a Start app whose target is a desktop item path', () => {
    const items = classify([
      { name: 'Game.exe', path: D + 'Game.exe', source: 'desktop' },
      { name: 'Game launcher', appId: D + 'Game.exe', source: 'startMenu' },
    ]);
    expect(items).toHaveLength(1);
  });

  it('dedupes repeated Start apps', () => {
    const items = classify([
      { name: 'Zen', appId: 'Zen.A', source: 'startMenu' },
      { name: 'zen', appId: 'Zen.B', source: 'startMenu' },
    ]);
    expect(items).toHaveLength(1);
  });

  it('does not filter desktop items by the noise pattern', () => {
    const items = classify([{ name: 'Help notes.txt', path: D + 'Help notes.txt', source: 'desktop' }]);
    expect(items).toHaveLength(1);
  });

  it('derives kind from the extension, directory flag, appId or explicit kind', () => {
    const items = classify([
      { name: 'ELDEN RING.url', path: D + 'ELDEN RING.url', source: 'desktop' },
      { name: 'Steam.lnk', path: D + 'Steam.lnk', source: 'desktop' },
      { name: 'steamapps', path: D + 'steamapps', isDirectory: true, source: 'desktop' },
      { name: 'ReviseLab-notes.pdf', path: D + 'ReviseLab-notes.pdf', source: 'desktop' },
      { name: 'Razer Cortex.lnk', path: P + 'Razer Cortex.lnk', source: 'publicDesktop' },
      { name: 'Recycle Bin', kind: 'recycleBin', launchTarget: 'shell:RecycleBinFolder', source: 'system' },
      { name: 'Photos', appId: 'Microsoft.Windows.Photos_8wekyb3d8bbwe!App', source: 'startMenu' },
    ]);
    const byLabel = Object.fromEntries(items.map((i) => [i.label, i]));
    expect(byLabel['ELDEN RING'].kind).toBe('url');
    expect(byLabel['Steam'].kind).toBe('shortcut');
    expect(byLabel['steamapps'].kind).toBe('folder');
    expect(byLabel['ReviseLab-notes'].kind).toBe('file');
    expect(byLabel['Razer Cortex'].priority).toBe('main');
    expect(byLabel['Recycle Bin']).toMatchObject({ kind: 'recycleBin', priority: 'main', launchTarget: 'shell:RecycleBinFolder' });
    expect(byLabel['Photos']).toMatchObject({
      kind: 'storeApp', priority: 'outer',
      launchTarget: 'shell:AppsFolder\\Microsoft.Windows.Photos_8wekyb3d8bbwe!App',
    });
    expect(byLabel['ELDEN RING'].launchTarget).toBe(D + 'ELDEN RING.url');
  });

  it('gives stable 12-hex ids from the launch target, and every item validates', () => {
    const raw = [
      { name: 'ELDEN RING.url', path: D + 'ELDEN RING.url', source: 'desktop' },
      { name: 'Sekiro™ Shadows Die Twice.url', path: D + 'Sekiro™ Shadows Die Twice.url', source: 'desktop' },
      { name: 'Calculator', appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', source: 'startMenu' },
    ];
    const a = classify(raw);
    const b = classify([...raw].reverse());
    for (const i of a) {
      expect(i.id).toMatch(/^[0-9a-f]{12}$/);
      expect(validateItem(i)).toEqual({ ok: true });
      expect(i.iconUrl).toBeNull();
    }
    expect(a.find((i) => i.label === 'ELDEN RING').id).toBe(b.find((i) => i.label === 'ELDEN RING').id);
    expect(a[0].id).toBe(itemId(D + 'ELDEN RING.url'));
    expect(new Set(a.map((i) => i.id)).size).toBe(3);
  });

  it('puts main items before outer items and skips entries with no name', () => {
    const items = classify([
      { name: 'Calculator', appId: 'Calc', source: 'startMenu' },
      { name: '', appId: 'Nothing', source: 'startMenu' },
      { name: 'Steam.lnk', path: D + 'Steam.lnk', source: 'desktop' },
    ]);
    expect(items.map((i) => i.priority)).toEqual(['main', 'outer']);
  });
});
