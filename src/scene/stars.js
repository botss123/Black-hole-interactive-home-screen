// Item stars: one instanced draw. Each instance is a screen-aligned quad sized in device
// pixels (so cores and the thin 4-spike cross flares stay crisp at any resolution), drawn
// additively on top of everything. Positions are computed on the CPU each frame (a few dozen
// to a few hundred stars) because the same positions drive labels and picking.

import * as THREE from 'three';

const vertex = /* glsl */ `
uniform vec2 uViewport;      // device px
uniform float uPixelRatio;
uniform float uUnit;
attribute vec3 iPos;
attribute vec4 iLook;        // size, brightness, tint (0 white, 1 blue, 2 violet), flare
attribute vec4 iState;       // hover 0..1, red 0..1, alpha, gold 0..1
varying vec2 vPx;            // offset from the star centre, device px
varying float vHalf;
varying vec4 vLook;
varying vec4 vState;
void main() {
  vec4 clip = projectionMatrix * viewMatrix * vec4(iPos, 1.0);
  float size = iLook.x * (1.0 + 0.25 * iState.x);
  float flare = iLook.w * (1.0 + 0.6 * iState.x);
  // half-extent of the quad: long enough for the spikes
  float hx = (42.0 * size * flare + 6.0) * uUnit * uPixelRatio;
  vHalf = hx;
  vPx = position.xy * hx;
  clip.xy += position.xy * hx * 2.0 / uViewport * clip.w;
  gl_Position = clip;
  vLook = vec4(size, iLook.y, iLook.z, flare);
  vState = iState;
}
`;

const fragment = /* glsl */ `
uniform float uPixelRatio;
uniform float uUnit;
uniform float uTime;
varying vec2 vPx;
varying float vHalf;
varying vec4 vLook;
varying vec4 vState;
void main() {
  float u = uUnit * uPixelRatio;         // device px per CSS px at the reference size
  float size = vLook.x;
  vec2 p = vPx / u;                      // in reference px
  float r = length(p);
  float hover = vState.x;
  float bright = vLook.y * (1.0 + 0.7 * hover);

  // core and halo
  float rc = 1.9 * size + 0.4;
  float core = exp(-(r * r) / (rc * rc));
  float rEdge = vHalf / u;                          // quad half-extent, reference px
  float win = 1.0 - smoothstep(0.25 * rEdge, 0.6 * rEdge, r);
  float halo = (exp(-r / (4.5 * size + 0.8)) * 0.2 + exp(-r / (11.0 * size + 1.0)) * 0.035) * win;

  // four thin spikes, width in device px so they stay one crisp line at any DPR
  float L = 40.0 * size * vLook.w;
  float wpx = max(0.55, 0.42 * uPixelRatio) / u;   // in reference px
  float wx = wpx * (1.0 + 0.8 * size);
  vec2 a = abs(p);
  float sx = exp(-(a.y * a.y) / (wx * wx)) * pow(max(0.0, 1.0 - a.x / L), 2.6);
  float sy = exp(-(a.x * a.x) / (wx * wx)) * pow(max(0.0, 1.0 - a.y / (L * 1.08)), 2.6);
  float spikes = (sx + sy) * 0.75;

  vec3 white = vec3(1.0, 0.98, 0.95);
  vec3 tint = vLook.z > 1.5 ? vec3(0.78, 0.70, 1.0) : (vLook.z > 0.5 ? vec3(0.66, 0.76, 1.0) : white);
  vec3 col = mix(tint, white, core * 0.85);
  col = mix(col, vec3(1.0, 0.72, 0.38), vState.w);          // turning gold while pulled in
  col = mix(col, vec3(1.0, 0.18, 0.12), vState.y);          // launch failed
  float I = (core * 2.6 + halo + spikes) * bright;
  I *= vState.z;
  if (I < 0.002) discard;
  gl_FragColor = vec4(col * I, 0.0);
}
`;

export function createStarSystem(shared) {
  const base = new THREE.PlaneGeometry(2, 2);
  const uniforms = {
    uViewport: { value: new THREE.Vector2(1, 1) },
    uPixelRatio: shared.uPixelRatio,
    uUnit: shared.uUnit,
    uTime: shared.uTime,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });

  let capacity = 0;
  let geometry = null;
  let mesh = null;
  const group = new THREE.Group();

  function ensure(n) {
    if (n <= capacity && mesh) return;
    capacity = Math.max(64, Math.ceil(n * 1.5));
    if (mesh) { group.remove(mesh); geometry.dispose(); }
    geometry = new THREE.InstancedBufferGeometry();
    geometry.index = base.index;
    geometry.setAttribute('position', base.getAttribute('position'));
    const mk = (k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * k), k);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geometry.setAttribute('iPos', mk(3));
    geometry.setAttribute('iLook', mk(4));
    geometry.setAttribute('iState', mk(4));
    geometry.instanceCount = 0;
    mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    group.add(mesh);
  }
  ensure(64);

  return {
    object: group,
    uniforms,
    /**
     * @param {Array<{pos: THREE.Vector3, size:number, bright:number, tint:number, flare:number,
     *                 hover:number, red:number, alpha:number, gold:number}>} list
     */
    write(list) {
      ensure(list.length);
      const P = geometry.getAttribute('iPos');
      const Lk = geometry.getAttribute('iLook');
      const S = geometry.getAttribute('iState');
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        P.array[i * 3] = s.pos.x; P.array[i * 3 + 1] = s.pos.y; P.array[i * 3 + 2] = s.pos.z;
        Lk.array.set([s.size, s.bright, s.tint, s.flare], i * 4);
        S.array.set([s.hover, s.red, s.alpha, s.gold], i * 4);
      }
      for (const a of [P, Lk, S]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, list.length * a.itemSize);
        a.needsUpdate = true;
      }
      geometry.instanceCount = list.length;
    },
    setViewport(wDevice, hDevice) { uniforms.uViewport.value.set(wDevice, hDevice); },
  };
}
