// Labels: crisp DOM text and icons positioned over the stars. Main stars always carry a small
// name label; hovering any star shows a card with its icon and full name. Labels that would
// collide are faded out (higher priority wins), so they never overlap. The pure helpers at the
// top are unit-tested; the DOM part only runs in the page.

/** Truncate to `max` characters (code points) with an ellipsis. */
export function truncateLabel(s, max = 22) {
  const chars = Array.from(String(s));
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, max - 1).join('').replace(/\s+$/, '') + '…';
}

/**
 * Greedy collision avoidance: highest priority first, a label is shown only if it does not
 * overlap any label already shown. `obstacles` are always-on rectangles (hover card, heading).
 * @param {Array<{id:string,x:number,y:number,w:number,h:number,priority:number}>} rects
 * @param {Array<{x:number,y:number,w:number,h:number}>} [obstacles]
 * @returns {Set<string>} ids to show
 */
export function placeLabels(rects, obstacles = []) {
  const order = rects.map((r, i) => ({ r, i })).sort((a, b) => b.r.priority - a.r.priority || a.i - b.i);
  const shown = [...obstacles];
  const vis = new Set();
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const { r } of order) {
    if (shown.some((s) => hit(r, s))) continue;
    shown.push(r);
    vis.add(r.id);
  }
  return vis;
}

const KIND_TEXT = {
  shortcut: 'App', url: 'Game / link', file: 'File', folder: 'Folder', storeApp: 'App', recycleBin: 'Recycle Bin',
};

/** Simple line glyphs, used when Windows gave no icon. */
const GLYPHS = {
  folder: '<path d="M4 9.5a2 2 0 0 1 2-2h7l2.5 2.5H26a2 2 0 0 1 2 2V23a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  file: '<path d="M9 4h10l6 6v16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M19 4v6h6"/>',
  url: '<circle cx="16" cy="16" r="11"/><path d="M5 16h22M16 5c3.5 3.5 3.5 18.5 0 22M16 5c-3.5 3.5-3.5 18.5 0 22"/>',
  shortcut: '<rect x="5" y="5" width="22" height="22" rx="6"/><path d="M12 20l8-8M13.5 12H20v6.5"/>',
  storeApp: '<path d="M7 11h18l-1.5 15h-15z"/><path d="M12 11V9a4 4 0 0 1 8 0v2"/>',
  recycleBin: '<path d="M7 9h18M13 9V6h6v3M9 9l1.5 17h11L23 9"/><path d="M14 13v9M18 13v9"/>',
};
export function glyphSvg(kind) {
  return `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[kind] || GLYPHS.file}</svg>`;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * DOM label layer.
 * @param {HTMLElement} layer
 */
export function createLabels(layer) {
  const doc = layer.ownerDocument;
  const els = new Map(); // id -> {el, w, h, visible, x, y, item}
  const card = doc.createElement('div');
  card.className = 'star-card';
  card.innerHTML = '<div class="star-card-icon"></div><div class="star-card-text"><div class="star-card-name"></div><div class="star-card-kind"></div></div>';
  layer.appendChild(card);
  const cardIcon = card.querySelector('.star-card-icon');
  const cardName = card.querySelector('.star-card-name');
  const cardKind = card.querySelector('.star-card-kind');
  let cardFor = null;
  let cardRect = null;
  let obstacles = [];

  function setItems(items) {
    const keep = new Set();
    for (const it of items) {
      if (it.priority !== 'main') continue;
      keep.add(it.id);
      let e = els.get(it.id);
      if (!e) {
        const el = doc.createElement('div');
        el.className = 'star-label';
        layer.appendChild(el);
        e = { el, w: 0, h: 0, visible: false, x: NaN, y: NaN, item: it };
        els.set(it.id, e);
      }
      e.item = it;
      const text = truncateLabel(it.label);
      if (e.el.textContent !== text) { e.el.textContent = text; e.w = 0; }
      e.el.title = it.label;
    }
    for (const [id, e] of els) if (!keep.has(id)) { e.el.remove(); els.delete(id); }
  }

  function measure(e) {
    if (!e.w) { e.w = e.el.offsetWidth || 8 * e.el.textContent.length; e.h = e.el.offsetHeight || 16; }
  }

  function showCard(item, star, view, dpr) {
    if (!item || !star) {
      if (cardFor) { card.classList.remove('on'); cardFor = null; cardRect = null; }
      return;
    }
    if (cardFor !== item.id) {
      cardFor = item.id;
      cardIcon.innerHTML = item.iconUrl
        ? `<img alt="" src="${escapeHtml(item.iconUrl)}">`
        : glyphSvg(item.kind);
      cardName.textContent = item.label;
      cardKind.textContent = KIND_TEXT[item.kind] || '';
      card.classList.add('on');
      card._w = card.offsetWidth || 220;
      card._h = card.offsetHeight || 64;
    }
    const gap = 18 + star.r;
    const right = star.x + gap + card._w < view.w - 12;
    const x = right ? star.x + gap : star.x - gap - card._w;
    const y = Math.min(view.h - card._h - 8, Math.max(8, star.y - card._h / 2));
    const rx = Math.round(x * dpr) / dpr, ry = Math.round(y * dpr) / dpr;
    card.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    cardRect = { x: rx - 6, y: ry - 6, w: card._w + 12, h: card._h + 12 };
  }

  /**
   * @param {Map<string,{x:number,y:number,r:number,alpha:number,ring:number}>} stars  on-screen positions
   * @param {{w:number,h:number}} view
   * @param {number} dpr
   * @param {string|null} hoveredId
   * @param {Map<string, object>} itemsById
   */
  function update(stars, view, dpr, hoveredId, itemsById) {
    const hov = hoveredId ? itemsById.get(hoveredId) : null;
    showCard(hov, hov ? stars.get(hoveredId) : null, view, dpr);
    const rects = [];
    for (const [id, e] of els) {
      const s = stars.get(id);
      if (!s || s.alpha < 0.35 || id === hoveredId) continue;
      measure(e);
      const x = s.x - e.w / 2;
      const y = s.y + s.r * 0.55 + 7;
      if (x < 4 || y < 4 || x + e.w > view.w - 4 || y + e.h > view.h - 4) continue;
      rects.push({ id, x, y, w: e.w, h: e.h, priority: 10 - s.ring + (s.z || 0) * 0.01 });
    }
    const obs = cardRect ? [cardRect, ...obstacles] : obstacles;
    const vis = placeLabels(rects, obs);
    for (const r of rects) {
      const e = els.get(r.id);
      const rx = Math.round(r.x * dpr) / dpr, ry = Math.round(r.y * dpr) / dpr;
      if (rx !== e.x || ry !== e.y) {
        e.el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
        e.x = rx; e.y = ry;
      }
    }
    for (const [id, e] of els) {
      const v = vis.has(id);
      if (v !== e.visible) { e.el.classList.toggle('on', v); e.visible = v; }
    }
  }

  return {
    setItems,
    update,
    /** Rectangles labels must avoid (e.g. the heading), CSS px. */
    setObstacles(list) { obstacles = list; },
    remeasure() { for (const e of els.values()) e.w = 0; card._w = 0; cardFor = null; },
  };
}
