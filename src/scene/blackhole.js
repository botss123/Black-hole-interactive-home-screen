// The black hole: shadow, gold accretion disc and photon ring, drawn as one camera-facing
// quad whose fragment shader traces bent light rays (Schwarzschild-like) through a bounding
// sphere. That gives the real lensed look: the far side of the disc arches over the top of
// the shadow and a thin secondary image wraps under it. The cost is bounded by the quad's
// small screen area, so it renders at native resolution.

import * as THREE from 'three';

/** Visual units of the hole, in world units. */
export const BH = {
  rs: 0.265,          // Schwarzschild radius
  discIn: 2.7,        // disc inner edge, in rs
  discOut: 7.0,       // disc outer edge, in rs
  bound: 9.0,         // tracing sphere radius, in rs
};
/** Apparent shadow radius (critical impact parameter), world units. */
export const SHADOW_RADIUS = BH.rs * 2.598;

const vertex = /* glsl */ `
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uQuad;
varying vec3 vRay;
void main() {
  vec3 world = (position.x * uRight + position.y * uUp) * uQuad;
  vRay = world - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const fragment = /* glsl */ `
precision highp float;
uniform float uRs;
uniform float uIn;
uniform float uOut;
uniform float uBound;
uniform float uTime;
uniform float uFlash;
uniform float uGlow;
uniform float uSteps;
varying vec3 vRay;

const float BC = 2.598076; // critical impact parameter, rs

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i + vec3(0,0,0)), hash13(i + vec3(1,0,0)), f.x),
                 mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
                 mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return s;
}

// gas texture at radius r, angle phi (streaks stretched along the orbit), sheared by flow
float streaks(float r, float phi, float t) {
  float lr = log(r);
  phi += lr * 2.2;                               // slight spiral
  float omega = 1.6 * pow(r / uIn, -1.5);       // Keplerian-ish angular speed
  float T = 9.0;
  float p1 = fract(t / T), p2 = fract(t / T + 0.5);
  float w = abs(2.0 * p1 - 1.0);
  float a1 = phi + omega * p1 * T * 0.35;
  float a2 = phi + omega * p2 * T * 0.35 + 1.7;
  float n1 = fbm(vec3(cos(a1) * 1.6, sin(a1) * 1.6, lr * 9.0));
  float n2 = fbm(vec3(cos(a2) * 1.6 + 3.0, sin(a2) * 1.6, lr * 9.0 + 5.0));
  return mix(n1, n2, w);
}

// emission and opacity of the disc where a ray crosses it
vec4 discSample(vec3 q, vec3 dir) {
  float r = length(q.xz);
  if (r < uIn * 0.92 || r > uOut) return vec4(0.0);
  float x = clamp((r - uIn) / (uOut - uIn), 0.0, 1.0);
  float inner = smoothstep(uIn * 0.92, uIn * 1.06, r);
  float outer = 1.0 - smoothstep(0.55, 1.0, x);
  float prof = inner * outer * pow(1.0 - x, 0.9);
  // a hot, crisp inner rim (the ring's bright edge)
  float rim = exp(-pow((r - uIn * 1.1) / 0.28, 2.0));

  float phi = atan(q.z, q.x);
  float n = streaks(r, phi, uTime);
  // gas: long streaks along the orbit, with a few darker lanes
  float lanes = 0.35 + 1.25 * n * n * 1.6;
  lanes *= 0.9 + 0.18 * sin(r * 3.1 + n * 6.0);

  // Doppler beaming: gas orbits so the left side (from the camera) comes towards us
  vec3 tang = normalize(vec3(q.z, 0.0, -q.x));
  float beta = 0.7 * sqrt(0.5 / r);
  float cosT = dot(tang, -normalize(dir));
  float D = sqrt(1.0 - beta * beta) / (1.0 - beta * cosT);
  float grav = sqrt(max(0.0, 1.0 - 1.0 / r));
  float boost = pow(D, 3.2) * grav;

  vec3 hot = vec3(1.0, 0.80, 0.50);       // ~#f3d79c-ish after the curve
  vec3 gold = vec3(0.70, 0.36, 0.09);     // ~#d4a056
  vec3 ember = vec3(0.36, 0.13, 0.03);
  vec3 col = mix(hot, gold, smoothstep(0.0, 0.35, x));
  col = mix(col, ember, smoothstep(0.35, 1.0, x));
  // receding side deeper and redder, approaching side hotter
  col = mix(col, ember, clamp((1.0 - D) * 1.2, 0.0, 0.55));
  col = mix(col, hot, clamp((D - 1.0) * 0.8, 0.0, 0.6));

  float I = prof * lanes * boost + rim * 0.9 * boost;
  vec3 em = col * I * 1.35;
  float alpha = clamp(prof * (0.45 + 0.55 * n) * 1.5, 0.0, 0.92);
  return vec4(em, alpha);
}

void main() {
  vec3 ro = cameraPosition / uRs;
  vec3 rd = normalize(vRay);
  float b = dot(ro, rd);
  float c = dot(ro, ro) - uBound * uBound;
  float disc = b * b - c;
  if (disc <= 0.0) discard;
  float t0 = -b - sqrt(disc);
  vec3 p = ro + rd * max(t0, 0.0);
  vec3 v = rd;
  vec3 L = cross(p, v);
  float h2 = dot(L, L);
  float imp = sqrt(h2);                      // impact parameter, conserved

  vec3 col = vec3(0.0);
  float alpha = 0.0;
  bool captured = false;
  float minR = 1e9;

  vec3 acc = -1.5 * h2 * p / pow(dot(p, p), 2.5);
  for (int i = 0; i < 96; i++) {
    if (float(i) >= uSteps) break;
    float r = length(p);
    minR = min(minR, r);
    if (r < 1.02) { captured = true; break; }
    if (r > uBound + 0.05 && dot(p, v) > 0.0) break;
    float dt = clamp(0.11 * r, 0.04, 1.2);
    // velocity Verlet
    vec3 pn = p + v * dt + 0.5 * acc * dt * dt;
    vec3 an = -1.5 * h2 * pn / pow(dot(pn, pn), 2.5);
    vec3 vn = v + 0.5 * (acc + an) * dt;
    if (p.y * pn.y < 0.0) {
      float f = p.y / (p.y - pn.y);
      vec3 q = mix(p, pn, f);
      vec4 d = discSample(q, mix(v, vn, f));
      col += (1.0 - alpha) * d.rgb;
      alpha += (1.0 - alpha) * d.a;
      if (alpha > 0.985) break;
    }
    p = pn; v = vn; acc = an;
  }

  // the shadow: rays inside the critical impact parameter fall in (exact for Schwarzschild)
  float aa = max(fwidth(imp), 1e-3);
  float shadow = 1.0 - smoothstep(BC - aa, BC + aa, imp);
  if (captured) shadow = 1.0;
  alpha += (1.0 - alpha) * shadow;

  // photon ring: light that skimmed the photon sphere, thin and bright
  float pr = max(0.0, imp - BC);
  float w = max(aa * 1.2, 0.035);
  vec3 ringCol = vec3(1.0, 0.80, 0.52);
  col += ringCol * (exp(-pow(pr / w, 2.0)) * (0.75 + 4.0 * uFlash) + exp(-pr / 0.3) * 0.08 * (1.0 + 3.0 * uFlash)) * (1.0 - shadow);
  // faint warm corona around the hole
  col += vec3(0.55, 0.32, 0.12) * exp(-max(imp - BC, 0.0) / 2.2) * 0.10 * uGlow * (1.0 - shadow);

  // fade the quad edge to nothing
  float edge = 1.0 - smoothstep(uBound * 0.80, uBound * 0.98, imp);
  col *= edge;
  alpha *= edge;

  if (alpha < 0.002 && dot(col, col) < 1e-6) discard;
  gl_FragColor = vec4(col, alpha);
  // only the opaque part hides dust behind the hole
  gl_FragDepth = alpha > 0.5 ? gl_FragCoord.z : 1.0;
}
`;

export function createBlackHole() {
  const uniforms = {
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uQuad: { value: BH.bound * BH.rs * 1.15 },
    uRs: { value: BH.rs },
    uIn: { value: BH.discIn },
    uOut: { value: BH.discOut },
    uBound: { value: BH.bound },
    uTime: { value: 0 },
    uFlash: { value: 0 },
    uGlow: { value: 1 },
    uSteps: { value: 72 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthTest: true,
    depthFunc: THREE.AlwaysDepth, // depth writes need the test enabled
    depthWrite: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  const tmp = new THREE.Vector3();
  return {
    mesh,
    uniforms,
    /** Face the camera and size the quad to cover the tracing sphere's silhouette. */
    update(camera, time) {
      camera.matrixWorld.extractBasis(uniforms.uRight.value, uniforms.uUp.value, tmp);
      const R = BH.bound * BH.rs;
      const d = camera.position.length();
      uniforms.uQuad.value = (R * d) / Math.sqrt(Math.max(d * d - R * R, 1e-3)) * 1.02;
      uniforms.uTime.value = time;
    },
  };
}
