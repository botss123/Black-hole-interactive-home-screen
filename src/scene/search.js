// "Jump to anything": a pure filter plus the small search panel used by src/search/search.html.
// No three.js here, so the search window stays tiny.

import { glyphSvg } from './labels.js';

const words = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Loose typo-tolerant match: needle's letters in order, each within MAX_GAP of the last. */
const MAX_GAP = 4;
function isSubsequence(needle, hay) {
  if (!needle) return false;
  const tryFrom = (start) => {
    let last = start;
    for (let i = 1; i < needle.length; i++) {
      let found = -1;
      for (let j = last + 1; j <= Math.min(hay.length - 1, last + MAX_GAP); j++) {
        if (hay[j] === needle[i]) { found = j; break; }
      }
      if (found < 0) return false;
      last = found;
    }
    return true;
  };
  for (let s = 0; s < hay.length; s++) if (hay[s] === needle[0] && tryFrom(s)) return true;
  return false;
}

/**
 * Case-insensitive search. Prefix matches of any word come first, then substring matches,
 * then subsequence matches; `main` items before `outer` within each group; otherwise stable.
 * @param {import('../shared/contract.js').Item[]} items
 * @param {string} query
 * @param {number} [limit=8]
 */
export function filterItems(items, query, limit = 8) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const compactQ = q.replace(/\s+/g, '');
  const scored = [];
  items.forEach((item, index) => {
    const label = String(item.label).toLowerCase();
    const ws = words(label);
    let group = -1;
    if (label.startsWith(q) || tokens.every((t) => ws.some((w) => w.startsWith(t)))) group = 0;
    else if (label.includes(q) || tokens.every((t) => label.includes(t))) group = 1;
    else if (isSubsequence(compactQ, label.replace(/\s+/g, ''))) group = 2;
    if (group < 0) return;
    scored.push({ item, group, main: item.priority === 'main' ? 0 : 1, index });
  });
  scored.sort((a, b) => a.group - b.group || a.main - b.main || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.item);
}

const KIND = { shortcut: 'App', url: 'Game / link', file: 'File', folder: 'Folder', storeApp: 'App', recycleBin: 'System' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Mount the search panel.
 * @param {HTMLElement} root
 * @param {{items(): Promise<object[]>, focus(id: string): void, launch(id: string): void, close(): void}} bridge
 */
export function mountSearch(root, bridge) {
  root.innerHTML = `
    <div class="sp-bar">
      <svg class="sp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input class="sp-input" type="text" placeholder="Jump to anything" spellcheck="false" autocomplete="off" aria-label="Jump to anything">
      <kbd class="sp-kbd">Esc</kbd>
    </div>
    <ul class="sp-results" role="listbox"></ul>
    <div class="sp-hint"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>`;
  const input = root.querySelector('.sp-input');
  const list = root.querySelector('.sp-results');
  let all = [];
  let results = [];
  let sel = 0;

  const render = () => {
    list.innerHTML = results.map((it, i) => `
      <li class="sp-item${i === sel ? ' sel' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}">
        <span class="sp-ico">${it.iconUrl ? `<img alt="" src="${esc(it.iconUrl)}">` : glyphSvg(it.kind)}</span>
        <span class="sp-name">${esc(it.label)}</span>
        <span class="sp-kind">${it.priority === 'main' ? 'Desktop' : KIND[it.kind] || 'App'}</span>
      </li>`).join('');
    root.classList.toggle('has-results', results.length > 0);
    root.classList.toggle('no-match', input.value.trim() !== '' && results.length === 0);
  };
  const select = (i) => {
    if (!results.length) return;
    sel = (i + results.length) % results.length;
    render();
    bridge.focus(results[sel].id);
  };
  const open = (i) => {
    const it = results[i];
    if (!it) return;
    bridge.launch(it.id);
    bridge.close();
  };

  input.addEventListener('input', () => {
    results = filterItems(all, input.value);
    sel = 0;
    render();
    if (results.length) bridge.focus(results[0].id);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); open(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); bridge.close(); }
  });
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('.sp-item');
    if (li) { e.preventDefault(); open(Number(li.dataset.i)); }
  });

  const refresh = async () => { all = await bridge.items(); results = filterItems(all, input.value); render(); };
  refresh();
  input.focus();
  return {
    /** Call when the window is shown again: fresh items, empty query, focused input. */
    reset() { input.value = ''; results = []; sel = 0; render(); refresh(); input.focus(); },
  };
}
