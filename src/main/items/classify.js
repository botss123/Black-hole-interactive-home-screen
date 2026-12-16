'use strict';
// Pure: raw discovered entries -> contract Items (see src/shared/contract.js).
// Raw entry: { name, source, path?, appId?, isDirectory?, kind?, launchTarget? }

const crypto = require('node:crypto');
const path = require('node:path');

const NOISE = /uninstall|readme|read me|help|documentation|website|release notes|license/i;
const MAIN_SOURCES = new Set(['desktop', 'publicDesktop', 'system']);

function itemId(launchTarget) {
  return crypto.createHash('sha1').update(String(launchTarget)).digest('hex').slice(0, 12);
}

const stripLinkExt = (name) => name.replace(/\.(lnk|url)$/i, '');
const norm = (s) => stripLinkExt(String(s).trim()).toLowerCase();
const normTarget = (s) => String(s).trim().replace(/\//g, '\\').toLowerCase();

function kindOf(raw) {
  if (raw.kind) return raw.kind;
  if (raw.appId) return 'storeApp';
  if (raw.isDirectory) return 'folder';
  const ext = path.win32.extname(raw.path || raw.name).toLowerCase();
  if (ext === '.lnk') return 'shortcut';
  if (ext === '.url') return 'url';
  return 'file';
}

function labelOf(raw, kind) {
  const name = String(raw.name).trim();
  if (kind === 'shortcut' || kind === 'url') return stripLinkExt(name);
  if (kind === 'file') {
    // Explorer hides known extensions by default; keep the name if that would empty it.
    const ext = path.win32.extname(name);
    const base = ext ? name.slice(0, -ext.length) : name;
    return base || name;
  }
  return name;
}

function targetOf(raw, kind) {
  if (raw.launchTarget) return raw.launchTarget;
  if (kind === 'storeApp') return 'shell:AppsFolder\\' + raw.appId;
  return raw.path;
}

/**
 * @param {Array<{name: string, source: string, path?: string, appId?: string,
 *   isDirectory?: boolean, kind?: string, launchTarget?: string}>} raw
 * @returns {import('../../shared/contract.js').Item[]}
 */
function classify(raw) {
  const entries = (raw || []).filter((r) => r && typeof r.name === 'string' && r.name.trim() && (r.path || r.appId || r.launchTarget));
  const main = entries.filter((r) => MAIN_SOURCES.has(r.source));
  const outer = entries.filter((r) => !MAIN_SOURCES.has(r.source));

  const out = [];
  const ids = new Set();
  const mainNames = new Set();
  const mainTargets = new Set();

  const push = (r, priority) => {
    const kind = kindOf(r);
    const launchTarget = targetOf(r, kind);
    if (!launchTarget) return false;
    const id = itemId(launchTarget);
    if (ids.has(id)) return false;
    const label = labelOf(r, kind);
    if (!label) return false;
    ids.add(id);
    out.push({ id, label, kind, source: r.source, priority, launchTarget, iconUrl: null });
    return true;
  };

  for (const r of main) {
    if (push(r, 'main')) {
      mainNames.add(norm(r.name));
      if (r.path) mainTargets.add(normTarget(r.path));
    }
  }

  const outerNames = new Set();
  for (const r of outer) {
    const name = norm(r.name);
    if (NOISE.test(name)) continue;
    if (mainNames.has(name) || outerNames.has(name)) continue;
    if (r.appId && mainTargets.has(normTarget(r.appId))) continue;
    if (r.path && mainTargets.has(normTarget(r.path))) continue;
    if (push(r, 'outer')) outerNames.add(name);
  }
  return out;
}

module.exports = { classify, itemId, NOISE };
