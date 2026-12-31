import * as THREE from "three";

export type CoreNebulaQualityTier = "HIGH" | "MEDIUM" | "LOW";

export interface CoreNebulaOptions {
  scaleFactor?: number;
  horizonRadius?: number;
  iscoRadius?: number;
  outerDiskRadius?: number;
  particleCount?: number;
}

export interface GalacticCoreNebulaInstance {
  group: THREE.Group;
  update: (elapsed: number, cameraPos: THREE.Vector3) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
  setTier: (tier: CoreNebulaQualityTier) => void;
  dispose: () => void;
}

/**
 * Deterministic PRNG so dust rifts, starburst knots, and infall trajectories are stable across loads.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(edge1 - edge0, 1e-6));
  return t * t * (3 - 2 * t);
}

/**
 * Fast sin-free 2D value noise for crisp offline CanvasTexture generation.
 */
function hash2JS(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2JS(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2JS(ix, iy, seed);
  const b = hash2JS(ix + 1, iy, seed);
  const c = hash2JS(ix, iy + 1, seed);
  const d = hash2JS(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2JS(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * valueNoise2JS(x * freq, y * freq, seed + i * 37);
    norm += amp;
    const nx = x * 0.8 + y * 0.6;
    const ny = -x * 0.6 + y * 0.8;
    x = nx + 11.7;
    y = ny + 5.3;
    freq *= 2.04;
    amp *= 0.52;
  }
  return sum / Math.max(norm, 1e-6);
}

/**
 * Generates a high-detail 1024x512 dark sepia/espresso molecular dust ribbon CanvasTexture.
 * Strictly feathered to alpha = 0 along all borders so zero rectangular edges can appear.
 */
function createDustLaneTexture(seed: number): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const img = ctx.createImageData(width, height);
    const data = img.data;

    for (let py = 0; py < height; py += 1) {
      const ny = (py / height) * 2 - 1;
      const absY = Math.abs(ny);
      const vMask = 1 - smoothstepJS(0.32, 0.94, absY);
      if (vMask <= 0.001) continue;

      for (let px = 0; px < width; px += 1) {
        const nx = (px / width) * 2 - 1;
        const absX = Math.abs(nx);
        const hMask = 1 - smoothstepJS(0.45, 0.96, absX);
        const env = hMask * vMask;
        if (env <= 0.001) continue;

        // Sweeping slight S-curve across the ribbon
        const curveY = ny - Math.sin(nx * 2.4) * 0.14 - nx * 0.08;
        const wx = fbm2JS(nx * 3.1 + 2.4, curveY * 3.8 + 1.1, 3, seed) - 0.5;
        const wy = fbm2JS(nx * 3.4 - 4.1, curveY * 4.2 + 7.2, 3, seed + 19) - 0.5;

        const body = fbm2JS(nx * 4.5 + wx * 1.15, curveY * 5.6 + wy * 1.25, 4, seed + 53);
        const fine = fbm2JS(nx * 10.5 + wx * 1.9, curveY * 13.0 + wy * 1.7, 3, seed + 97);

        // Ridged filaments for crisp billowing Bok-globule silhouettes
        const ridge = Math.pow(Math.max(1 - Math.abs(body * 2 - 1), 0), 1.65);
        const band = Math.exp(-curveY * curveY * 5.2);
        const carveOut = smoothstepJS(0.18, 0.42, Math.hypot(nx * 0.85, ny * 0.95));

        const density = clamp01(
          (ridge * 0.65 + body * 0.35) * (0.55 + fine * 0.65) * band * env * carveOut * 1.48
        );
        const alpha = smoothstepJS(0.10, 0.80, density);
        if (alpha <= 0.004) continue;

        // Subtle warm sepia-chocolate backlit rim vs deep espresso core
        const rim = clamp01(1 - alpha) * smoothstepJS(0.28, 0.85, fine);
        const idx = (py * width + px) * 4;
        data[idx] = Math.round(clamp01(0.055 + rim * 0.28 + body * 0.06) * 255);
        data[idx + 1] = Math.round(clamp01(0.028 + rim * 0.14 + body * 0.03) * 255);
        data[idx + 2] = Math.round(clamp01(0.016 + rim * 0.06 + body * 0.015) * 255);
        data[idx + 3] = Math.round(clamp01(alpha * 0.88) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Generates a rich 1024x512 diagonal galactic-center cloud backdrop matching Ref 1 & Ref 2:
 * golden-amber ridge, dark sepia absorption rifts, bright starburst pocket, sapphire outer wings,
 * dusty-rose H-II pockets, and embedded pinpoint stars — strictly alpha=0 on all borders.
 */
function createBackdropNebulaTexture(seed: number): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const img = ctx.createImageData(width, height);
    const data = img.data;

    for (let py = 0; py < height; py += 1) {
      const ny = (py / height) * 2 - 1;
      for (let px = 0; px < width; px += 1) {
        const nx = (px / width) * 2 - 1;

        // Soft elliptical mask keeping corners pure transparent black (#000000)
        const ellipR = Math.hypot(nx * 0.98, ny * 1.12);
        const edgeFade = 1 - smoothstepJS(0.56, 0.97, ellipR);
        if (edgeFade <= 0.001) continue;

        const wx = fbm2JS(nx * 2.6 + 1.3, ny * 3.0 + 4.7, 3, seed) - 0.5;
        const wy = fbm2JS(nx * 2.8 - 5.1, ny * 3.3 + 2.2, 3, seed + 29) - 0.5;
        const wnx = nx + wx * 0.30;
        const wny = ny + wy * 0.30;

        const macro = fbm2JS(wnx * 2.8, wny * 3.9, 4, seed + 71);
        const clumps = fbm2JS(wnx * 6.5 + 3.1, wny * 7.8 - 1.9, 4, seed + 113);
        const ridge = Math.pow(Math.max(1 - Math.abs(macro * 2 - 1), 0), 1.85);

        // Main galactic plane ridge slightly curved across the diagonal band
        const ridgeY = wny - Math.sin(nx * 1.8) * 0.08;
        const coreBand = Math.exp(-ridgeY * ridgeY * 6.0);
        const wideWings = Math.exp(-ridgeY * ridgeY * 2.15) * (1 - coreBand * 0.55);

        // Dark sepia molecular dust carving silhouettes through the golden ridge
        const dustFbm = fbm2JS(wnx * 5.2 - 1.4, ridgeY * 6.4 + 2.9, 4, seed + 173);
        const dustMask = smoothstepJS(0.45, 0.78, dustFbm) * coreBand * 0.85;

        // Golden starburst knot (lower-right pocket like Ref 2!)
        const knotDist = Math.hypot((nx - 0.30) * 1.65, (ny - 0.20) * 2.65);
        const starburst = Math.exp(-knotDist * knotDist * 4.5) * (0.55 + clumps * 0.85);

        // Dusty-rose H-II emission pockets (Ref 1 bottom-right & outer edges)
        const hiiA = Math.exp(-Math.pow((nx - 0.44) * 2.2, 2) - Math.pow((ny - 0.34) * 3.1, 2));
        const hiiB = Math.exp(-Math.pow((nx + 0.52) * 2.1, 2) - Math.pow((ny + 0.14) * 2.9, 2));
        const hiiGlow = (hiiA + hiiB * 0.75) * smoothstepJS(0.36, 0.78, clumps) * 1.25;

        // Cool sapphire-blue star-forming outer cloud wings
        const blueMask = wideWings * (0.45 + 0.75 * clumps) * smoothstepJS(0.14, 0.56, Math.abs(ridgeY) + Math.abs(nx) * 0.25);

        // Golden-amber core stream & dust-edge reddening
        const golden = coreBand * (0.42 + ridge * 0.78 + clumps * 0.38) * (1 - dustMask * 0.86) + starburst * 0.92;
        const softCenterHole = smoothstepJS(0.05, 0.24, Math.hypot(nx * 1.2, ny * 0.95));

        let r = golden * 0.98 + dustMask * 0.11 + hiiGlow * 0.88 + blueMask * 0.22;
        let g = golden * 0.62 + starburst * 0.24 + dustMask * 0.052 + hiiGlow * 0.29 + blueMask * 0.39;
        let b = golden * 0.22 + starburst * 0.18 + dustMask * 0.028 + hiiGlow * 0.42 + blueMask * 0.78;

        // Subtle warm sepia cloud base so dust lanes feel thick instead of vanishing to void
        const dustAlpha = dustMask * 0.72 * softCenterHole;
        const glowLum = Math.max(r, g, b);
        const alpha = clamp01((glowLum * 0.95 + dustAlpha * 0.55) * edgeFade);
        if (alpha <= 0.004) continue;

        // Gentle photographic rolloff (straight non-premultiplied RGB for clean NormalBlending)
        const scale = glowLum > 0.001 ? Math.min(1.0, 1.0 / (0.65 + glowLum * 0.48)) : 1.0;
        const idx = (py * width + px) * 4;
        data[idx] = Math.round(clamp01(r * scale) * 255);
        data[idx + 1] = Math.round(clamp01(g * scale) * 255);
        data[idx + 2] = Math.round(clamp01(b * scale) * 255);
        data[idx + 3] = Math.round(clamp01(alpha * 0.86) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);

    // Embedded crisp pinpoint stars concentrated along the spiral wings & starburst pocket
    const rng = mulberry32(seed + 909);
    for (let i = 0; i < 1650; i += 1) {
      const sx = rng() * width;
      const sy = rng() * height;
      const nx = (sx / width) * 2 - 1;
      const ny = (sy / height) * 2 - 1;
      const ellipR = Math.hypot(nx * 0.98, ny * 1.12);
      if (ellipR > 0.90) continue;

      const bandProb = Math.exp(-ny * ny * 3.8);
      if (rng() > 0.16 + bandProb * 0.84) continue;

      const fade = 1 - smoothstepJS(0.54, 0.90, ellipR);
      const radius = rng() < 0.04 ? 1.3 + rng() * 1.2 : 0.45 + rng() * 0.75;
      const toneRoll = rng();
      const rgb =
        toneRoll < 0.42
          ? "255,228,184"
          : toneRoll < 0.76
            ? "194,222,255"
            : toneRoll < 0.90
              ? "255,250,242"
              : "255,166,184";
      ctx.fillStyle = `rgba(${rgb}, ${(0.28 + rng() * 0.65) * fade})`;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Generates a gently flared hyperbolic funnel annulus centered at the origin in XZ plane.
 * Radius stretches from innerRadius..outerRadius with natural trumpet curvature so edge-on orbits feel 3D.
 */
function createFunnelGeometry(
  innerRadius: number,
  outerRadius: number,
  radialSegments: number,
  angularSegments: number,
  flareHeight: number,
  verticalOffset: number,
  warpAmplitude: number
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const cols = angularSegments + 1;
  const rows = radialSegments + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];

  for (let ri = 0; ri < rows; ri += 1) {
    const v = ri / radialSegments;
    // Quadratic spacing concentrates geometry resolution near the inner vortex
    const r = innerRadius + (outerRadius - innerRadius) * (v * 0.36 + v * v * 0.64);
    const flare = Math.pow(Math.max(v, 0.0), 1.45) * flareHeight;

    for (let ai = 0; ai < cols; ai += 1) {
      const u = ai / angularSegments;
      const theta = u * Math.PI * 2;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      // Subtle galactic warp so the funnel undulates gracefully in 3D space
      const warp = Math.sin(theta * 2.0 + v * 4.5) * warpAmplitude * v + Math.cos(theta * 3.0 - v * 2.5) * (warpAmplitude * 0.35) * v;
      const y = verticalOffset + (ri > 0 ? flare * Math.sin(theta + 0.5) * 0.25 : 0) + warp;

      const idx = ri * cols + ai;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let ri = 0; ri < radialSegments; ri += 1) {
    for (let ai = 0; ai < angularSegments; ai += 1) {
      const a = ri * cols + ai;
      const b = (ri + 1) * cols + ai;
      const c = (ri + 1) * cols + (ai + 1);
      const d = ri * cols + (ai + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

const BACKDROP_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BACKDROP_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uOpacity;
  uniform int uSpectralMode;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.002) {
      discard;
    }

    vec2 centered = vUv - vec2(0.5);
    float edgeDist = length(centered * 2.0);
    float borderFade = 1.0 - smoothstep(0.56, 0.96, edgeDist);
    if (borderFade <= 0.002) {
      discard;
    }

    // Ultra-subtle breathing drift so the vast backdrop feels alive without distracting from the vortex
    vec2 driftUv = vUv + vec2(sin(uTime * 0.03 + centered.y * 2.5) * 0.004, cos(uTime * 0.025 + centered.x * 2.2) * 0.003);
    vec4 tex = texture2D(uMap, clamp(driftUv, vec2(0.001), vec2(0.999)));

    float alpha = tex.a * uOpacity * borderFade;
    if (alpha <= 0.003) {
      discard;
    }

    vec3 col = tex.rgb;
    float lum = dot(col, vec3(0.299, 0.587, 0.114));

    if (uSpectralMode == 1) {
      // IR: fiery copper-amber dust glowing bright
      vec3 irWarm = mix(vec3(0.28, 0.06, 0.015), vec3(1.0, 0.56, 0.16), smoothstep(0.05, 0.65, lum));
      irWarm = mix(irWarm, vec3(1.0, 0.86, 0.56), smoothstep(0.55, 1.0, lum));
      col = irWarm * (0.65 + lum * 0.72);
    } else if (uSpectralMode == 2) {
      // RADIO: electric cyan & violet synchrotron wings
      float wingMix = smoothstep(0.12, 0.62, abs(centered.y) * 2.2);
      vec3 radioCore = mix(vec3(0.24, 0.06, 0.44), vec3(0.76, 0.22, 0.98), smoothstep(0.08, 0.78, lum));
      vec3 radioWing = mix(vec3(0.04, 0.24, 0.58), vec3(0.16, 0.86, 1.0), smoothstep(0.08, 0.72, lum));
      col = mix(radioCore, radioWing, wingMix) * (0.62 + lum * 0.75);
    } else {
      // VIS: slightly deepen blacks/sepia contrast so space background stays ink-black
      col *= 0.94;
    }

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(2.4)), clamp(alpha, 0.0, 0.92));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const DUST_LANE_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDriftSpeed;
  uniform int uSpectralMode;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.002) {
      discard;
    }

    vec2 centered = vUv - vec2(0.5);
    float edgeDist = length(centered * 2.0);
    float edgeFade = 1.0 - smoothstep(0.48, 0.94, edgeDist);
    if (edgeFade <= 0.002) {
      discard;
    }

    // Slow shearing slide across the galactic center
    float slide = sin(uTime * uDriftSpeed) * 0.025;
    vec2 uvSample = clamp(vec2(vUv.x + slide, vUv.y + sin(vUv.x * 4.2 + uTime * 0.04) * 0.012), vec2(0.001), vec2(0.999));
    vec4 tex = texture2D(uMap, uvSample);

    float alpha = tex.a * edgeFade * uOpacity;
    if (alpha <= 0.003) {
      discard;
    }

    vec3 col = tex.rgb;
    if (uSpectralMode == 1) {
      // IR pierces cold dust — dust emits warm copper-orange glow instead of dark occlusion
      float rim = clamp(pow(max(tex.r, 0.0001), 0.45) * 1.15, 0.0, 1.0);
      col = mix(vec3(0.52, 0.13, 0.024), vec3(1.0, 0.56, 0.16), smoothstep(0.18, 0.88, rim)) * 0.88;
      alpha *= 0.52;
    } else if (uSpectralMode == 2) {
      // RADIO: muted midnight-indigo veil so synchrotron plasma dominates
      float rLin = pow(max(tex.r, 0.0001), 0.5);
      col = mix(vec3(0.025, 0.045, 0.12), vec3(0.18, 0.28, 0.62), smoothstep(0.14, 0.65, rLin));
      alpha *= 0.36;
    }

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(2.0)), clamp(alpha, 0.0, 0.90));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const INFALL_FUNNEL_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec2 vUv;

  void main() {
    vLocalPos = position;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const INFALL_FUNNEL_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform float uInnerRadius;
  uniform float uOuterRadius;
  uniform float uOpacity;
  uniform float uLevelT;
  uniform float uLayerSeed;
  uniform int uSpectralMode;

  varying vec3 vLocalPos;
  varying vec2 vUv;

  // Sin-free ANGLE-safe hash & value noise
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.52 * vnoise(p);
    p = rot * p * 2.03 + vec2(9.1, 4.3);
    v += 0.28 * vnoise(p);
    p = rot * p * 2.06 + vec2(3.7, 13.5);
    v += 0.14 * vnoise(p);
    return v / 0.94;
  }

  float fbm4(vec2 p) {
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.500 * vnoise(p);
    p = rot * p * 2.02 + vec2(11.3, 4.7);
    v += 0.250 * vnoise(p);
    p = rot * p * 2.05 + vec2(3.1, 17.9);
    v += 0.125 * vnoise(p);
    p = rot * p * 2.03 + vec2(21.4, 8.6);
    v += 0.0625 * vnoise(p);
    return v / 0.9375;
  }

  vec2 rotate2d(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  }

  // Evaluates one dual-phase differential inflow sample (seam-free Cartesian rotation + inward log-R advection)
  void sampleInfallPhase(
    vec2 posXZ,
    float r,
    float rNorm,
    float logR,
    float phase,
    out float gasVal,
    out float dustVal,
    out float wingVal,
    out float hiiVal
  ) {
    // Gas accelerates inward faster as r shrinks, matching Keplerian differential rotation
    // Rotation sense matches black-hole-shader.ts: gasDir = (+z, 0, -x) => dTheta/dt < 0
    // Trailing spiral arm: theta = const + 3.85 * logR - phase * omega - uTime * 0.055
    float omega = 1.15 * pow(max(rNorm, 0.18), -0.82);
    float inflowShift = phase * 0.52;
    float logRAdv = logR + inflowShift;
    float twist = -3.85 * logRAdv + phase * omega * 1.45 + uTime * 0.055;

    vec2 pNorm = posXZ / max(r, 1.0);
    vec2 warpedDir = rotate2d(pNorm, twist);
    // Stretch radially by logRAdv so spiral filaments wind naturally inward with zero atan seam
    vec2 coord = warpedDir * (2.6 + logRAdv * 0.92) + vec2(uLayerSeed * 4.3, logRAdv * 2.45 + uLayerSeed * 2.1);

    float w1 = fbm3(coord * 0.95 + vec2(2.1, -3.4)) - 0.5;
    float w2 = fbm3(coord * 1.08 + vec2(-4.7, 5.2)) - 0.5;
    vec2 wCoord = coord + vec2(w1, w2) * 1.35;

    float turb = fbm4(wCoord * 1.55);
    float fine = fbm3(wCoord * 3.4 + vec2(5.2, 1.8));
    float ridge = pow(max(1.0 - abs(turb * 2.0 - 1.0), 0.0001), 2.15);

    // 2 primary grand-design sweeping diagonal arms + softer secondary filament spur
    // Aligned so the main diagonal ribbon rolls brightly bottom-left (-X) to top-right (+X)
    float armA = warpedDir.y;
    float majorArm = exp(-armA * armA * 6.8);
    float minorD = warpedDir.x + warpedDir.y * 0.45;
    float minorArm = exp(-(minorD * minorD) * 8.8) * 0.52;
    float spiralEnvelope = clamp(majorArm + minorArm, 0.0, 1.25);

    // Crisp concentric sheared plasma filaments rushing toward the accretion disk
    float striation = 0.5 + 0.5 * sin(logRAdv * 24.0 + w1 * 7.8 + fine * 3.4);
    gasVal = (ridge * 0.62 + turb * 0.38) * (0.58 + striation * 0.52) * (0.30 + spiralEnvelope * 0.88);

    // Dark sepia/espresso molecular dust rifts hugging the outer/trailing border of golden streams
    vec2 dCoord = rotate2d(pNorm, twist + 0.22) * (2.8 + logRAdv * 0.98) + vec2(7.5 + uLayerSeed * 3.1, logRAdv * 2.6 - 2.3);
    float dTurb = fbm4(dCoord * 1.45 + vec2(w2, -w1) * 1.15);
    float dFine = fbm3(dCoord * 3.8 + vec2(-2.9, 6.4));
    float dustRidge = pow(max(1.0 - abs(dTurb * 2.0 - 1.0), 0.0001), 1.55);
    float dArmD = warpedDir.y - 0.19;
    float dArm = exp(-(dArmD * dArmD) * 9.5);
    dustVal = (dustRidge * 0.58 + dTurb * 0.42) * (0.48 + dFine * 0.72) * (0.34 + dArm * 0.95);

    // Outer sapphire-blue star-forming clouds and dusty-rose H-II pockets
    wingVal = smoothstep(0.32, 0.80, turb) * (0.5 + 0.5 * fine);
    hiiVal = smoothstep(0.56, 0.86, fine) * smoothstep(0.35, 0.76, turb);
  }

  void main() {
    if (uOpacity <= 0.002) {
      discard;
    }

    float r = length(vLocalPos.xz);
    float innerSafe = max(uInnerRadius, 1.0);
    float outerSafe = max(uOuterRadius, innerSafe + 10.0);
    float rNorm = r / max(outerSafe, 1.0);
    float logR = log(max(r / 120.0, 0.05));

    // Smooth blend into Sgr A* raymarched outer accretion disk (r ~ 88..155)
    // and strict transparent fade well inside outer mesh edge (zero circular cookie-cutter!)
    float innerFade = smoothstep(innerSafe * 0.95, innerSafe + 78.0, r);
    float outerEdge0 = mix(0.54, 0.36, clamp(uLevelT, 0.0, 1.0));
    float outerEdge1 = mix(0.96, 0.86, clamp(uLevelT, 0.0, 1.0));
    float outerFade = 1.0 - smoothstep(outerEdge0, outerEdge1, rNorm);
    float radialMask = innerFade * outerFade;
    if (radialMask <= 0.002) {
      discard;
    }

    // Dual-phase cycle guarantees perpetual inward flow with zero winding distortion
    float cycle = 28.0;
    float p1 = fract(uTime / cycle + uLayerSeed * 0.37);
    float p2 = fract(uTime / cycle + uLayerSeed * 0.37 + 0.5);
    float w1 = 1.0 - abs(p1 * 2.0 - 1.0);
    float w2 = 1.0 - w1;

    float g1, d1, b1, h1;
    float g2, d2, b2, h2;
    sampleInfallPhase(vLocalPos.xz, r, rNorm, logR, p1, g1, d1, b1, h1);
    sampleInfallPhase(vLocalPos.xz, r, rNorm, logR, p2, g2, d2, b2, h2);

    float gasVal = g1 * w1 + g2 * w2;
    float dustVal = d1 * w1 + d2 * w2;
    float wingVal = b1 * w1 + b2 * w2;
    float hiiVal = h1 * w1 + h2 * w2;

    // Taper dust rifts slightly near the inner blazing vortex so inner rim stays luminous
    float innerVortex = 1.0 - smoothstep(0.08, 0.44, rNorm);
    float midBand = smoothstep(0.08, 0.24, rNorm) * (1.0 - smoothstep(0.42, 0.90, rNorm));
    float outerZone = smoothstep(0.26, 0.62, rNorm);

    // Subtle Ref 2 bright golden starburst pocket tucked along lower-right dense dust cliff
    vec2 knotPos = vec2(265.0, -110.0);
    float knotDist = length((vLocalPos.xz - knotPos) / vec2(155.0, 95.0));
    float starburstKnot = exp(-knotDist * knotDist * 2.8) * (0.45 + 0.72 * gasVal);

    // Symmetric radial profile so the swirling funnel melts seamlessly 360 deg into the flat round Milky Way disc
    float diagBias = 0.92;

    // Doppler tinting matching Sgr A*: bottom-left (-X) approaching hotter/brighter, top-right (+X) deeper amber
    float approach = clamp(-vLocalPos.x / max(r, 1.0), -1.0, 1.0);
    float doppler = mix(0.82, 1.32, smoothstep(-0.85, 0.85, approach));

    // Carve dark sepia molecular silhouettes right between luminous amber streams
    float dustOcc = smoothstep(0.28, 0.78, dustVal) * midBand * 0.82;
    float gasDensity = (gasVal * (0.72 + innerVortex * 1.15) * diagBias + starburstKnot * 0.95) * radialMask;
    float outerBlue = wingVal * outerZone * radialMask * (1.0 - smoothstep(0.65, 0.98, rNorm)) * 0.86;
    float rosePockets = hiiVal * outerZone * smoothstep(0.18, 0.55, dustVal + wingVal) * radialMask * 0.58;

    vec3 col = vec3(0.0);
    float alpha = 0.0;

    if (uSpectralMode == 1) {
      // IR: fiery copper-amber glowing dust — dust lanes turn luminous instead of dark!
      float heat = clamp(gasDensity * 1.25 + dustOcc * 0.92 + starburstKnot * 0.7 + outerBlue * 0.35, 0.0, 1.8);
      vec3 c0 = vec3(0.24, 0.045, 0.012);
      vec3 c1 = vec3(0.95, 0.34, 0.06);
      vec3 c2 = vec3(1.0, 0.66, 0.22);
      vec3 c3 = vec3(1.0, 0.90, 0.62);
      col = mix(c0, c1, smoothstep(0.0, 0.38, heat));
      col = mix(col, c2, smoothstep(0.32, 0.82, heat));
      col = mix(col, c3, smoothstep(0.76, 1.45, heat));
      col *= (0.78 + 0.45 * doppler);
      alpha = clamp((gasDensity * 0.92 + dustOcc * 0.45 + outerBlue * 0.40) * 0.92, 0.0, 0.86);
    } else if (uSpectralMode == 2) {
      // RADIO: electric cyan & violet synchrotron infall filaments
      float syn = clamp(gasDensity * 1.15 + outerBlue * 0.85 + rosePockets * 0.65, 0.0, 1.6);
      float appMix = smoothstep(-0.7, 0.8, approach);
      vec3 cRec = mix(vec3(0.08, 0.03, 0.30), vec3(0.74, 0.16, 0.98), smoothstep(0.05, 0.82, syn));
      vec3 cApp = mix(vec3(0.04, 0.34, 0.78), vec3(0.22, 0.94, 1.0), smoothstep(0.05, 0.78, syn));
      col = mix(cRec, cApp, appMix);
      col = mix(col, vec3(0.84, 0.98, 1.0), smoothstep(0.82, 1.45, syn + innerVortex * 0.3));
      // Subtle dark indigo rift contrast
      col *= (1.0 - dustOcc * 0.42);
      alpha = clamp((syn * 0.88 + dustOcc * 0.24) * 0.84, 0.0, 0.84);
    } else {
      // VIS: golden-amber & cream-white plasma streams carved by dark espresso/sepia dust rifts
      // framed by cool sapphire-blue outer wings & dusty-rose H-II pockets (Ref 1 & Ref 2!)
      float heat = clamp(gasVal * (0.58 + innerVortex * 0.95) * doppler + starburstKnot * 0.85, 0.0, 1.75);
      vec3 cDark = vec3(0.30, 0.075, 0.018);
      vec3 cAmber = vec3(0.95, 0.44, 0.095);
      vec3 cGold = vec3(1.0, 0.74, 0.28);
      vec3 cCream = vec3(1.0, 0.93, 0.74);

      vec3 gasCol = mix(cDark, cAmber, smoothstep(0.05, 0.42, heat));
      gasCol = mix(gasCol, cGold, smoothstep(0.36, 0.85, heat));
      gasCol = mix(gasCol, cCream, smoothstep(0.82, 1.42, heat));

      // Warm burnt-espresso dust clouds with faint sunlit copper rims
      vec3 dustCol = mix(vec3(0.042, 0.020, 0.012), vec3(0.24, 0.10, 0.038), smoothstep(0.15, 0.85, gasVal));

      // Cool sapphire-blue outer star-forming wings & rose H-II pockets
      vec3 blueCol = mix(vec3(0.12, 0.26, 0.62), vec3(0.46, 0.68, 1.0), smoothstep(0.18, 0.82, wingVal));
      vec3 roseCol = vec3(0.88, 0.34, 0.46);

      float gasW = clamp(gasDensity * 1.12, 0.0, 1.0);
      float wingW = clamp(outerBlue * 0.95, 0.0, 0.72);
      float roseW = clamp(rosePockets * 0.85, 0.0, 0.55);

      // Layer bright plasma, outer wings, H-II pockets, then carve dark sepia dust across the mid-ridge
      vec3 litCol = mix(blueCol, roseCol, roseW * (1.0 - innerVortex));
      col = mix(litCol * (0.68 + 0.35 * outerZone), gasCol * (0.72 + 0.48 * doppler), smoothstep(0.06, 0.62, gasW));
      col = mix(col, dustCol, dustOcc * (1.0 - starburstKnot * 0.55));

      alpha = clamp(
        (gasW * 0.78 + wingW * 0.54 + roseW * 0.32 + dustOcc * 0.64 * radialMask) * 0.96,
        0.0,
        0.88
      );
    }

    alpha *= uOpacity;
    if (alpha <= 0.004) {
      discard;
    }

    // Gently attenuate HDR peak during intermediate zoom-out so stacked galaxy layers never blow out bloom
    float lumScale = mix(1.0, 0.52, clamp(uLevelT, 0.0, 1.0));
    gl_FragColor = vec4(clamp(col * lumScale, vec3(0.0), vec3(2.2)), clamp(alpha, 0.0, 0.90));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const INFALL_PARTICLES_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aOrbit;   // x: rStart, y: rEnd, z: baseTheta, w: height0
  attribute vec4 aMotion;  // x: phase, y: speed, z: baseSize, w: popType (0=infall, 1=outerStar, 2=tidalStream)
  attribute float aSeed;

  uniform float uTime;
  uniform vec3 uLocalCamPos;
  uniform float uCamDist;
  uniform float uHorizonRadius;
  uniform float uOuterDiskRadius;
  uniform float uPixelRatio;
  uniform float uAspect;
  uniform float uOpacity;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vStretch;
  varying vec2 vScreenDir;
  varying float vIsStar;

  void main() {
    float rStart = aOrbit.x;
    float rEnd = aOrbit.y;
    float baseTheta = aOrbit.z;
    float height0 = aOrbit.w;

    float phase = aMotion.x;
    float speed = aMotion.y;
    float baseSize = aMotion.z;
    float popType = aMotion.w;

    bool isInfall = popType < 0.5;
    bool isStar = popType >= 0.5 && popType < 1.5;

    float r = rStart;
    float theta = baseTheta;
    float y = height0;
    float heat = 0.0;
    float lifeFade = 1.0;
    float stretch = 1.0;
    vec3 velLocal = vec3(0.0, 0.0, 0.0);

    if (isStar) {
      // Sweeping diagonal star-forming wing & H-II sparkles gently drifting inward
      float drift = uTime * speed * 0.14;
      r = max(rEnd, rStart - mod(drift * 65.0 + phase * 180.0, max(rStart - rEnd, 20.0)));
      float omega = 0.18 * pow(max(r / 240.0, 0.25), -0.95);
      theta = baseTheta - uTime * omega * speed * 0.45;
      y = height0 * (0.45 + 0.55 * clamp(r / max(rStart, 1.0), 0.0, 1.0));
      velLocal = vec3(sin(theta), 0.0, -cos(theta)) * 0.4;
      lifeFade = 0.72 + 0.28 * sin(uTime * (1.2 + aSeed * 1.8) + aSeed * 6.2831853);
      stretch = 1.0;
      heat = clamp(1.0 - (r - 120.0) / 980.0, 0.0, 1.0);
    } else {
      // Active Keplerian gravitational infall: v_phi ~ r^-0.5, radial acceleration inward
      float u = fract(phase + uTime * speed);
      float rCurve = pow(max(u, 0.0001), isInfall ? 0.78 : 0.85);
      r = mix(rStart, rEnd, rCurve);

      // Analytical spiral integration matching black-hole-shader.ts rotation sense (dTheta/dt < 0)
      float rRef = max(uOuterDiskRadius, 40.0);
      float invSqrtR = pow(max(r / rRef, 0.15), -0.5);
      float invSqrtStart = pow(max(rStart / rRef, 0.15), -0.5);
      float spiralTightness = isInfall ? 3.85 : 4.45;
      theta = baseTheta - spiralTightness * (invSqrtR - invSqrtStart) - uTime * speed * (isInfall ? 1.35 : 1.75);

      // Gas clouds collapse vertically toward the accretion plane as they fall in
      float collapse = smoothstep(0.0, 0.92, u);
      y = height0 * (1.0 - collapse * 0.88);

      // Instantaneous tangent velocity (inward radial + accelerating Keplerian azimuthal)
      float vr = -(isInfall ? 0.42 : 0.52) * pow(max(r / rRef, 0.2), -0.55);
      float vphi = -1.15 * pow(max(r / rRef, 0.2), -0.5);
      vec3 rHat = vec3(cos(theta), 0.0, sin(theta));
      vec3 pHat = vec3(-sin(theta), 0.0, cos(theta));
      velLocal = rHat * vr + pHat * vphi + vec3(0.0, -height0 * 0.006, 0.0);

      // Smooth fade-in from reservoir and fade into outer accretion disk rim
      lifeFade = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.84, 1.0, u));
      heat = clamp(1.0 - (r - rEnd) / max(rStart - rEnd, 1.0), 0.0, 1.0);
      // Spaghettification / velocity elongation intensifies closer to event horizon
      stretch = clamp(1.55 + (1.0 - clamp(r / 620.0, 0.0, 1.0)) * (isInfall ? 2.85 : 3.6), 1.3, 4.9);
    }

    vec3 localPos = vec3(cos(theta) * r, y, sin(theta) * r);
    vec4 mvPos = modelViewMatrix * vec4(localPos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // Project velocity vector into NDC screen space so fragment shader rotates streaks along infall trajectory
    vec4 mvAhead = modelViewMatrix * vec4(localPos + velLocal * 12.0, 1.0);
    vec4 clipAhead = projectionMatrix * mvAhead;
    vec2 ndcNow = gl_Position.xy / max(abs(gl_Position.w), 0.001);
    vec2 ndcAhead = clipAhead.xy / max(abs(clipAhead.w), 0.001);
    vec2 screenDelta = (ndcAhead - ndcNow) * vec2(max(uAspect, 0.25), 1.0);
    float sLen = length(screenDelta);
    vScreenDir = sLen > 0.0001 ? screenDelta / sLen : vec2(1.0, 0.0);

    // Exact shadow occlusion: never pierce or glint across the pitch-black #000000 shadow
    vec3 toPt = localPos - uLocalCamPos;
    float distPt = max(length(toPt), 0.001);
    vec3 rayDir = toPt / distPt;
    float projBH = dot(-uLocalCamPos, rayDir);
    float shadowMask = 1.0;
    if (projBH > 0.0) {
      vec3 closest = uLocalCamPos + rayDir * projBH;
      float impact = length(closest);
      // Mask behind the shadow strictly and soften right inside the shadow rim
      shadowMask = smoothstep(uHorizonRadius * 2.58, uHorizonRadius * 3.15, impact);
    }

    // Relativistic Doppler boost on the bottom-left (-X) approaching edge
    vec3 gasDir = normalize(vec3(localPos.z, 0.0, -localPos.x) + vec3(0.00001, 0.0, 0.0));
    float cosApp = dot(gasDir, -rayDir);
    float doppler = clamp(1.0 + cosApp * (0.28 + heat * 0.28), 0.68, 1.52);

    // Thermal heating color ramp: cool sapphire/amber far out -> fiery gold -> incandescent cream-white near disk
    vec3 col;
    if (isStar) {
      if (aSeed < 0.42) {
        col = vec3(0.62, 0.80, 1.0); // sapphire O/B wing star
      } else if (aSeed < 0.78) {
        col = vec3(1.0, 0.86, 0.62); // warm golden bulge star
      } else {
        col = vec3(1.0, 0.56, 0.62); // dusty-rose H-II knot sparkle
      }
    } else if (popType >= 1.5) {
      // Bright tidal stream feeding bottom-left approaching edge
      vec3 tCool = vec3(0.95, 0.52, 0.16);
      vec3 tHot = vec3(1.0, 0.94, 0.76);
      col = mix(tCool, tHot, smoothstep(0.18, 0.88, heat)) * doppler;
    } else {
      vec3 pFar = aSeed < 0.36 ? vec3(0.42, 0.64, 1.0) : (aSeed < 0.84 ? vec3(0.92, 0.52, 0.20) : vec3(0.92, 0.42, 0.50));
      vec3 pMid = vec3(1.0, 0.68, 0.24);
      vec3 pHot = vec3(1.0, 0.94, 0.74);
      col = mix(pFar, pMid, smoothstep(0.05, 0.55, heat));
      col = mix(col, pHot, smoothstep(0.55, 0.98, heat));
      col *= doppler;
    }

    float viewDist = max(1.0, -mvPos.z);
    float ptScale = isStar ? 120.0 : (popType >= 1.5 ? 210.0 : 185.0);
    float ptSize = (baseSize * uPixelRatio * ptScale) / viewDist;
    float maxPt = isStar ? 4.8 : (popType >= 1.5 ? 16.0 : 13.0);
    gl_PointSize = clamp(ptSize, 1.0, maxPt) * (shadowMask > 0.01 && uOpacity > 0.005 ? 1.0 : 0.0);

    vColor = col;
    vAlpha = lifeFade * shadowMask * uOpacity * (isStar ? 0.82 : (popType >= 1.5 ? 0.56 : 0.42));
    vStretch = stretch;
    vIsStar = isStar ? 1.0 : 0.0;
  }
`;

const INFALL_PARTICLES_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform int uSpectralMode;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vStretch;
  varying vec2 vScreenDir;
  varying float vIsStar;

  void main() {
    if (vAlpha <= 0.004) {
      discard;
    }

    // gl_PointCoord has y downward; flip y to match NDC vScreenDir (+y up)
    vec2 p = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y);

    float intensity = 0.0;
    if (vIsStar > 0.5) {
      float d2 = dot(p, p);
      if (d2 > 0.25) {
        discard;
      }
      intensity = exp(-46.0 * d2) * 0.95 + exp(-13.0 * sqrt(max(d2, 0.0))) * 0.24;
    } else {
      // Anisotropic spaghettified velocity streak aligned to instantaneous projected infall direction
      vec2 dir = normalize(vScreenDir + vec2(0.00001, 0.0));
      vec2 perp = vec2(-dir.y, dir.x);
      float along = dot(p, dir);
      float across = dot(p, perp);
      float wAcross = mix(10.0, 26.0, clamp((vStretch - 1.0) / 4.0, 0.0, 1.0));
      float gauss = exp(-(along * along * 11.5 + across * across * wAcross * wAcross * 0.16));
      // Taper gently before square sprite edge
      float edgeMask = 1.0 - smoothstep(0.32, 0.50, length(p));
      intensity = gauss * edgeMask;
      if (intensity <= 0.004) {
        discard;
      }
    }

    vec3 col = vColor;
    if (uSpectralMode == 1) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(0.96, 0.36, 0.08), vec3(1.0, 0.88, 0.58), clamp(lum * 1.1, 0.0, 1.0));
    } else if (uSpectralMode == 2) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(0.58, 0.20, 0.98), vec3(0.20, 0.94, 1.0), clamp(lum * 1.15, 0.0, 1.0));
    }

    gl_FragColor = vec4(clamp(col * intensity, vec3(0.0), vec3(2.1)), clamp(vAlpha * intensity, 0.0, 0.95));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Creates the volumetric galactic-center dust/gas infall nebula & Keplerian particle streams
 * surrounding Sagittarius A*, locked coplanar in XZ (0.0, 0.0, 0.0) flush with both the
 * raymarched black hole disc and the flat horizontal round Milky Way spiral disc.
 */
export function createGalacticCoreNebula(options: CoreNebulaOptions = {}): GalacticCoreNebulaInstance {
  const scaleFactor = options.scaleFactor ?? 300.0;
  const unitScale = Math.max(0.2, scaleFactor / 300.0);
  const horizonRadius = Math.max(0.5, options.horizonRadius ?? 13.5);
  const outerDiskRadius = Math.max(horizonRadius * 3.0, options.outerDiskRadius ?? 118.0);
  const iscoRadius = Math.max(horizonRadius * 1.6, options.iscoRadius ?? 31.5);
  const funnelInner = Math.max(iscoRadius * 2.5, outerDiskRadius * 0.80);
  const maxParticles = Math.max(600, Math.round(options.particleCount ?? 4200));

  const group = new THREE.Group();
  group.name = "GalacticCoreNebula";

  // Locked strictly coplanar in XZ (0, 0, 0) flush with SagittariusADiskFrame & Milky Way spiral disc
  const diskFrame = new THREE.Group();
  diskFrame.name = "CoreNebulaDiskFrame";
  diskFrame.rotation.set(0.0, 0.0, 0.0);
  group.add(diskFrame);

  // Coplanar horizontal XZ galactic-center cloud sheets (centered at origin, zero upright slabs)
  const backdropGroup = new THREE.Group();
  backdropGroup.name = "NebulaBackdrop";
  backdropGroup.rotation.set(0.0, 0.0, 0.0);
  group.add(backdropGroup);

  const backdropTexA = createBackdropNebulaTexture(4099);
  const backdropTexB = createBackdropNebulaTexture(8171);
  const dustTexA = createDustLaneTexture(2309);
  const dustTexB = createDustLaneTexture(6143);

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];
  const disposableTextures: THREE.Texture[] = [backdropTexA, backdropTexB, dustTexA, dustTexB];

  // --- 1. Coplanar Horizontal Backdrop Clouds in XZ (renderOrder = -4) ---
  // Centered at (0, y, 0) with symmetric round radial feathering to blend smoothly into the round Milky Way disc
  const backdropGeoA = new THREE.PlaneGeometry(1800 * unitScale, 1800 * unitScale, 16, 16);
  disposableGeometries.push(backdropGeoA);

  const backdropMatA = new THREE.ShaderMaterial({
    vertexShader: BACKDROP_VERTEX_SHADER,
    fragmentShader: BACKDROP_FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: backdropTexA },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.90 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(backdropMatA);

  const backdropMeshA = new THREE.Mesh(backdropGeoA, backdropMatA);
  backdropMeshA.name = "OuterBackdropPrimaryXZ";
  backdropMeshA.position.set(0, -1.2 * unitScale, 0);
  backdropMeshA.rotation.set(-Math.PI * 0.5, 0.0, 0.0);
  backdropMeshA.renderOrder = -4;
  backdropGroup.add(backdropMeshA);

  const backdropGeoB = new THREE.PlaneGeometry(1480 * unitScale, 1480 * unitScale, 12, 12);
  disposableGeometries.push(backdropGeoB);

  const backdropMatB = new THREE.ShaderMaterial({
    vertexShader: BACKDROP_VERTEX_SHADER,
    fragmentShader: BACKDROP_FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: backdropTexB },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.54 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(backdropMatB);

  const backdropMeshB = new THREE.Mesh(backdropGeoB, backdropMatB);
  backdropMeshB.name = "OuterBackdropWingXZ";
  backdropMeshB.position.set(0, -2.4 * unitScale, 0);
  backdropMeshB.rotation.set(-Math.PI * 0.5, 0.0, 0.85);
  backdropMeshB.renderOrder = -4;
  backdropGroup.add(backdropMeshB);

  // --- 2. Coplanar Dark Sepia / Espresso Molecular Dust Lanes in XZ (renderOrder = -3) ---
  const dustGeoPrimary = new THREE.PlaneGeometry(1420 * unitScale, 1420 * unitScale, 12, 12);
  disposableGeometries.push(dustGeoPrimary);

  const dustMatPrimary = new THREE.ShaderMaterial({
    vertexShader: BACKDROP_VERTEX_SHADER,
    fragmentShader: DUST_LANE_FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: dustTexA },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.88 },
      uDriftSpeed: { value: 0.045 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(dustMatPrimary);

  const dustMeshPrimary = new THREE.Mesh(dustGeoPrimary, dustMatPrimary);
  dustMeshPrimary.name = "DarkSepiaDustRiftPrimaryXZ";
  dustMeshPrimary.position.set(0, -0.8 * unitScale, 0);
  dustMeshPrimary.rotation.set(-Math.PI * 0.5, 0.0, 0.42);
  dustMeshPrimary.renderOrder = -3;
  backdropGroup.add(dustMeshPrimary);

  const dustGeoSecondary = new THREE.PlaneGeometry(1180 * unitScale, 1180 * unitScale, 12, 12);
  disposableGeometries.push(dustGeoSecondary);

  const dustMatSecondary = new THREE.ShaderMaterial({
    vertexShader: BACKDROP_VERTEX_SHADER,
    fragmentShader: DUST_LANE_FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: dustTexB },
      uTime: { value: 0.0 },
      uOpacity: { value: 0.68 },
      uDriftSpeed: { value: 0.06 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(dustMatSecondary);

  const dustMeshSecondary = new THREE.Mesh(dustGeoSecondary, dustMatSecondary);
  dustMeshSecondary.name = "DarkSepiaDustRiftSecondaryXZ";
  dustMeshSecondary.position.set(0, -1.6 * unitScale, 0);
  dustMeshSecondary.rotation.set(-Math.PI * 0.5, 0.0, -0.65);
  dustMeshSecondary.renderOrder = -3;
  backdropGroup.add(dustMeshSecondary);

  // Mid-scale flat dark dust veil coplanar with the equatorial funnel for rich relief
  const diskDustGeo = createFunnelGeometry(outerDiskRadius * 1.18, 920 * unitScale, 20, 64, 18 * unitScale, 0.9 * unitScale, 6 * unitScale);
  disposableGeometries.push(diskDustGeo);
  const diskDustMesh = new THREE.Mesh(diskDustGeo, dustMatSecondary);
  diskDustMesh.name = "FunnelDustVeil";
  diskDustMesh.renderOrder = -3;
  diskDustMesh.rotation.y = 0.85;
  diskFrame.add(diskDustMesh);

  // --- 3. Inward-Spiraling Volumetric Gas Funnel & Streams in XZ (renderOrder = -2) ---
  const funnelGeoMain = createFunnelGeometry(funnelInner, 1180 * unitScale, 44, 128, 24 * unitScale, 0, 8 * unitScale);
  disposableGeometries.push(funnelGeoMain);

  const funnelMatMain = new THREE.ShaderMaterial({
    vertexShader: INFALL_FUNNEL_VERTEX_SHADER,
    fragmentShader: INFALL_FUNNEL_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uInnerRadius: { value: funnelInner },
      uOuterRadius: { value: 1180.0 * unitScale },
      uOpacity: { value: 0.94 },
      uLevelT: { value: 0.0 },
      uLayerSeed: { value: 0.15 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(funnelMatMain);

  const funnelMeshMain = new THREE.Mesh(funnelGeoMain, funnelMatMain);
  funnelMeshMain.name = "InfallFunnelPrimary";
  funnelMeshMain.renderOrder = -2;
  diskFrame.add(funnelMeshMain);

  // Secondary coplanar offset funnel shell (Y-rotated only, zero tilt crossing XZ)
  const funnelGeoSkirt = createFunnelGeometry(outerDiskRadius * 0.98, 920 * unitScale, 28, 96, 32 * unitScale, -1.5 * unitScale, 10 * unitScale);
  disposableGeometries.push(funnelGeoSkirt);

  const funnelMatSkirt = new THREE.ShaderMaterial({
    vertexShader: INFALL_FUNNEL_VERTEX_SHADER,
    fragmentShader: INFALL_FUNNEL_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uInnerRadius: { value: outerDiskRadius * 0.98 },
      uOuterRadius: { value: 920.0 * unitScale },
      uOpacity: { value: 0.56 },
      uLevelT: { value: 0.0 },
      uLayerSeed: { value: 1.73 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending
  });
  disposableMaterials.push(funnelMatSkirt);

  const funnelMeshSkirt = new THREE.Mesh(funnelGeoSkirt, funnelMatSkirt);
  funnelMeshSkirt.name = "InfallFunnelSkirt";
  funnelMeshSkirt.rotation.set(0.0, 0.9, 0.0);
  funnelMeshSkirt.renderOrder = -2;
  diskFrame.add(funnelMeshSkirt);

  // --- 4. Real-Physics Gravitational Infall Particles (single draw call, renderOrder = -1) ---
  // Stratified ordering so setTier() drawRange proportionally preserves infall wisps, stars, & tidal stream!
  const rng = mulberry32(43279);
  const posDummy = new Float32Array(maxParticles * 3);
  const orbitAttr = new Float32Array(maxParticles * 4);
  const motionAttr = new Float32Array(maxParticles * 4);
  const seedAttr = new Float32Array(maxParticles);

  for (let i = 0; i < maxParticles; i += 1) {
    // Population mix across every slice: 52% infall embers, 29% star sparkles, 19% tidal stream ring
    const slot = i % 100;
    const popType = slot < 52 ? 0 : slot < 81 ? 1 : 2;

    let rStart = 0;
    let rEnd = 0;
    let baseTheta = 0;
    let height0 = 0;
    let speed = 0;
    let size = 0;

    if (popType === 0) {
      // Logarithmic/Keplerian infall gas wisps & plasma embers distributed symmetrically around XZ
      rStart = 320 + Math.pow(rng(), 0.85) * 920;
      rEnd = Math.max(outerDiskRadius * 0.80, 92) + rng() * 34;
      baseTheta = rng() * Math.PI * 2;
      height0 = (rng() + rng() - 1.0) * (12 + (rStart / 1200) * 62);
      speed = 0.032 + rng() * 0.048;
      size = 0.72 + Math.pow(rng(), 1.4) * 1.85;
    } else if (popType === 1) {
      // Crisp outer star-forming & H-II sparkles distributed symmetrically across the flat round disc
      rStart = 220 + Math.pow(rng(), 0.72) * 1160;
      rEnd = Math.max(185, rStart - 160);
      baseTheta = rng() * Math.PI * 2;
      height0 = (rng() + rng() - 1.0) * (18 + (rStart / 1200) * 85);
      speed = 0.025 + rng() * 0.035;
      size = 0.45 + Math.pow(rng(), 2.2) * 1.15;
    } else {
      // Faint tidal dust-stream ring feeding bright matter into the bottom-left (-X) approaching edge
      rStart = 210 + rng() * 290;
      rEnd = Math.max(outerDiskRadius * 0.84, 98) + rng() * 20;
      // Concentrate along arc sweeping around toward -X (theta ~ PI)
      baseTheta = Math.PI + (rng() - 0.5) * 1.65 + (rng() < 0.35 ? Math.PI : 0);
      height0 = (rng() - 0.5) * 24;
      speed = 0.048 + rng() * 0.044;
      size = 0.85 + rng() * 1.65;
    }

    const i4 = i * 4;
    orbitAttr[i4] = rStart;
    orbitAttr[i4 + 1] = rEnd;
    orbitAttr[i4 + 2] = baseTheta;
    orbitAttr[i4 + 3] = height0;

    motionAttr[i4] = rng();
    motionAttr[i4 + 1] = speed;
    motionAttr[i4 + 2] = size;
    motionAttr[i4 + 3] = popType;

    seedAttr[i] = rng();
  }

  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute("position", new THREE.BufferAttribute(posDummy, 3));
  particleGeo.setAttribute("aOrbit", new THREE.BufferAttribute(orbitAttr, 4));
  particleGeo.setAttribute("aMotion", new THREE.BufferAttribute(motionAttr, 4));
  particleGeo.setAttribute("aSeed", new THREE.BufferAttribute(seedAttr, 1));
  particleGeo.setDrawRange(0, maxParticles);
  disposableGeometries.push(particleGeo);

  const particleMat = new THREE.ShaderMaterial({
    vertexShader: INFALL_PARTICLES_VERTEX_SHADER,
    fragmentShader: INFALL_PARTICLES_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uLocalCamPos: { value: new THREE.Vector3(0, 0, 350) },
      uCamDist: { value: 350.0 },
      uHorizonRadius: { value: horizonRadius },
      uOuterDiskRadius: { value: outerDiskRadius },
      uPixelRatio: { value: Math.min(typeof window !== "undefined" ? window.devicePixelRatio : 1, 2.0) },
      uAspect: { value: typeof window !== "undefined" ? window.innerWidth / Math.max(window.innerHeight, 1) : 16 / 9 },
      uOpacity: { value: 0.92 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending
  });
  disposableMaterials.push(particleMat);

  const particles = new THREE.Points(particleGeo, particleMat);
  particles.name = "CoreInfallParticles";
  particles.frustumCulled = false;
  particles.renderOrder = -1;
  diskFrame.add(particles);

  // Tier scaling state (so update() multiplies cleanly with distance fade)
  let tierBackdropScale = 1.0;
  let tierDustScale = 1.0;
  let tierFunnelScale = 1.0;
  let tierSkirtScale = 1.0;
  let tierParticleScale = 1.0;

  const localCamPos = new THREE.Vector3();
  const baseBackdropA = 0.90;
  const baseBackdropB = 0.54;
  const baseDustPrimary = 0.88;
  const baseDustSecondary = 0.68;
  const baseFunnelMain = 0.94;
  const baseFunnelSkirt = 0.56;

  return {
    group,
    update: (elapsed: number, cameraPos: THREE.Vector3) => {
      const camDist = cameraPos.length();

      // Locked strictly coplanar in XZ (0, 0, 0) flush with SagittariusADiskFrame & Milky Way spiral disc
      diskFrame.rotation.set(0.0, 0.0, 0.0);
      diskFrame.updateMatrixWorld(true);
      localCamPos.copy(cameraPos);
      diskFrame.worldToLocal(localCamPos);
      backdropGroup.rotation.set(0.0, 0.0, 0.0);

      // Soften outer funnel & peak HDR progressively on zoom-out (620 -> 1850)
      const levelT = smoothstepJS(620.0, 1850.0, camDist);

      // Fade coplanar backdrop & dust lanes cleanly to 0 early (580 -> 1350)
      const backdropWeight = 1.0 - smoothstepJS(580.0, 1350.0, camDist);

      // Fade infall funnel & particles strictly to 0 by camDist = 1750 so zero glow stacks on the Milky Way disc
      const funnelWeight = 1.0 - smoothstepJS(580.0, 1750.0, camDist);

      const backdropFadeA = backdropWeight * baseBackdropA * tierBackdropScale;
      const backdropFadeB = backdropWeight * baseBackdropB * tierBackdropScale;
      const dustFadeA = backdropWeight * baseDustPrimary * tierDustScale;
      const dustFadeB = backdropWeight * baseDustSecondary * tierDustScale;
      const funnelMainFade = funnelWeight * baseFunnelMain * tierFunnelScale;
      const funnelSkirtFade = funnelWeight * baseFunnelSkirt * tierSkirtScale;
      const particleFade = funnelWeight * 0.92 * tierParticleScale;

      backdropMatA.uniforms.uTime.value = elapsed;
      backdropMatA.uniforms.uOpacity.value = backdropFadeA;
      backdropMatB.uniforms.uTime.value = elapsed;
      backdropMatB.uniforms.uOpacity.value = backdropFadeB;

      dustMatPrimary.uniforms.uTime.value = elapsed;
      dustMatPrimary.uniforms.uOpacity.value = dustFadeA;
      dustMatSecondary.uniforms.uTime.value = elapsed;
      dustMatSecondary.uniforms.uOpacity.value = dustFadeB;

      funnelMatMain.uniforms.uTime.value = elapsed;
      funnelMatMain.uniforms.uOpacity.value = funnelMainFade;
      funnelMatMain.uniforms.uLevelT.value = levelT;
      funnelMatSkirt.uniforms.uTime.value = elapsed;
      funnelMatSkirt.uniforms.uOpacity.value = funnelSkirtFade;
      funnelMatSkirt.uniforms.uLevelT.value = levelT;

      particleMat.uniforms.uTime.value = elapsed;
      particleMat.uniforms.uLocalCamPos.value.copy(localCamPos);
      particleMat.uniforms.uCamDist.value = camDist;
      particleMat.uniforms.uOpacity.value = particleFade;
      if (typeof window !== "undefined") {
        particleMat.uniforms.uAspect.value = window.innerWidth / Math.max(window.innerHeight, 1);
      }

      // Skip draw calls entirely when faded out (< 0.004) so overview has zero overdraw or seams
      backdropMeshA.visible = backdropFadeA > 0.004;
      backdropMeshB.visible = backdropFadeB > 0.004;
      dustMeshPrimary.visible = dustFadeA > 0.004;
      dustMeshSecondary.visible = dustFadeB > 0.004;
      diskDustMesh.visible = dustFadeB > 0.004;
      funnelMeshMain.visible = funnelMainFade > 0.004;
      funnelMeshSkirt.visible = funnelSkirtFade > 0.004;
      particles.visible = particleFade > 0.004;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      const m = Math.max(0, Math.min(2, Math.round(mode)));
      backdropMatA.uniforms.uSpectralMode.value = m;
      backdropMatB.uniforms.uSpectralMode.value = m;
      dustMatPrimary.uniforms.uSpectralMode.value = m;
      dustMatSecondary.uniforms.uSpectralMode.value = m;
      funnelMatMain.uniforms.uSpectralMode.value = m;
      funnelMatSkirt.uniforms.uSpectralMode.value = m;
      particleMat.uniforms.uSpectralMode.value = m;
    },
    setTier: (tier: CoreNebulaQualityTier) => {
      if (tier === "LOW") {
        particleGeo.setDrawRange(0, Math.round(maxParticles * 0.34));
        tierBackdropScale = 0.85;
        tierDustScale = 0.45;
        tierFunnelScale = 0.86;
        tierSkirtScale = 0.0;
        tierParticleScale = 0.82;
      } else if (tier === "MEDIUM") {
        particleGeo.setDrawRange(0, Math.round(maxParticles * 0.65));
        tierBackdropScale = 0.94;
        tierDustScale = 0.78;
        tierFunnelScale = 0.94;
        tierSkirtScale = 0.55;
        tierParticleScale = 0.92;
      } else {
        particleGeo.setDrawRange(0, maxParticles);
        tierBackdropScale = 1.0;
        tierDustScale = 1.0;
        tierFunnelScale = 1.0;
        tierSkirtScale = 1.0;
        tierParticleScale = 1.0;
      }
    },
    dispose: () => {
      disposableGeometries.forEach((g) => g.dispose());
      disposableMaterials.forEach((m) => m.dispose());
      disposableTextures.forEach((t) => t.dispose());
    }
  };
}
