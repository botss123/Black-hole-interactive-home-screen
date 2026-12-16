import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveAppPath, mimeFor, createAppProtocolHandler, APP_ORIGIN, iconUrlFor } from '../../src/main/protocol.js';

const root = path.join(os.tmpdir(), 'rl-root');
const iconDir = path.join(os.tmpdir(), 'rl-icons');

describe('resolveAppPath', () => {
  it('maps app://bundle/<path> to the app root, so /node_modules/three/... absolute paths work', () => {
    expect(APP_ORIGIN).toBe('app://bundle');
    expect(resolveAppPath('app://bundle/src/scene/index.html', { root, iconDir })).toBe(path.join(root, 'src/scene/index.html'));
    expect(resolveAppPath('app://bundle/node_modules/three/build/three.module.js?x=1', { root, iconDir }))
      .toBe(path.join(root, 'node_modules/three/build/three.module.js'));
    expect(resolveAppPath('app://bundle/src/scene/My%20File.js', { root, iconDir })).toBe(path.join(root, 'src/scene/My File.js'));
  });
  it('maps /__icons/<id>.png to the icon cache', () => {
    expect(resolveAppPath('app://bundle/__icons/abcdef012345.png?v=12', { root, iconDir })).toBe(path.join(iconDir, 'abcdef012345.png'));
    // URL parsing folds "..", so this is just /secret.png under the root, never the cache's parent
    expect(resolveAppPath('app://bundle/__icons/../secret.png', { root, iconDir })).toBe(path.join(root, 'secret.png'));
    expect(resolveAppPath('app://bundle/__icons/x.js', { root, iconDir })).toBeNull();
  });
  it('refuses path traversal, other hosts and other schemes', () => {
    const safe = (r) => r === null || (r.startsWith(root + path.sep));
    expect(safe(resolveAppPath('app://bundle/../../etc/passwd', { root, iconDir }))).toBe(true);
    expect(safe(resolveAppPath('app://bundle/src/%2e%2e/%2e%2e/%2e%2e/etc/passwd', { root, iconDir }))).toBe(true);
    expect(safe(resolveAppPath('app://bundle/src/%252e%252e/%252e%252e/etc/passwd', { root, iconDir }))).toBe(true);
    expect(resolveAppPath('app://bundle/src/..%5c..%5c..%5cWindows', { root, iconDir })).toBeNull();
    expect(resolveAppPath('app://evil/src/scene/index.html', { root, iconDir })).toBeNull();
    expect(resolveAppPath('file:///etc/passwd', { root, iconDir })).toBeNull();
    expect(resolveAppPath('not a url', { root, iconDir })).toBeNull();
  });
  it('serves aliased prefixes from another folder (three/examples, which electron-builder drops from the asar)', () => {
    const resDir = path.resolve(os.tmpdir(), 'res', 'three', 'examples');
    const aliases = [{ prefix: '/node_modules/three/examples/', dir: resDir }];
    expect(resolveAppPath('app://bundle/node_modules/three/examples/jsm/postprocessing/UnrealBloomPass.js', { root, iconDir, aliases }))
      .toBe(path.join(resDir, 'jsm/postprocessing/UnrealBloomPass.js'));
    expect(resolveAppPath('app://bundle/node_modules/three/build/three.module.js', { root, iconDir, aliases }))
      .toBe(path.join(root, 'node_modules/three/build/three.module.js'));
  });
  it('builds icon urls', () => {
    expect(iconUrlFor('C:\\cache\\icons\\abcdef012345.png', 1234.6)).toBe('app://bundle/__icons/abcdef012345.png?v=1235');
  });
});

describe('mimeFor', () => {
  it('gives module scripts a JavaScript type whatever the Windows registry says', () => {
    expect(mimeFor('a.js')).toBe('text/javascript; charset=utf-8');
    expect(mimeFor('a.mjs')).toBe('text/javascript; charset=utf-8');
    expect(mimeFor('a.html')).toBe('text/html; charset=utf-8');
    expect(mimeFor('a.png')).toBe('image/png');
    expect(mimeFor('a.unknown')).toBe('application/octet-stream');
  });
});

describe('createAppProtocolHandler', () => {
  it('serves files with the right type and 404s the rest', async () => {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'export const a = 1;');
    const handle = createAppProtocolHandler({ root, iconDir });
    const ok = await handle({ url: 'app://bundle/src/a.js' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await ok.text()).toBe('export const a = 1;');
    expect((await handle({ url: 'app://bundle/src/missing.js' })).status).toBe(404);
    expect((await handle({ url: 'app://bundle/../x' })).status).toBe(404);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
