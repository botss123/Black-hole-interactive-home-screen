'use strict';
// Reads the Desktop, the Public Desktop and the Start-menu app list, and turns
// them into Items. Every OS access is injected so tests can pass fakes.

const path = require('node:path');
const { classify } = require('./classify');

const winPath = path.win32;

const SKIP_NAMES = new Set(['desktop.ini', 'thumbs.db']);

// UTF-8 so names like "Sekiro™" survive; -Compress keeps the JSON on one line.
const START_APPS_SCRIPT =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
  'Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress';

const RECYCLE_BIN = {
  name: 'Recycle Bin', kind: 'recycleBin', launchTarget: 'shell:RecycleBinFolder', source: 'system',
};

/**
 * Parse JSON from PowerShell output that may include warning or noise lines.
 * Always returns an array (ConvertTo-Json gives a bare object for one result).
 * @param {string} text
 * @returns {any[]}
 */
function parseJsonOutput(text) {
  const asArray = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
  const s = String(text || '').trim();
  if (!s) return [];
  try { return asArray(JSON.parse(s)); } catch { /* fall through */ }
  for (const line of s.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('[') && !t.startsWith('{')) continue;
    try { return asArray(JSON.parse(t)); } catch { /* next */ }
  }
  const start = s.search(/[[{]/);
  const end = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
  if (start >= 0 && end > start) {
    try { return asArray(JSON.parse(s.slice(start, end + 1))); } catch { /* give up */ }
  }
  return [];
}

async function readFolder(dir, source, { readdir, stat, isHidden, log }) {
  let names;
  try {
    names = await readdir(dir);
  } catch (e) {
    log(`discover: cannot read ${source} folder ${dir}: ${e.message}`);
    return [];
  }
  const out = [];
  for (const name of names) {
    if (SKIP_NAMES.has(name.toLowerCase()) || name.startsWith('.') || name.startsWith('~$')) continue;
    const full = (dir.includes('\\') ? winPath : path.posix).join(dir, name);
    try {
      if (isHidden && (await isHidden(full))) continue;
      const st = await stat(full);
      out.push({ name, path: full, isDirectory: st.isDirectory(), source });
    } catch (e) {
      // A broken entry (e.g. OneDrive placeholder in a bad state) still shows as a file star.
      log(`discover: stat failed for ${full}: ${e.message}`);
      out.push({ name, path: full, isDirectory: false, source });
    }
  }
  return out;
}

async function readStartApps(runPowerShell, log) {
  try {
    const text = await runPowerShell(START_APPS_SCRIPT);
    return parseJsonOutput(text)
      .filter((a) => a && typeof a.Name === 'string' && typeof a.AppID === 'string' && a.AppID)
      .map((a) => ({ name: a.Name, appId: a.AppID, source: 'startMenu' }));
  } catch (e) {
    log(`discover: Get-StartApps failed: ${e.message}`);
    return [];
  }
}

/**
 * @param {{readdir: Function, stat: Function, runPowerShell: (script: string) => Promise<string>,
 *   paths: {desktop: string, publicDesktop: string}, isHidden?: (p: string) => Promise<boolean>|boolean,
 *   log?: (msg: string) => void}} deps
 * @returns {Promise<import('../../shared/contract.js').Item[]>}
 */
async function discover({ readdir, stat, runPowerShell, paths, isHidden, log = () => {} }) {
  const ctx = { readdir, stat, isHidden, log };
  const [desktop, pub, startApps] = await Promise.all([
    readFolder(paths.desktop, 'desktop', ctx),
    paths.publicDesktop ? readFolder(paths.publicDesktop, 'publicDesktop', ctx) : [],
    readStartApps(runPowerShell, log),
  ]);
  const items = classify([...desktop, ...pub, RECYCLE_BIN, ...startApps]);
  log(`discover: ${desktop.length} desktop, ${pub.length} public, ${startApps.length} start apps -> ${items.length} items`);
  return items;
}

/**
 * Watch both desktop folders (debounced) and refresh Start apps periodically.
 * @returns {() => void} stop
 */
function watchItems(onChange, {
  debounceMs = 800, startAppsMs = 10 * 60 * 1000, paths, watch = require('node:fs').watch, log = () => {},
} = {}) {
  let timer = null;
  const fire = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; onChange(); }, debounceMs);
  };
  const watchers = [];
  for (const dir of [paths.desktop, paths.publicDesktop].filter(Boolean)) {
    try {
      const w = watch(dir, () => fire());
      if (w && typeof w.on === 'function') w.on('error', (e) => log(`watch: ${dir}: ${e.message}`));
      watchers.push(w);
    } catch (e) {
      log(`watch: cannot watch ${dir}: ${e.message}`);
    }
  }
  const interval = setInterval(() => onChange(), startAppsMs);
  return () => {
    clearTimeout(timer);
    clearInterval(interval);
    for (const w of watchers) { try { w.close(); } catch { /* ignore */ } }
  };
}

module.exports = { discover, watchItems, parseJsonOutput, START_APPS_SCRIPT, RECYCLE_BIN };
