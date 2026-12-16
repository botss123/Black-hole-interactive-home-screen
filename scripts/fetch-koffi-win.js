// Puts koffi's Windows x64 binary (@koromix/koffi-win32-x64) into node_modules without
// touching anything else, so the Windows build can be packaged on Linux. npm refuses to
// install it normally on Linux (os/cpu mismatch), and `npm install --os=win32` would
// re-resolve the whole tree. On Windows a normal `npm install` already has it: no-op.
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'node_modules', 'koffi', 'package.json')).version;
const name = '@koromix/koffi-win32-x64';
const dest = path.join(root, 'node_modules', '@koromix', 'koffi-win32-x64');
const binary = path.join(dest, 'win32_x64', 'koffi.node');

function installedVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

if (fs.existsSync(binary) && installedVersion() === version) {
  console.log(`${name}@${version} already present`);
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koffi-win-'));
try {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const out = execFileSync(npm, ['pack', `${name}@${version}`, '--pack-destination', tmp, '--silent'], {
    encoding: 'utf8', shell: process.platform === 'win32',
  }).trim().split(/\r?\n/).pop();
  const tgz = path.join(tmp, out);
  execFileSync('tar', ['-xzf', tgz, '-C', tmp]);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(path.join(tmp, 'package'), dest, { recursive: true });
  if (!fs.existsSync(binary)) throw new Error(`${binary} missing after extracting ${out}`);
  console.log(`installed ${name}@${version} -> ${path.relative(root, binary)}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
