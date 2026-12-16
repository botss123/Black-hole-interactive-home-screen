'use strict';
// Opens an item the way a double-click on the desktop would.

/**
 * @param {import('../shared/contract.js').Item|undefined} item
 * @param {{shell: {openPath: (p: string) => Promise<string>}, spawn: Function,
 *   exists: (p: string) => Promise<boolean>|boolean, log?: Function}} deps
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
async function launchItem(item, { shell, spawn, exists, log = () => {} }) {
  if (!item || typeof item.launchTarget !== 'string' || !item.launchTarget) return { ok: false, error: 'unknown item' };
  const target = item.launchTarget;
  try {
    if (/^shell:/i.test(target)) {
      const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: false });
      if (child && typeof child.on === 'function') child.on('error', (e) => log(`launch: explorer.exe ${target}: ${e.message}`));
      if (child && typeof child.unref === 'function') child.unref();
      log(`launch: explorer.exe ${target}`);
      return { ok: true };
    }
    if (!(await exists(target))) {
      log(`launch: missing ${target}`);
      return { ok: false, error: 'missing' };
    }
    const error = await shell.openPath(target);
    log(`launch: openPath ${target} -> ${error || 'ok'}`);
    return error ? { ok: false, error } : { ok: true };
  } catch (e) {
    log(`launch: ${target} threw ${e.message}`);
    return { ok: false, error: e.message || String(e) };
  }
}

module.exports = { launchItem };
