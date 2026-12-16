'use strict';
// Tiny file logger: <userData>/logs/main.log (rotated to main.old.log at 2 MB).
// Before init() it only writes to the console, so modules can log at require time.

const fs = require('node:fs');
const path = require('node:path');

let file = null;

function init(dir, { maxBytes = 2 * 1024 * 1024 } = {}) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'main.log');
    try {
      if (fs.statSync(file).size > maxBytes) fs.renameSync(file, path.join(dir, 'main.old.log'));
    } catch { /* no log yet */ }
  } catch (e) {
    file = null;
    console.error('log: cannot init', e);
  }
  return file;
}

function format(args) {
  return args.map((a) => {
    if (typeof a === 'string') return a;
    if (a instanceof Error) return a.stack || a.message;
    if (typeof a === 'bigint') return '0x' + a.toString(16);
    try { return JSON.stringify(a, (k, v) => (typeof v === 'bigint' ? '0x' + v.toString(16) : v)); } catch { return String(a); }
  }).join(' ');
}

function log(...args) {
  const line = `[${new Date().toISOString()}] ${format(args)}`;
  if (process.env.REVISELAB_LOG_CONSOLE !== '0') console.log(line);
  if (file) {
    try { fs.appendFileSync(file, line + '\n'); } catch { /* disk full etc.: ignore */ }
  }
}

log.init = init;
log.file = () => file;
log.format = format;
module.exports = log;
