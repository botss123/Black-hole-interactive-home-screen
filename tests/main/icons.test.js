import { describe, it, expect, vi } from 'vitest';
import { getIcons, parsingNameFor, buildIconCommand } from '../../src/main/items/icons.js';

const cacheDir = 'C:\\cache\\icons';
const item = (id, launchTarget, kind = 'shortcut') =>
  ({ id, label: id, kind, source: 'desktop', priority: 'main', launchTarget, iconUrl: null });

function fakeFiles(files) {
  // files: { path: mtimeMs }
  return {
    files,
    stat: async (p) => {
      if (!(p in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { mtimeMs: files[p] };
    },
    writeFile: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {}),
  };
}

describe('getIcons', () => {
  it('runs the helper once for uncached items and returns urls for the written PNGs', async () => {
    const fs = fakeFiles({
      'C:\\D\\a.lnk': 100,
      'C:\\D\\b.lnk': 100,
      [cacheDir + '\\bbbbbbbbbbbb.png']: 200, // newer than target: cached
    });
    const runPowerShell = vi.fn(async () => {
      fs.files[cacheDir + '\\aaaaaaaaaaaa.png'] = 300;
      fs.files[cacheDir + '\\cccccccccccc.png'] = 300;
      return '{"id":"aaaaaaaaaaaa","ok":true}\n{"id":"cccccccccccc","ok":true}';
    });
    const items = [
      item('aaaaaaaaaaaa', 'C:\\D\\a.lnk'),
      item('bbbbbbbbbbbb', 'C:\\D\\b.lnk'),
      item('cccccccccccc', 'shell:RecycleBinFolder', 'recycleBin'),
    ];
    const icons = await getIcons(items, {
      cacheDir, runPowerShell, scriptPath: 'C:\\app\\icon-helper.ps1', ...fs,
      toUrl: (p, m) => `icon:${p}?v=${m}`,
    });
    expect(runPowerShell).toHaveBeenCalledTimes(1);
    const request = JSON.parse(fs.writeFile.mock.calls[0][1]);
    expect(request.map((r) => r.id)).toEqual(['aaaaaaaaaaaa', 'cccccccccccc']);
    expect(request[1].target).toBe('::{645FF040-5081-101B-9F08-00AA002F954E}');
    expect(request[0].out).toBe(cacheDir + '\\aaaaaaaaaaaa.png');
    expect(icons.get('aaaaaaaaaaaa')).toBe(`icon:${cacheDir}\\aaaaaaaaaaaa.png?v=300`);
    expect(icons.get('bbbbbbbbbbbb')).toBe(`icon:${cacheDir}\\bbbbbbbbbbbb.png?v=200`);
    expect(icons.get('cccccccccccc')).toBe(`icon:${cacheDir}\\cccccccccccc.png?v=300`);
  });

  it('regenerates a cached icon older than its target, and skips missing targets', async () => {
    const fs = fakeFiles({ 'C:\\D\\a.lnk': 500, [cacheDir + '\\aaaaaaaaaaaa.png']: 200 });
    const runPowerShell = vi.fn(async () => '');
    const icons = await getIcons(
      [item('aaaaaaaaaaaa', 'C:\\D\\a.lnk'), item('dddddddddddd', 'C:\\D\\gone.lnk')],
      { cacheDir, runPowerShell, scriptPath: 'x.ps1', ...fs, toUrl: (p) => p },
    );
    const request = JSON.parse(fs.writeFile.mock.calls[0][1]);
    expect(request.map((r) => r.id)).toEqual(['aaaaaaaaaaaa']);
    // the stale icon is still better than none
    expect(icons.get('aaaaaaaaaaaa')).toBe(cacheDir + '\\aaaaaaaaaaaa.png');
    expect(icons.has('dddddddddddd')).toBe(false);
  });

  it('does not run PowerShell when everything is cached, and survives a helper failure', async () => {
    const fs = fakeFiles({ 'C:\\D\\a.lnk': 1, [cacheDir + '\\aaaaaaaaaaaa.png']: 2 });
    const runPowerShell = vi.fn(async () => { throw new Error('boom'); });
    let icons = await getIcons([item('aaaaaaaaaaaa', 'C:\\D\\a.lnk')], { cacheDir, runPowerShell, scriptPath: 'x', ...fs, toUrl: (p) => p });
    expect(runPowerShell).not.toHaveBeenCalled();
    expect(icons.size).toBe(1);
    const log = vi.fn();
    icons = await getIcons([item('eeeeeeeeeeee', 'shell:AppsFolder\\X!App', 'storeApp')], { cacheDir, runPowerShell, scriptPath: 'x', ...fs, toUrl: (p) => p, log });
    expect(icons.size).toBe(0);
    expect(log).toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('maps the Recycle Bin to its CLSID and keeps other targets', () => {
    expect(parsingNameFor(item('a', 'shell:RecycleBinFolder', 'recycleBin'))).toBe('::{645FF040-5081-101B-9F08-00AA002F954E}');
    expect(parsingNameFor(item('a', 'shell:AppsFolder\\X!App', 'storeApp'))).toBe('shell:AppsFolder\\X!App');
  });
  it('quotes paths for PowerShell', () => {
    expect(buildIconCommand("C:\\it's\\icon-helper.ps1", 'C:\\c\\req.json'))
      .toBe("& 'C:\\it''s\\icon-helper.ps1' -ListPath 'C:\\c\\req.json'");
  });
});
