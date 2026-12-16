// Effects: background stars, dust, orbit arcs (one draw call each), gravitational lensing of
// those points (done per vertex with the lens equation, so it costs nothing and never blurs),
// and the post chain: scene -> half-float target at native resolution, a dual-filter bloom at
// reduced resolution (effectsScale), and one composite pass (background, bloom, filmic curve,
// vignette, grain) straight to the screen.

import * as THREE from 'three';

export const PALETTE = {
  bg: 0x0b0e0c,
  gold: 0xd4a056,
  goldHi: 0xf3d79c,
};

/** Seeded PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniforms shared by every effect material (one object, updated once per frame). */
export function createSharedUniforms() {
  return {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uUnit: { value: 1 },             // UI scale: viewport height / 1080, clamped
    uLensCenter: { value: new THREE.Vector2(0, 0) },  // NDC of the hole
    uAspect: { value: 1 },
    uThetaE2: { value: 0 },          // Einstein radius squared, NDC-height units
    uLensOn: { value: 1 },
    uLensDist: { value: 28 },        // camera -> hole distance
    uRipple: { value: -1 },          // seconds since the launch ripple started, -1 = none
    uSpread: { value: 1 },           // 0 = packed at the core (intro), 1 = settled
    uSpin: { value: 0 },             // shell rotation, radians
    uEy: { value: 1 },               // vertical squash of the shells
    uShell: { value: new THREE.Matrix4() },  // shell plane -> world
  };
}

/** GLSL: bend a clip-space position around the hole (primary lensed image) plus the ripple. */
export const LENS_GLSL = /* glsl */ `
uniform vec2 uLensCenter;
uniform float uAspect;
uniform float uThetaE2;
uniform float uLensOn;
uniform float uLensDist;
uniform float uRipple;
vec4 lensClip(vec4 clip, float dist, out float magnify) {
  magnify = 1.0;
  vec2 ndc = clip.xy / clip.w;
  vec2 d = ndc - uLensCenter;
  d.x *= uAspect;
  float beta = length(d);
  float behind = clamp((dist - uLensDist) / dist, 0.0, 1.0);
  float te2 = uThetaE2 * behind * uLensOn;
  if (te2 > 0.0 && beta > 1e-5) {
    float theta = 0.5 * (beta + sqrt(beta * beta + 4.0 * te2));
    magnify = min(theta * theta / max(theta * theta - te2, 1e-4), 4.0);
    d *= theta / beta;
    beta = theta;
  }
  if (uRipple >= 0.0 && beta > 1e-5) {
    float front = uRipple * 1.35;
    float x = beta - front;
    float env = exp(-x * x / 0.006) * exp(-uRipple * 1.4);
    d *= 1.0 + 0.10 * env / max(beta, 0.15);
    magnify *= 1.0 + 1.5 * env;
  }
  d.x /= uAspect;
  clip.xy = (d + uLensCenter) * clip.w;
  return clip;
}
`;

const POINT_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a *= a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor * a, 0.0);
}
`;

const additive = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

/**
 * Distant star field: ~2500 points spread through the view cone, far behind the hole, so they
 * get lensed and show slight parallax as the camera drifts.
 */
export function createBackgroundStars(shared, { count = 2500, seed = 11, camDir, camDist }) {
  const R = rng(seed);
  const pos = new Float32Array(count * 3);
  const attr = new Float32Array(count * 4); // size, brightness, tint, phase
  const cam = camDir.clone().multiplyScalar(camDist);
  const fwd = camDir.clone().negate();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const tmp = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // uniform over a cone cap of half-angle 40 degrees, elongated horizontally
    const cosMax = Math.cos((40 * Math.PI) / 180);
    const z = 1 - R() * (1 - cosMax);
    const s = Math.sqrt(1 - z * z);
    const a = R() * Math.PI * 2;
    tmp.copy(fwd).multiplyScalar(z)
      .addScaledVector(right, Math.cos(a) * s * 1.25)
      .addScaledVector(up, Math.sin(a) * s * 0.85)
      .normalize();
    const dist = 70 + R() * 60;
    pos[i * 3] = cam.x + tmp.x * dist;
    pos[i * 3 + 1] = cam.y + tmp.y * dist;
    pos[i * 3 + 2] = cam.z + tmp.z * dist;
    const u = R();
    attr[i * 4] = 0.9 + 1.5 * Math.pow(R(), 3);          // size px
    attr[i * 4 + 1] = 0.05 + 0.75 * Math.pow(u, 7);       // brightness (most very faint)
    attr[i * 4 + 2] = R();                                 // tint
    attr[i * 4 + 3] = R() * 6.283;                         // twinkle phase
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aData', new THREE.BufferAttribute(attr, 4));
  const mat = new THREE.ShaderMaterial({
    ...additive,
    depthTest: false,
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uUnit;
      attribute vec4 aData;
      varying vec3 vColor;
      ${LENS_GLSL}
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float m;
        gl_Position = lensClip(projectionMatrix * mv, length(mv.xyz), m);
        float tw = 0.82 + 0.18 * sin(uTime * (0.6 + aData.w * 0.25) + aData.w * 3.0);
        vec3 tint = aData.z < 0.12 ? vec3(0.72, 0.78, 1.0) : (aData.z > 0.9 ? vec3(1.0, 0.86, 0.7) : vec3(0.92, 0.95, 0.92));
        vColor = tint * aData.y * tw * m;
        gl_PointSize = aData.x * uPixelRatio * uUnit * min(sqrt(m), 1.6);
      }
    `,
    fragmentShader: POINT_FRAG,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 0;
  return points;
}

/**
 * Dust: one points object. ~70 % is a soft cloud around the core in the star-shell frame (like
 * the site's particle cloud); ~30 % orbits in the disc plane, gold-tinted. Orbits run on the GPU.
 */
export function createDust(shared, { count = 3000, seed = 23 } = {}) {
  const R = rng(seed);
  const orbit = new Float32Array(count * 4); // radius, angle, z, angular speed
  const look = new Float32Array(count * 4);  // size, brightness, kind (0 cloud, 1 disc), warmth
  for (let i = 0; i < count; i++) {
    const disc = R() < 0.3;
    let r, z, speed;
    if (disc) {
      r = 1.9 + Math.pow(R(), 1.3) * 3.6;
      z = (R() - 0.5) * 0.12 * r;
      speed = 0.55 * Math.pow(r / 2, -1.5);
    } else {
      r = 0.9 + Math.pow(R(), 2.3) * 6.0;      // dense, sparkly cloud tight around the core
      z = (R() - 0.5) * 1.6;
      speed = 0.05 * Math.pow(r / 2, -0.6) * (R() < 0.5 ? 1 : 0.7);
    }
    orbit.set([r, R() * Math.PI * 2, z, speed], i * 4);
    const u = R();
    look.set([
      0.8 + 1.9 * Math.pow(R(), 2.5),
      ((disc ? 0.10 : 0.10) + 1.3 * Math.pow(u, 4)) * (r < 3.0 ? 2.4 : 1.0),
      disc ? 1 : 0,
      R(),
    ], i * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4));
  geo.setAttribute('aLook', new THREE.BufferAttribute(look, 4));
  const mat = new THREE.ShaderMaterial({
    ...additive,
    depthTest: true,
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uUnit;
      uniform float uSpread;
      uniform float uSpin;
      uniform float uEy;
      uniform mat4 uShell;
      attribute vec4 aOrbit;
      attribute vec4 aLook;
      varying vec3 vColor;
      ${LENS_GLSL}
      void main() {
        float spread = mix(0.12, 1.0, uSpread);
        vec3 world;
        if (aLook.z > 0.5) {
          float a = aOrbit.y - aOrbit.w * uTime;          // disc gas orbits like the disc
          float r = aOrbit.x * spread;
          world = vec3(r * cos(a), aOrbit.z, r * sin(a));
        } else {
          float a = aOrbit.y + aOrbit.w * uTime + uSpin * 0.35;
          float r = aOrbit.x * spread;
          world = (uShell * vec4(r * cos(a), r * sin(a) * uEy, aOrbit.z * spread, 1.0)).xyz;
        }
        vec4 mv = viewMatrix * vec4(world, 1.0);
        float m;
        gl_Position = lensClip(projectionMatrix * mv, length(mv.xyz), m);
        vec3 warm = mix(vec3(0.86, 0.86, 0.80), vec3(1.0, 0.80, 0.52), aLook.w * 0.6);
        vec3 col = aLook.z > 0.5 ? vec3(1.0, 0.68, 0.32) : warm;
        float tw = 0.75 + 0.25 * sin(uTime * 1.3 + aLook.w * 40.0);
        // brighter while packed in the intro
        float packed = 1.0 + 1.6 * (1.0 - uSpread);
        vColor = col * aLook.y * tw * m * packed;
        gl_PointSize = aLook.x * uPixelRatio * uUnit;
      }
    `,
    fragmentShader: POINT_FRAG,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return points;
}

/** Faint thin orbit arcs at larger radii, in the shell frame (one LineSegments draw). */
export function createOrbitArcs(shared, { seed = 5 } = {}) {
  const R = rng(seed);
  const arcs = [
    { r: 5.3, a0: 0.5, span: 1.5, alpha: 0.05 },
    { r: 6.9, a0: 3.7, span: 1.3, alpha: 0.045 },
    { r: 8.3, a0: -1.2, span: 1.1, alpha: 0.04 },
    { r: 9.9, a0: 2.1, span: 0.9, alpha: 0.035 },
    { r: 11.4, a0: 5.0, span: 0.8, alpha: 0.03 },
  ];
  const seg = 160;
  const pos = [];
  const alpha = [];
  for (const arc of arcs) {
    const a0 = arc.a0 + R() * 0.2;
    for (let i = 0; i < seg; i++) {
      for (const k of [i, i + 1]) {
        const s = k / seg;
        const a = a0 + s * arc.span;
        pos.push(arc.r * Math.cos(a), arc.r * Math.sin(a), 0);
        alpha.push(arc.alpha * Math.pow(Math.sin(Math.PI * s), 1.5));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alpha, 1));
  const mat = new THREE.ShaderMaterial({
    ...additive,
    depthTest: false,
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uSpin;
      uniform float uEy;
      uniform float uSpread;
      uniform mat4 uShell;
      attribute float aAlpha;
      varying float vA;
      void main() {
        float c = cos(uSpin * 0.6), s = sin(uSpin * 0.6);
        vec2 p = mat2(c, s, -s, c) * position.xy * mix(0.3, 1.0, uSpread);
        vec4 world = uShell * vec4(p.x, p.y * uEy, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * world;
        vA = aAlpha * uSpread;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() { gl_FragColor = vec4(vec3(0.80, 0.86, 0.80) * vA, 0.0); }
    `,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.renderOrder = 0;
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Post chain

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

function fullscreenTriangle() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return geo;
}

const PREFILTER = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float k = max(soft, br - uThreshold) / max(br, 1e-4);
  gl_FragColor = vec4(min(c * k, vec3(24.0)), 1.0);
}
`;

const DOWN = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  s += texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
  s += texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  gl_FragColor = vec4(s * 0.125, 1.0);
}
`;

const UP = /* glsl */ `
uniform sampler2D tSrc;
uniform sampler2D tAdd;
uniform vec2 uTexel;
uniform float uAddWeight;
uniform float uSrcWeight;
varying vec2 vUv;
void main() {
  vec2 h = uTexel;
  vec3 s = texture2D(tSrc, vUv + vec2(-2.0 * h.x, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, 2.0 * h.y)).rgb;
  s += texture2D(tSrc, vUv + vec2(h.x, h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(2.0 * h.x, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, -2.0 * h.y)).rgb;
  s += texture2D(tSrc, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
  gl_FragColor = vec4(s / 12.0 * uSrcWeight + texture2D(tAdd, vUv).rgb * uAddWeight, 1.0);
}
`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uBloomOn;
uniform vec2 uCenter;     // hole, in uv
uniform float uAspect;
uniform float uTime;
uniform float uGrain;
uniform float uExposure;
uniform vec3 uBg;         // linear
uniform float uShadowR;   // hole shadow radius, in uv height units
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 toSRGB(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec4 s = texture2D(tScene, vUv);
  vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec2 dc = (vUv - uCenter) * vec2(uAspect, 1.0);
  // background: near-black green, a touch lighter in the middle, soft vignette
  float vig = smoothstep(1.25, 0.15, length(d * vec2(0.85, 1.0)));
  vec3 bg = uBg * mix(0.45, 1.25, vig);
  bg += vec3(0.010, 0.0065, 0.0025) * exp(-dot(dc, dc) / 0.035);   // faint warm haze at the core
  vec3 col = bg * (1.0 - s.a) + s.rgb;
  if (uBloomOn > 0.5) {
    // keep the core dark: glow fades out over the shadow
    float inside = smoothstep(uShadowR * 0.55, uShadowR * 1.15, length(dc));
    col += texture2D(tBloom, vUv).rgb * uBloom * mix(0.12, 1.0, inside);
  }
  col *= uExposure * mix(0.78, 1.0, vig);
  // filmic shoulder (extended Reinhard per channel; keeps gold gold, rolls hot cores to white)
  const float W2 = 9.0;
  col = col * (1.0 + col / W2) / (1.0 + col);
  vec3 outc = toSRGB(col);
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  outc += g * uGrain;
  gl_FragColor = vec4(outc, 1.0);
}
`;

/**
 * The render pipeline. render(scene, camera, {bloom}) draws a full frame to the canvas.
 */
export function createPipeline(renderer) {
  const triangle = fullscreenTriangle();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mkPass = (fragmentShader, uniforms) => {
    const m = new THREE.Mesh(triangle, new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false,
    }));
    m.frustumCulled = false;
    return m;
  };
  const rtOpts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const sceneRT = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: true });
  const LEVELS = 5;
  const down = Array.from({ length: LEVELS }, () => new THREE.WebGLRenderTarget(1, 1, rtOpts));
  const up = Array.from({ length: LEVELS - 1 }, () => new THREE.WebGLRenderTarget(1, 1, rtOpts));

  const pre = mkPass(PREFILTER, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0.6 }, uKnee: { value: 0.3 } });
  const dn = mkPass(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const upP = mkPass(UP, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uAddWeight: { value: 1 }, uSrcWeight: { value: 0.7 } });
  const bgc = new THREE.Color(PALETTE.bg); // Color stores linear values
  const comp = mkPass(COMPOSITE, {
    tScene: { value: sceneRT.texture },
    tBloom: { value: null },
    uBloom: { value: 0.55 },
    uBloomOn: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
    uTime: { value: 0 },
    uGrain: { value: 0.022 },
    uExposure: { value: 1 },
    uBg: { value: new THREE.Vector3(bgc.r, bgc.g, bgc.b) },
    uShadowR: { value: 0.05 },
  });

  let size = { w: 1, h: 1, dpr: 1, scale: 0.6 };

  function setSize(w, h, dpr, effectsScale) {
    size = { w, h, dpr, scale: effectsScale };
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    sceneRT.setSize(W, H);
    let bw = Math.max(1, Math.round(W * effectsScale * 0.5));
    let bh = Math.max(1, Math.round(H * effectsScale * 0.5));
    for (let i = 0; i < LEVELS; i++) {
      down[i].setSize(bw, bh);
      if (i < LEVELS - 1) up[i].setSize(bw, bh);
      bw = Math.max(1, bw >> 1);
      bh = Math.max(1, bh >> 1);
    }
    comp.material.uniforms.uAspect.value = w / h;
  }

  function draw(mesh, target) {
    renderer.setRenderTarget(target);
    renderer.render(mesh, quadCam);
  }

  function bloom() {
    const pu = pre.material.uniforms;
    pu.tSrc.value = sceneRT.texture;
    pu.uTexel.value.set(1 / sceneRT.width, 1 / sceneRT.height);
    draw(pre, down[0]);
    for (let i = 1; i < LEVELS; i++) {
      dn.material.uniforms.tSrc.value = down[i - 1].texture;
      dn.material.uniforms.uTexel.value.set(1 / down[i - 1].width, 1 / down[i - 1].height);
      draw(dn, down[i]);
    }
    let src = down[LEVELS - 1];
    for (let i = LEVELS - 2; i >= 0; i--) {
      const u = upP.material.uniforms;
      u.tSrc.value = src.texture;
      u.tAdd.value = down[i].texture;
      u.uTexel.value.set(0.5 / src.width, 0.5 / src.height);
      u.uAddWeight.value = 1.0;
      draw(upP, up[i]);
      src = up[i];
    }
    return up[0].texture;
  }

  return {
    sceneRT,
    composite: comp.material.uniforms,
    prefilter: pre.material.uniforms,
    setSize,
    get size() { return size; },
    /** @param {{bloom: boolean, time: number}} o */
    render(scene, camera, o) {
      renderer.setRenderTarget(sceneRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
      const cu = comp.material.uniforms;
      cu.uBloomOn.value = o.bloom ? 1 : 0;
      cu.tBloom.value = o.bloom ? bloom() : sceneRT.texture;
      cu.uTime.value = o.time;
      draw(comp, null);
    },
    dispose() {
      sceneRT.dispose();
      for (const t of [...down, ...up]) t.dispose();
    },
  };
}
