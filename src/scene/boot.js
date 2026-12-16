// Entry point: pick the bridge (Electron preload or the browser mock) and start the scene.

import { Scene } from './scene.js';

const bridge = window.desktop ?? (await import('./mock-bridge.js')).createMockBridge();

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('scene');
const labels = document.getElementById('labels');
const scene = new Scene(canvas, labels, { debug: { bloom: params.get('bloom') !== '0' } });

// heading: "YOUR DESKTOP / Where to today?" with counts; off with ?heading=0 or onHeading(false)
const heading = document.getElementById('heading');
const headingAllowed = params.get('heading') !== '0';
let headingWanted = true;
const updateHeading = () => {
  const show = headingAllowed && headingWanted;
  heading.hidden = !show;
  const u = Math.min(2.2, Math.max(1, window.innerHeight / 1080));
  heading.style.setProperty('--hu', String(u));
  requestAnimationFrame(() => {
    heading.classList.toggle('on', show);
    const r = heading.getBoundingClientRect();
    scene.labels.setObstacles(show ? [{ x: r.left - 12, y: r.top - 12, w: r.width + 24, h: r.height + 24 }] : []);
  });
};
bridge.onHeading?.((show) => { headingWanted = !!show; updateHeading(); });

bridge.onItems((items) => {
  scene.setItems(items);
  document.getElementById('count-main').textContent = String(items.filter((i) => i.priority === 'main').length);
  document.getElementById('count-outer').textContent = String(items.filter((i) => i.priority !== 'main').length);
  updateHeading();
});
bridge.onMode((m) => scene.setMode(m));
bridge.onPointer((e) => scene.pointer(e));
bridge.onArrive(() => scene.arrive());
bridge.onIconsHidden((hidden) => scene.setIconsHidden(hidden));
bridge.onFocusItem((id) => scene.focusItem(id));
// Electron only: battery saver frame cap (fps, or null to uncap)
window.desktopExtras?.onFrameCap?.((fps) => scene.setFrameCap(fps));
if (params.get('fps')) scene.setFrameCap(Number(params.get('fps')));
scene.on('launch', (id) => bridge.launch(id));
scene.on('ready', () => bridge.sceneReady());

let resizeQueued = false;
const onResize = () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => { resizeQueued = false; scene.resize(); updateHeading(); });
};
window.addEventListener('resize', onResize);
// display scale changes (moving between 125 % / 150 % screens) also change devicePixelRatio
const watchDpr = () => {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { onResize(); watchDpr(); }, { once: true });
};
watchDpr();

// for the screenshot script and debugging
window.__scene = scene;
window.__bridge = bridge;
