import * as THREE from "three";
import { clamp01, fbm2D, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface TrappistSystemInstance {
  group: THREE.Group;
  worldPosition: THREE.Vector3;
  beaconPosition: THREE.Vector3;
  cameraPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  starRadius: number;
  getStarWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  getOcclusionBodies: () => Array<{ worldPos: THREE.Vector3; radius: number }>;
  update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
}

// True Galactic direction of TRAPPIST-1 from Sol: l = 69.7 deg, b = -56.6 deg (40.6 LY)
function getTrappistDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(69.7);
  const b = THREE.MathUtils.degToRad(-56.6);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const M8V_STAR_VS = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vObjPos;
  void main() {
    vObjPos = normalize(position);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const M8V_STAR_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform int uSpectralMode;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vObjPos;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(2.9, -1.5, 2.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.35);

    vec3 p = vObjPos * 4.8 + vec3(uTime * 0.042, -uTime * 0.024, uTime * 0.032);
    float gran = fbm3(p * 1.75);
    float fine = fbm3(p * 4.0 + vec3(gran * 1.3));
    float cell = clamp(gran * 0.58 + fine * 0.42, 0.0, 1.0);
    float spots = smoothstep(0.66, 0.84, fbm3(vObjPos * 3.5 + vec3(-1.4, 2.1, 0.9) + uTime * 0.015));

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.08, 0.02, 0.28), vec3(0.55, 0.18, 0.96), smoothstep(0.20, 0.68, cell));
      col = mix(col, vec3(0.28, 0.92, 1.0), clamp(smoothstep(0.64, 0.92, cell) * 0.82 + limb * 0.5, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.24, 0.018, 0.006), vec3(0.96, 0.28, 0.04), smoothstep(0.20, 0.68, cell));
      col = mix(col, vec3(1.0, 0.78, 0.36), smoothstep(0.62, 0.94, cell) * 0.85);
    } else {
      // Deep ruby-crimson ultra-cool M8V dwarf matching uploaded reference
      vec3 cSpot = vec3(0.26, 0.016, 0.006);
      vec3 cRuby = vec3(0.76, 0.09, 0.020);
      vec3 cFire = vec3(1.0, 0.36, 0.065);
      vec3 cHot = vec3(1.0, 0.78, 0.34);
      col = mix(cRuby, cFire, smoothstep(0.24, 0.72, cell));
      col = mix(col, cHot, smoothstep(0.66, 0.95, cell) * 0.82);
      col = mix(col, cSpot, spots * 0.78);
      col += vec3(1.0, 0.30, 0.08) * limb * 0.72;
    }

    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

const LAVA_ROCK_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uAlbedo;
  uniform sampler2D uLava;
  uniform vec3 uStarWorldPos;
  uniform int uSpectralMode;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uStarWorldPos - vWorldPos);
    float ndl = dot(N, L);
    float dayMask = smoothstep(-0.18, 0.25, ndl);
    vec3 alb = texture2D(uAlbedo, vUv).rgb;
    float crack = texture2D(uLava, vUv).r;
    vec3 tint = uSpectralMode == 2 ? vec3(0.62, 0.86, 1.0) : vec3(1.10, 0.70, 0.50);
    vec3 col = alb * tint * (0.09 + max(ndl, 0.0) * 1.22);
    vec3 glow = uSpectralMode == 2 ? vec3(0.26, 0.90, 1.0) : vec3(1.0, 0.34, 0.06);
    col += glow * crack * (0.35 + 0.65 * dayMask) * 1.35;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const LAVA_ROCK_VS = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const TRAPPIST_E_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uAlbedo;
  uniform sampler2D uClouds;
  uniform vec3 uStarWorldPos;
  uniform int uSpectralMode;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uStarWorldPos - vWorldPos);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float ndl = dot(N, L);
    float dayMask = smoothstep(-0.22, 0.28, ndl);
    float diff = max(ndl, 0.0);

    vec3 alb = texture2D(uAlbedo, vUv).rgb;
    vec4 cl = texture2D(uClouds, vUv);

    vec3 starTint = uSpectralMode == 2 ? vec3(0.68, 0.88, 1.0) : vec3(1.06, 0.82, 0.68);
    vec3 col = alb * starTint * (0.14 + diff * 1.24);

    // Subtle specular gleam on sapphire oceans
    vec3 H = normalize(L + V);
    float isOcean = smoothstep(0.45, 0.25, alb.r) * smoothstep(0.28, 0.56, alb.b);
    col += vec3(1.0, 0.78, 0.60) * pow(max(dot(N, H), 0.0001), 32.0) * isOcean * dayMask * 0.42;

    // Ivory-pink terminator clouds
    vec3 cloudCol = mix(vec3(0.32, 0.44, 0.66), vec3(1.0, 0.90, 0.86), smoothstep(-0.2, 0.42, ndl));
    col = mix(col, cloudCol * (0.34 + 0.74 * dayMask), cl.a * 0.58);

    // Delicate twilight glow + sapphire atmospheric Fresnel rim
    float tTerm = ndl * 4.5;
    col += vec3(0.95, 0.42, 0.30) * exp(-(tTerm * tTerm)) * 0.14;
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.3);
    col += mix(vec3(0.38, 0.68, 1.0), vec3(0.96, 0.64, 0.52), dayMask) * fresnel * (0.36 + dayMask * 0.36);

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createTrappistGravityGridMaterial(maxRadius = 52.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.32 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uEPos: { value: new THREE.Vector2(-15, 14) },
      uGPos: { value: new THREE.Vector2(30, -3) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uEPos;
      uniform vec2 uGPos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 center, float strength, float radiusSq) {
        vec2 d = p - center;
        return -strength / (1.0 + dot(d, d) / radiusSq);
      }

      void main() {
        vec2 xz = vec2(position.x, -position.y);
        vec2 dStar = xz - uStarPos;
        float rStarSq = dot(dStar, dStar);
        float rNorm = clamp(sqrt(rStarSq) / uMaxRadius, 0.0, 1.0);

        float starCurve = -5.0 * pow(max(1.0 - rNorm, 0.0001), 1.48);
        float starThroat = -2.2 / (1.0 + rStarSq / 24.0);
        float y = starCurve + starThroat + well(xz, uEPos, 1.35, 9.0) + well(xz, uGPos, 0.95, 8.0);

        vWorldXZ = xz;
        vDepth = clamp(-y / 8.2, 0.0, 1.0);

        vec3 displaced = vec3(position.x, position.y, y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform vec3 uColor;
      uniform vec3 uWellColor;
      uniform float uMaxRadius;
      uniform float uOpacity;
      uniform float uLinearTarget;

      in vec2 vWorldXZ;
      in float vDepth;

      out vec4 fragColor;

      float gridLine(vec2 p, float cellSize, float linePx) {
        vec2 coord = p / cellSize;
        vec2 fw = max(fwidth(coord), vec2(0.0001));
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / fw;
        float dist = min(grid.x, grid.y);
        float line = 1.0 - smoothstep(0.0, linePx, dist);
        float densityFade = 1.0 - smoothstep(0.45, 0.95, max(fw.x, fw.y));
        return line * densityFade;
      }

      void main() {
        float r = length(vWorldXZ);
        if (r > uMaxRadius) discard;

        float weave = gridLine(vWorldXZ, 2.2, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.72, uMaxRadius, r);
        float innerCut = smoothstep(2.4, 4.8, r);

        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.15, 0.0, 1.0));
        float wellBoost = 0.65 + vDepth * 0.58;
        float alpha = clamp(weave * outerFade * innerCut * wellBoost * uOpacity, 0.0, 0.58);
        if (alpha < 0.005) discard;

        if (uLinearTarget > 0.5) {
          col = pow(max(col, vec3(0.0001)), vec3(2.2));
          alpha = pow(max(alpha, 0.0001), 1.65);
        }
        fragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function generateTrappistETextures(): { albedo: THREE.CanvasTexture; clouds: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;
  const cA = document.createElement("canvas");
  cA.width = w;
  cA.height = h;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);

  const cC = document.createElement("canvas");
  cC.width = w;
  cC.height = h;
  const ctxC = cC.getContext("2d")!;
  const imgC = ctxC.createImageData(w, h);

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2.0;
    for (let px = 0; px < w; px += 1) {
      const lon = (px / w) * Math.PI * 2;
      const sx = Math.cos(lat) * Math.cos(lon) * 2.7;
      const sy = Math.sin(lat) * 2.7;
      const sz = Math.cos(lat) * Math.sin(lon) * 2.7;
      const cont = fbm2D(sx + 2.3, sz + sy * 1.3 - 1.8, 5, 1409);
      const det = fbm2D(sx * 2.8 - 1.9, sz * 2.8 + sy * 2.0, 4, 1423);
      const ice = smoothstep(0.68, 0.88, absLat + (cont - 0.5) * 0.25);

      let R = 0;
      let G = 0;
      let B = 0;
      if (cont > 0.50) {
        // Dark basaltic continents & muted bronze highlands
        const hgt = clamp01((cont - 0.50) / 0.34);
        R = 0.22 + hgt * 0.28 + det * 0.10;
        G = 0.20 + hgt * 0.22 + det * 0.08;
        B = 0.16 + hgt * 0.14 + det * 0.06;
      } else {
        // Deep sapphire ocean
        R = 0.06 + det * 0.07;
        G = 0.16 + det * 0.16;
        B = 0.34 + det * 0.28;
      }
      R = R * (1 - ice * 0.85) + 0.90 * ice * 0.85;
      G = G * (1 - ice * 0.85) + 0.93 * ice * 0.85;
      B = B * (1 - ice * 0.85) + 0.98 * ice * 0.85;

      const cl = fbm2D(sx * 2.1 + cont * 0.7, sz * 2.1 + sy * 1.4 + 4.8, 4, 1433);
      const clA = clamp01(smoothstep(0.45, 0.78, cl) * (0.72 + absLat * 0.25));

      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(clamp01(R) * 255);
      imgA.data[i + 1] = Math.round(clamp01(G) * 255);
      imgA.data[i + 2] = Math.round(clamp01(B) * 255);
      imgA.data[i + 3] = 255;

      imgC.data[i] = 248;
      imgC.data[i + 1] = 236;
      imgC.data[i + 2] = 232;
      imgC.data[i + 3] = Math.round(clA * 255);
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxC.putImageData(imgC, 0, 0);
  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const clouds = new THREE.CanvasTexture(cC);
  clouds.colorSpace = THREE.SRGBColorSpace;
  clouds.anisotropy = 8;
  return { albedo, clouds };
}

function generateLavaRockTextures(cA: string, cB: string, seed: number): { albedo: THREE.CanvasTexture; lava: THREE.CanvasTexture } {
  const w = 512;
  const h = 256;
  const ca = document.createElement("canvas");
  ca.width = w;
  ca.height = h;
  const ctxA = ca.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);

  const cl = document.createElement("canvas");
  cl.width = w;
  cl.height = h;
  const ctxL = cl.getContext("2d")!;
  const imgL = ctxL.createImageData(w, h);

  const col0 = new THREE.Color(cA);
  const col1 = new THREE.Color(cB);
  const out = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const lat = (py / h - 0.5) * Math.PI;
    for (let px = 0; px < w; px += 1) {
      const lon = (px / w) * Math.PI * 2;
      const sx = Math.cos(lat) * Math.cos(lon) * 3.4;
      const sy = Math.sin(lat) * 3.4;
      const sz = Math.cos(lat) * Math.sin(lon) * 3.4;
      const n = fbm2D(sx + 1.1, sz + sy * 1.4 - 0.9, 4, seed);
      const crk = fbm2D(sx * 3.8 + 2.1, sz * 3.8 - sy * 2.3, 4, seed + 17);
      out.copy(col0).lerp(col1, clamp01(smoothstep(0.24, 0.78, n)));
      const crack = (1.0 - smoothstep(0.0, 0.045, Math.abs(crk - 0.5))) * smoothstep(0.32, 0.75, 1.0 - n);
      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(out.r * 255);
      imgA.data[i + 1] = Math.round(out.g * 255);
      imgA.data[i + 2] = Math.round(out.b * 255);
      imgA.data[i + 3] = 255;
      const lv = Math.round(clamp01(crack * 1.5) * 255);
      imgL.data[i] = lv;
      imgL.data[i + 1] = lv;
      imgL.data[i + 2] = lv;
      imgL.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxL.putImageData(imgL, 0, 0);
  const albedo = new THREE.CanvasTexture(ca);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const lava = new THREE.CanvasTexture(cl);
  lava.anisotropy = 8;
  return { albedo, lava };
}

function generateSimpleRockTexture(cA: string, cB: string, seed: number): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const w = 512;
  const h = 256;
  const ca = document.createElement("canvas");
  ca.width = w;
  ca.height = h;
  const ctxA = ca.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);
  const cb = document.createElement("canvas");
  cb.width = w;
  cb.height = h;
  const ctxB = cb.getContext("2d")!;
  const imgB = ctxB.createImageData(w, h);
  const col0 = new THREE.Color(cA);
  const col1 = new THREE.Color(cB);
  const out = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const lat = (py / h - 0.5) * Math.PI;
    for (let px = 0; px < w; px += 1) {
      const lon = (px / w) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.1 + 1.4, Math.sin(lon) * Math.cos(lat) * 3.1 + Math.sin(lat) * 2.2, 5, seed);
      const t = clamp01(smoothstep(0.24, 0.78, n));
      out.copy(col0).lerp(col1, t);
      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(out.r * 255);
      imgA.data[i + 1] = Math.round(out.g * 255);
      imgA.data[i + 2] = Math.round(out.b * 255);
      imgA.data[i + 3] = 255;
      const bv = Math.round(t * 255);
      imgB.data[i] = bv;
      imgB.data[i + 1] = bv;
      imgB.data[i + 2] = bv;
      imgB.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxB.putImageData(imgB, 0, 0);
  const albedo = new THREE.CanvasTexture(ca);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(cb);
  bump.anisotropy = 8;
  return { albedo, bump };
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#cad4e2"): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const segs = 192;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity, depthWrite: false })
  );
}

/**
 * Full 3D TRAPPIST-1 system (40.6 LY from Sol, ultra-cool M8V red dwarf with 7 Earth-sized worlds):
 * - Ruby-crimson M8V dwarf star with camera glare
 * - All 7 confirmed worlds (b, c lava-fissured; d terracotta; e hero sapphire ocean; f pale frost; g steel-blue ocean; h ice)
 * - Minimal grey spacetime gravity net matching Solar System parity
 */
export function createTrappistSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): TrappistSystemInstance {
  const dir = getTrappistDirection();
  // Exact proportional local scale vs Proxima (4.24 LY -> 1850): 40.6 LY -> 17713 units
  // Macro beacon slightly log-compressed so it remains visible inside the Galaxy View framing
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 17713);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 1080);

  const group = new THREE.Group();
  group.name = "Trappist1System";
  group.position.copy(worldPosition);

  const starRadius = 4.6;
  const starLight = new THREE.PointLight("#ff7c4c", 3.6, 220, 0.18);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#48648e", "#120c0c", 0.28));

  // Local crisp #000000-backed starfield
  const sfCount = 2400;
  let seed = 40601;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 130 + rng() * 320;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.16 ? "#ffe2b8" : roll < 0.40 ? "#bfd8ff" : "#f4f6fc");
    const dim = 0.28 + Math.pow(rng(), 2.3) * 0.72;
    sfCol[i * 3] = tint.r * dim;
    sfCol[i * 3 + 1] = tint.g * dim;
    sfCol[i * 3 + 2] = tint.b * dim;
  }
  const sfGeo = new THREE.BufferGeometry();
  sfGeo.setAttribute("position", new THREE.BufferAttribute(sfPos, 3));
  sfGeo.setAttribute("color", new THREE.BufferAttribute(sfCol, 3));
  group.add(
    new THREE.Points(
      sfGeo,
      new THREE.PointsMaterial({
        map: starSprite,
        size: 1.4,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.88,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  // Ruby-red ultra-cool M8V dwarf
  const starMat = new THREE.ShaderMaterial({
    vertexShader: M8V_STAR_VS,
    fragmentShader: M8V_STAR_FS,
    uniforms: { uTime: { value: 0 }, uSpectralMode: { value: 0 } }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ff4418",
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 4.0, starRadius * 4.0, 1);
  group.add(corona);

  // 7 ultra-thin hairline concentric orbital tracks
  const orbits = [8.2, 11.8, 15.6, 20.6, 25.4, 30.8, 36.6];
  orbits.forEach((r, idx) => group.add(createOrbitLoop(r, idx === 3 ? 0.30 : 0.20, idx === 3 ? "#9cc8ec" : "#c0c6d2")));

  // Minimal grey spacetime gravity net matching Solar System parity
  const gridMat = createTrappistGravityGridMaterial(52.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(106, 106, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.8;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // 7 Earth-sized worlds (b, c, d, e hero, f, g, h)
  const bTex = generateLavaRockTextures("#5e4b40", "#9c806a", 1501);
  const bMat = new THREE.ShaderMaterial({
    vertexShader: LAVA_ROCK_VS,
    fragmentShader: LAVA_ROCK_FS,
    uniforms: { uAlbedo: { value: bTex.albedo }, uLava: { value: bTex.lava }, uStarWorldPos: { value: worldPosition.clone() }, uSpectralMode: { value: 0 } }
  });
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(1.08, 36, 36), bMat);
  group.add(bMesh);

  const cTex = generateLavaRockTextures("#3b2824", "#724438", 1511);
  const cMat = new THREE.ShaderMaterial({
    vertexShader: LAVA_ROCK_VS,
    fragmentShader: LAVA_ROCK_FS,
    uniforms: { uAlbedo: { value: cTex.albedo }, uLava: { value: cTex.lava }, uStarWorldPos: { value: worldPosition.clone() }, uSpectralMode: { value: 0 } }
  });
  const cMesh = new THREE.Mesh(new THREE.SphereGeometry(1.16, 36, 36), cMat);
  group.add(cMesh);

  const dTex = generateSimpleRockTexture("#583024", "#a86248", 1523);
  const dMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.06, 36, 36),
    new THREE.MeshStandardMaterial({ map: dTex.albedo, bumpMap: dTex.bump, bumpScale: 0.04, roughness: 0.90 })
  );
  group.add(dMesh);

  // Hero TRAPPIST-1e (foreground-left sapphire ocean & basaltic continents)
  const eTex = generateTrappistETextures();
  const eMat = new THREE.ShaderMaterial({
    vertexShader: LAVA_ROCK_VS,
    fragmentShader: TRAPPIST_E_FS,
    uniforms: { uAlbedo: { value: eTex.albedo }, uClouds: { value: eTex.clouds }, uStarWorldPos: { value: worldPosition.clone() }, uSpectralMode: { value: 0 } }
  });
  const eRoot = new THREE.Group();
  const eMesh = new THREE.Mesh(new THREE.SphereGeometry(2.85, 64, 64), eMat);
  eRoot.add(eMesh);
  eRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.96, 36, 36), createAtmosphereMaterial("#7ab8ff", 0.28, 3.4)));
  group.add(eRoot);

  const fTex = generateSimpleRockTexture("#5d5658", "#d2c4be", 1531);
  const fMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 40, 40),
    new THREE.MeshStandardMaterial({ map: fTex.albedo, bumpMap: fTex.bump, bumpScale: 0.04, roughness: 0.86 })
  );
  group.add(fMesh);

  const gTex = generateSimpleRockTexture("#304a68", "#a4cbe2", 1543);
  const gRoot = new THREE.Group();
  const gMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.98, 44, 44),
    new THREE.MeshStandardMaterial({ map: gTex.albedo, bumpMap: gTex.bump, bumpScale: 0.035, roughness: 0.72 })
  );
  gRoot.add(gMesh);
  gRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.06, 32, 32), createAtmosphereMaterial("#88c8ff", 0.34, 3.2)));
  group.add(gRoot);

  const hTex = generateSimpleRockTexture("#5b7490", "#cadcec", 1553);
  const hMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.26, 36, 36),
    new THREE.MeshStandardMaterial({ map: hTex.albedo, bumpMap: hTex.bump, bumpScale: 0.04, roughness: 0.78 })
  );
  group.add(hMesh);

  // Starting angles tuned to match uploaded image layout
  const angles = [0.62, -0.52, -2.42, 2.38, 1.32, -0.08, -0.78];
  const speeds = [0.34, 0.26, 0.20, 0.145, 0.105, 0.075, 0.052];
  const bodies: THREE.Object3D[] = [bMesh, cMesh, dMesh, eRoot, fMesh, gRoot, hMesh];
  const occRadii = [1.08, 1.16, 1.06, 2.85, 1.62, 1.98, 1.26];

  const updateBodyPositions = () => {
    for (let i = 0; i < bodies.length; i += 1) {
      bodies[i].position.set(Math.cos(angles[i]) * orbits[i], 0, Math.sin(angles[i]) * orbits[i]);
    }
    gridMat.uniforms.uEPos.value.set(eRoot.position.x, eRoot.position.z);
    gridMat.uniforms.uGPos.value.set(gRoot.position.x, gRoot.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, 22.5, 56.5));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-1.8, -0.8, 2.0));

  const occBodies = occRadii.map((r) => ({ worldPos: new THREE.Vector3(), radius: r * 1.15 }));

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out: THREE.Vector3) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      for (let i = 0; i < bodies.length; i += 1) {
        bodies[i].getWorldPosition(occBodies[i].worldPos);
      }
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        for (let i = 0; i < bodies.length; i += 1) {
          angles[i] += delta * speeds[i];
        }
        bMesh.rotation.y += delta * 0.28;
        cMesh.rotation.y += delta * 0.24;
        dMesh.rotation.y += delta * 0.20;
        eMesh.rotation.y = -angles[3] + Math.PI;
        fMesh.rotation.y += delta * 0.16;
        gMesh.rotation.y += delta * 0.14;
        hMesh.rotation.y += delta * 0.12;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      cMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      eMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1.0 + Math.sin(elapsed * 2.0) * 0.026;
      corona.scale.set(starRadius * 4.0 * pulse, starRadius * 4.0 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      cMat.uniforms.uSpectralMode.value = mode;
      eMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ff6420");
        starLight.color.set("#ff8e4a");
      } else if (mode === 2) {
        coronaMat.color.set("#7c4eff");
        starLight.color.set("#70b8ff");
      } else {
        coronaMat.color.set("#ff4418");
        starLight.color.set("#ff7c4c");
      }
    }
  };
}
