// Shared contract between the scene (src/scene) and the Windows shell (src/main).
// Plain ES module with no dependencies, so both sides can import it.

/**
 * @typedef {Object} Item
 * @property {string} id            12 hex chars, stable for the same launchTarget
 * @property {string} label         name shown under the star
 * @property {'shortcut'|'url'|'file'|'folder'|'storeApp'|'recycleBin'} kind
 * @property {'desktop'|'publicDesktop'|'startMenu'|'system'} source
 * @property {'main'|'outer'} priority  main = desktop items, outer = other apps
 * @property {string} launchTarget  path, shell: URI, or shell:AppsFolder\<AppID>
 * @property {string|null} iconUrl  file:// or data: URL of a 256 px icon, or null
 */

export const KINDS = ['shortcut', 'url', 'file', 'folder', 'storeApp', 'recycleBin'];
export const SOURCES = ['desktop', 'publicDesktop', 'startMenu', 'system'];
export const PRIORITIES = ['main', 'outer'];
export const MODES = ['full', 'idle', 'paused'];

/**
 * The bridge the scene talks to, exposed as window.desktop (Electron preload)
 * or created by src/scene/mock-bridge.js in a plain browser.
 *
 * onItems(cb: (items: Item[]) => void)
 * onPointer(cb: (e: {type:'move'|'down'|'up'|'wheel', x:number, y:number,
 *                    button:0|1|2, deltaY:number}) => void)   x/y: CSS px in the window
 * onMode(cb: (mode: 'full'|'idle'|'paused') => void)
 * onArrive(cb: () => void)                                   unlock and wake
 * onIconsHidden(cb: (hidden: boolean) => void)
 * onFocusItem(cb: (id: string) => void)                      from search
 * onHeading(cb: (show: boolean) => void)
 * launch(id: string) -> Promise<{ok: boolean, error?: string}>
 * sceneReady()                                               intro has settled
 */
export const BRIDGE_METHODS = [
  'onItems', 'onPointer', 'onMode', 'onArrive', 'onIconsHidden',
  'onFocusItem', 'onHeading', 'launch', 'sceneReady',
];

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;

/**
 * @param {unknown} x
 * @returns {{ok: true} | {ok: false, error: string}}
 */
export function validateItem(x) {
  if (!x || typeof x !== 'object') return { ok: false, error: 'item is not an object' };
  const i = /** @type {Record<string, unknown>} */ (x);
  if (typeof i.id !== 'string' || !/^[0-9a-f]{12}$/.test(i.id)) return { ok: false, error: 'id must be 12 hex chars' };
  if (!isNonEmptyString(i.label)) return { ok: false, error: 'label must be a non-empty string' };
  if (!KINDS.includes(/** @type {string} */ (i.kind))) return { ok: false, error: `kind must be one of ${KINDS.join(', ')}` };
  if (!SOURCES.includes(/** @type {string} */ (i.source))) return { ok: false, error: `source must be one of ${SOURCES.join(', ')}` };
  if (!PRIORITIES.includes(/** @type {string} */ (i.priority))) return { ok: false, error: 'priority must be main or outer' };
  if (!isNonEmptyString(i.launchTarget)) return { ok: false, error: 'launchTarget must be a non-empty string' };
  if (i.iconUrl !== null && typeof i.iconUrl !== 'string') return { ok: false, error: 'iconUrl must be a string or null' };
  return { ok: true };
}
