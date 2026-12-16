'use strict';
// 256 px icons for items, extracted by icon-helper.ps1 (shell image factory) and cached as
// <cacheDir>/<id>.png. Only targets whose icon is missing or older than the target are re-extracted.

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { parseJsonOutput } = require('./discover');

const winPath = path.win32;
const RECYCLE_BIN_CLSID = '::{645FF040-5081-101B-9F08-00AA002F954E}';

/** The name SHCreateItemFromParsingName understands for this item. */
function parsingNameFor(item) {
  if (item.kind === 'recycleBin') return RECYCLE_BIN_CLSID;
  return item.launchTarget;
}

const isShellTarget = (t) => /^(shell:|::)/i.test(t);
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

function buildIconCommand(scriptPath, listPath) {
  return `& ${psQuote(scriptPath)} -ListPath ${psQuote(listPath)}`;
}

const defaultToUrl = (p, mtimeMs) => `${pathToFileURL(p).href}?v=${Math.round(mtimeMs)}`;

/**
 * @param {import('../../shared/contract.js').Item[]} items
 * @param {{cacheDir: string, runPowerShell: Function, scriptPath: string, stat?: Function,
 *   writeFile?: Function, mkdir?: Function, toUrl?: (file: string, mtimeMs: number) => string,
 *   log?: Function, timeoutMs?: number}} deps
 * @returns {Promise<Map<string, string>>} id -> url
 */
async function getIcons(items, {
  cacheDir, runPowerShell, scriptPath,
  stat = require('node:fs').promises.stat,
  writeFile = require('node:fs').promises.writeFile,
  mkdir = require('node:fs').promises.mkdir,
  toUrl = defaultToUrl, log = () => {}, timeoutMs = 180000,
}) {
  const tryStat = async (p) => { try { return await stat(p); } catch { return null; } };
  const outPath = (id) => winPath.join(cacheDir, `${id}.png`);

  const needed = [];
  for (const item of items) {
    const target = parsingNameFor(item);
    const cached = await tryStat(outPath(item.id));
    if (isShellTarget(target)) {
      if (!cached) needed.push({ id: item.id, target, out: outPath(item.id) });
      continue;
    }
    const st = await tryStat(target);
    if (!st) continue; // target is gone: no icon (the scene shows a type glyph)
    if (!cached || cached.mtimeMs < st.mtimeMs) needed.push({ id: item.id, target, out: outPath(item.id) });
  }

  if (needed.length) {
    try {
      await mkdir(cacheDir, { recursive: true });
      const listPath = winPath.join(cacheDir, 'request.json');
      await writeFile(listPath, JSON.stringify(needed), 'utf8');
      const text = await runPowerShell(buildIconCommand(scriptPath, listPath), { timeoutMs });
      const results = parseJsonLines(text);
      const failed = results.filter((r) => r && r.ok === false);
      log(`icons: requested ${needed.length}, helper reported ${results.length - failed.length} ok, ${failed.length} failed`);
      for (const f of failed.slice(0, 20)) log(`icons: ${f.id} ${f.target || ''}: ${f.error}`);
    } catch (e) {
      log(`icons: helper failed: ${e.message}`);
    }
  }

  const icons = new Map();
  for (const item of items) {
    const p = outPath(item.id);
    const st = await tryStat(p);
    if (st) icons.set(item.id, toUrl(p, st.mtimeMs));
  }
  return icons;
}

function parseJsonLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('{')) out.push(...parseJsonOutput(t));
  }
  return out;
}

module.exports = { getIcons, parsingNameFor, buildIconCommand, RECYCLE_BIN_CLSID };
