// Entry point: pick the bridge (Electron preload or the browser mock) and start the scene.

import { Scene } from './scene.js';

const bridge = window.desktop ?? (await import('./mock-bridge.js')).createMockBridge();

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('scene');
const labels = document.getElementById('labels');
const scene = new Scene(canvas, labels, { debug: { bloom: params.get('bloom') !== '0' } });

bridge.onItems((items) => scene.setItems(items));
bridge.onMode((m) => scene.setMode(m));
bridge.onPointer((e) => scene.pointer(e));
bridge.onArrive(() => scene.arrive());
bridge.onIconsHidden((hidden) => scene.setIconsHidden(hidden));
bridge.onFocusItem((id) => scene.focusItem(id));
scene.on('launch', (id) => bridge.launch(id));
scene.on('ready', () => bridge.sceneReady());

let resizeQueued = false;
const onResize = () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => { resizeQueued = false; scene.resize(); });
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
