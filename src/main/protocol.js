'use strict';
// app://bundle/<path> serves files from the app root, so the scene's import map
// (/node_modules/three/...) resolves exactly as it does under `npm run scene`.
// app://bundle/__icons/<id>.png serves the icon cache (Chromium blocks file:// images on app:// pages).

const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'bundle';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const ICON_PREFIX = '/__icons/';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.glsl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// Explicit types: Windows' registry can map .js to text/plain, which breaks module scripts.
const mimeFor = (file) => MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';

const inside = (dir, p) => {
  const rel = path.relative(dir, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** @returns {string|null} absolute file path, or null if the URL is not ours or escapes its folder. */
function resolveAppPath(url, { root, iconDir, aliases = [] }) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== `${APP_SCHEME}:` || u.host !== APP_HOST) return null;
  let pathname;
  try { pathname = decodeURIComponent(u.pathname); } catch { return null; }
  if (pathname.includes('\0') || pathname.includes('\\')) return null;

  if (pathname.startsWith(ICON_PREFIX)) {
    const name = pathname.slice(ICON_PREFIX.length);
    if (!/^[0-9a-f]{12}\.png$/.test(name)) return null;
    return path.join(iconDir, name);
  }
  for (const a of aliases) {
    if (!pathname.startsWith(a.prefix)) continue;
    const ap = path.resolve(a.dir, '.' + pathname.slice(a.prefix.length - 1));
    return inside(path.resolve(a.dir), ap) ? ap : null;
  }
  const p = path.resolve(root, '.' + pathname);
  return inside(path.resolve(root), p) ? p : null;
}

const iconUrlFor = (file, mtimeMs) => `${APP_ORIGIN}${ICON_PREFIX}${path.win32.basename(file)}?v=${Math.round(mtimeMs)}`;

/** Handler for protocol.handle('app', ...). Works for files inside app.asar (Electron's fs reads them). */
function createAppProtocolHandler({ root, iconDir, aliases = [], readFile = fs.promises.readFile, log = () => {} }) {
  return async (request) => {
    const file = resolveAppPath(request.url, { root, iconDir, aliases });
    if (!file) {
      log(`protocol: refused ${request.url}`);
      return new Response('Not found', { status: 404 });
    }
    try {
      const body = await readFile(file);
      return new Response(body, { status: 200, headers: { 'content-type': mimeFor(file), 'cache-control': 'no-cache' } });
    } catch (e) {
      if (!request.url.includes('favicon')) log(`protocol: ${request.url}: ${e.code || e.message}`);
      return new Response('Not found', { status: 404 });
    }
  };
}

module.exports = { APP_SCHEME, APP_HOST, APP_ORIGIN, resolveAppPath, mimeFor, createAppProtocolHandler, iconUrlFor };
