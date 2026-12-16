// After `electron-builder --win`, checks that the packaged app has what Windows needs:
// both native binaries unpacked from the asar, the icon helper, and the scene.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const res = path.join(__dirname, '..', 'dist', 'win-unpacked', 'resources');
const unpacked = path.join(res, 'app.asar.unpacked');
const required = [
  path.join(unpacked, 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64', 'koffi.node'),
  path.join(unpacked, 'node_modules', 'uiohook-napi', 'prebuilds', 'win32-x64', 'uiohook-napi.node'),
  path.join(unpacked, 'src', 'main', 'items', 'icon-helper.ps1'),
  path.join(res, 'app.asar'),
  path.join(res, 'three', 'examples', 'jsm', 'postprocessing', 'UnrealBloomPass.js'),
];
// Files that must be inside app.asar (three.module.js imports ./three.core.js).
const inAsar = [
  '/node_modules/three/build/three.module.js',
  '/node_modules/three/build/three.core.js',
  '/src/scene/index.html',
  '/src/shared/contract.js',
  '/src/shared/package.json',
  '/src/main/main.js',
  '/node_modules/node-gyp-build/index.js',
];
let ok = true;
for (const f of required) {
  const there = fs.existsSync(f);
  console.log(`${there ? 'ok     ' : 'MISSING'} ${path.relative(path.join(__dirname, '..'), f)}`);
  ok &&= there;
}
try {
  const listed = new Set(require('@electron/asar').listPackage(path.join(res, 'app.asar')).map((f) => f.replace(/\\/g, '/')));
  for (const f of inAsar) {
    const there = listed.has(f);
    console.log(`${there ? 'ok     ' : 'MISSING'} app.asar${f}`);
    ok &&= there;
  }
} catch (e) {
  console.log(`could not list app.asar: ${e.message}`);
  ok = false;
}
// PE check: a Windows DLL starts with "MZ"
for (const f of required.slice(0, 2)) {
  if (fs.existsSync(f) && fs.readFileSync(f).subarray(0, 2).toString() !== 'MZ') {
    console.log(`NOT A WINDOWS BINARY ${f}`);
    ok = false;
  }
}
const zips = fs.existsSync(path.join(__dirname, '..', 'dist'))
  ? fs.readdirSync(path.join(__dirname, '..', 'dist')).filter((f) => f.endsWith('.zip')) : [];
console.log(zips.length ? `zip: dist/${zips.join(', dist/')}` : 'MISSING dist/*.zip');
if (!ok || !zips.length) process.exit(1);
