import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface SimpleExoplanetSystemInstance {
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

function galacticDir(lDeg: number, bDeg: number): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(lDeg);
  const b = THREE.MathUtils.degToRad(bDeg);
  return new THREE.Vector3(Math.cos(b) * Math.sin(l), Math.sin(b), -Math.cos(b) * Math.cos(l)).normalize();
}

const STAR_VS = /* glsl */ `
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

const STAR_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform int uSpectralMode;
  uniform vec3 uDeepCol;
  uniform vec3 uMidCol;
  uniform vec3 uPeakCol;
  uniform float uSpotAmp;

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
    return mix(
      mix(mix(hash31(i), hash31(i + vec3(1,0,0)), u.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), u.x), u.y),
      mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), u.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), u.x), u.y),
      u.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(2.3, -1.7, 2.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float limb = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 2.4);
    vec3 p = vObjPos * 5.0 + vec3(uTime * 0.036, -uTime * 0.020, uTime * 0.028);
    float cell = clamp(fbm3(p * 1.75) * 0.56 + fbm3(p * 4.1) * 0.44, 0.0, 1.0);
    float spots = smoothstep(0.66, 0.84, fbm3(vObjPos * 3.6 + vec3(1.1, -2.0, 0.6))) * uSpotAmp;

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.08, 0.03, 0.30), vec3(0.46, 0.30, 0.98), smoothstep(0.20, 0.72, cell));
      col = mix(col, vec3(0.32, 0.94, 1.0), clamp(smoothstep(0.62, 0.92, cell) * 0.8 + limb * 0.45, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.26, 0.024, 0.006), vec3(0.98, 0.36, 0.06), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.84, 0.44), smoothstep(0.60, 0.92, cell) * 0.86);
    } else {
      col = mix(uDeepCol, uMidCol, smoothstep(0.22, 0.70, cell));
      col = mix(col, uPeakCol, smoothstep(0.62, 0.94, cell) * 0.86);
      col = mix(col, vec3(0.24, 0.02, 0.006), spots * 0.78);
      col += uMidCol * limb * 0.60;
    }
    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

const WORLD_VS = /* glsl */ `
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

const OCEAN_WORLD_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uAlbedo;
  uniform sampler2D uClouds;
  uniform vec3 uStarWorldPos;
  uniform int uSpectralMode;
  uniform vec3 uRimDay;
  uniform vec3 uRimNight;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uStarWorldPos - vWorldPos);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = dot(N, L);
    float dayMask = smoothstep(-0.20, 0.28, ndl);
    vec3 alb = texture2D(uAlbedo, vUv).rgb;
    vec4 cl = texture2D(uClouds, vUv);

    vec3 starTint = uSpectralMode == 2 ? vec3(0.66, 0.88, 1.0) : vec3(1.06, 0.82, 0.66);
    vec3 col = alb * starTint * (0.11 + max(ndl, 0.0) * 1.26);

    vec3 H = normalize(L + V);
    float isOcean = smoothstep(0.45, 0.25, alb.r) * smoothstep(0.24, 0.52, alb.b);
    col += vec3(1.0, 0.82, 0.64) * pow(max(dot(N, H), 0.0001), 30.0) * isOcean * dayMask * 0.38;

    vec3 cloudCol = mix(vec3(0.30, 0.42, 0.60), vec3(1.0, 0.90, 0.84), smoothstep(-0.20, 0.42, ndl));
    col = mix(col, cloudCol * (0.30 + 0.72 * dayMask), cl.a * 0.58);

    float tTerm = ndl * 4.2;
    col += vec3(0.96, 0.46, 0.24) * exp(-(tTerm * tTerm)) * 0.14;
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.4);
    col += mix(uRimNight, uRimDay, dayMask) * fresnel * (0.32 + dayMask * 0.40);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const LAVA_WORLD_FS = /* glsl */ `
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
    vec3 tint = uSpectralMode == 2 ? vec3(0.62, 0.86, 1.0) : vec3(1.10, 0.72, 0.52);
    vec3 col = alb * tint * (0.08 + max(ndl, 0.0) * 1.24);
    vec3 glow = uSpectralMode == 2 ? vec3(0.28, 0.90, 1.0) : vec3(1.0, 0.34, 0.06);
    col += glow * crack * (0.35 + 0.65 * dayMask) * 1.45;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function createGravityGrid(maxRadius: number, starDepth: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.36 },
      uLinearTarget: { value: 1.0 },
      uStarDepth: { value: starDepth },
      uP1Pos: { value: new THREE.Vector2(999, 999) },
      uP2Pos: { value: new THREE.Vector2(999, 999) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform float uStarDepth;
      uniform vec2 uP1Pos;
      uniform vec2 uP2Pos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 c, float s, float rSq) {
        vec2 d = p - c;
        return -s / (1.0 + dot(d, d) / rSq);
      }

      void main() {
        vec2 xz = vec2(position.x, -position.y);
        float y = well(xz, vec2(0.0), uStarDepth, 36.0) + well(xz, uP1Pos, 1.5, 10.0) + well(xz, uP2Pos, 0.9, 8.0);
        vWorldXZ = xz;
        vDepth = clamp(-y / max(uStarDepth * 1.05, 1.0), 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, position.y, y, 1.0);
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
        return (1.0 - smoothstep(0.0, linePx, min(grid.x, grid.y))) * (1.0 - smoothstep(0.45, 0.95, max(fw.x, fw.y)));
      }
      void main() {
        float r = length(vWorldXZ);
        if (r > uMaxRadius) discard;
        float weave = gridLine(vWorldXZ, 2.3, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.74, uMaxRadius, r);
        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.2, 0.0, 1.0));
        float alpha = clamp(weave * outerFade * (0.65 + vDepth * 0.66) * uOpacity, 0.0, 0.62);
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

function createStarfield(starSprite: THREE.Texture, seed: number, count = 2200): THREE.Points {
  const rng = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const r = 130 + rng() * 320;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = r * Math.cos(ph);
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const t = new THREE.Color(roll < 0.16 ? "#ffe2b8" : roll < 0.40 ? "#bfd8ff" : "#f4f6fc");
    const dim = 0.26 + Math.pow(rng(), 2.3) * 0.74;
    col[i * 3] = t.r * dim;
    col[i * 3 + 1] = t.g * dim;
    col[i * 3 + 2] = t.b * dim;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return new THREE.Points(
    geo,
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
  );
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#b8cad6"): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 192; i += 1) {
    const a = (i / 192) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity, depthWrite: false })
  );
}

function makeOceanTextures(seed: number, tealOcean = false): { albedo: THREE.CanvasTexture; clouds: THREE.CanvasTexture } {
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
      const sx = Math.cos(lat) * Math.cos(lon) * 2.8;
      const sy = Math.sin(lat) * 2.8;
      const sz = Math.cos(lat) * Math.sin(lon) * 2.8;
      const cont = fbm2D(sx + 2.4, sz + sy * 1.4 - 1.3, 5, seed);
      const det = fbm2D(sx * 3.1 - 1.8, sz * 3.1 + sy * 2.0, 4, seed + 17);
      const ice = smoothstep(0.68, 0.88, absLat + (cont - 0.5) * 0.25);

      let R = 0;
      let G = 0;
      let B = 0;
      if (!tealOcean && cont > 0.50) {
        const hgt = clamp01((cont - 0.50) / 0.34);
        R = 0.34 + hgt * 0.30 + det * 0.10;
        G = 0.23 + hgt * 0.18 + det * 0.08;
        B = 0.16 + hgt * 0.10 + det * 0.04;
      } else if (tealOcean) {
        const band = cont * 0.65 + det * 0.35;
        R = 0.14 + band * 0.20;
        G = 0.28 + band * 0.26;
        B = 0.36 + band * 0.30;
      } else {
        R = 0.10 + det * 0.08;
        G = 0.20 + det * 0.16;
        B = 0.32 + det * 0.22;
      }
      R = R * (1 - ice * 0.8) + 0.88 * ice * 0.8;
      G = G * (1 - ice * 0.8) + 0.92 * ice * 0.8;
      B = B * (1 - ice * 0.8) + 0.96 * ice * 0.8;

      const cl = fbm2D(sx * 2.0 + cont * 0.7, sz * 2.0 + sy * 1.4 + 4.4, 4, seed + 31);
      const clA = clamp01(smoothstep(0.45, 0.78, cl) * (0.72 + absLat * 0.25));

      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(clamp01(R) * 255);
      imgA.data[i + 1] = Math.round(clamp01(G) * 255);
      imgA.data[i + 2] = Math.round(clamp01(B) * 255);
      imgA.data[i + 3] = 255;
      imgC.data[i] = 246;
      imgC.data[i + 1] = 242;
      imgC.data[i + 2] = 238;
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

function makeRockTexture(hexA: string, hexB: string, seed: number): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const cA = document.createElement("canvas");
  cA.width = 512;
  cA.height = 256;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(512, 256);
  const cB = document.createElement("canvas");
  cB.width = 512;
  cB.height = 256;
  const ctxB = cB.getContext("2d")!;
  const imgB = ctxB.createImageData(512, 256);
  const c1 = new THREE.Color(hexA);
  const c2 = new THREE.Color(hexB);
  const out = new THREE.Color();

  for (let py = 0; py < 256; py += 1) {
    const lat = (py / 256 - 0.5) * Math.PI;
    for (let px = 0; px < 512; px += 1) {
      const lon = (px / 512) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.2 + 1.2, Math.sin(lon) * Math.cos(lat) * 3.2 + Math.sin(lat) * 2.1, 4, seed);
      const t = clamp01(smoothstep(0.24, 0.78, n));
      out.copy(c1).lerp(c2, t);
      const i = (py * 512 + px) * 4;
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
  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(cB);
  bump.anisotropy = 8;
  return { albedo, bump };
}

function makeLavaTexture(seed: number): { albedo: THREE.CanvasTexture; lava: THREE.CanvasTexture } {
  const cA = document.createElement("canvas");
  cA.width = 512;
  cA.height = 256;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(512, 256);
  const cL = document.createElement("canvas");
  cL.width = 512;
  cL.height = 256;
  const ctxL = cL.getContext("2d")!;
  const imgL = ctxL.createImageData(512, 256);

  for (let py = 0; py < 256; py += 1) {
    const lat = (py / 256 - 0.5) * Math.PI;
    for (let px = 0; px < 512; px += 1) {
      const lon = (px / 512) * Math.PI * 2;
      const sx = Math.cos(lat) * Math.cos(lon) * 3.2;
      const sy = Math.sin(lat) * 3.2;
      const sz = Math.cos(lat) * Math.sin(lon) * 3.2;
      const n = fbm2D(sx + 1.4, sz + sy * 1.4 - 0.8, 4, seed);
      const crk = fbm2D(sx * 3.8 + 2.0, sz * 3.8 - sy * 2.2, 4, seed + 17);
      const v = 0.14 + n * 0.24;
      const crack = (1.0 - smoothstep(0.0, 0.052, Math.abs(crk - 0.5))) * smoothstep(0.30, 0.78, 1.0 - n);
      const i = (py * 512 + px) * 4;
      imgA.data[i] = Math.round(clamp01(v + 0.12) * 255);
      imgA.data[i + 1] = Math.round(clamp01(v * 0.78) * 255);
      imgA.data[i + 2] = Math.round(clamp01(v * 0.68) * 255);
      imgA.data[i + 3] = 255;
      const lv = Math.round(clamp01(crack * 1.65) * 255);
      imgL.data[i] = lv;
      imgL.data[i + 1] = lv;
      imgL.data[i + 2] = lv;
      imgL.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxL.putImageData(imgL, 0, 0);
  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const lava = new THREE.CanvasTexture(cL);
  lava.anisotropy = 8;
  return { albedo, lava };
}

/**
 * Ross 128 (11.0 LY, l = 270.1°, b = +59.6°) — calm M4V red dwarf hosting temperate Earth-size Ross 128 b.
 */
export function createRoss128System(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): SimpleExoplanetSystemInstance {
  const dir = galacticDir(270.1, 59.6);
  // Exact proportional scale vs Proxima (4.24 LY -> 1850): 11.0 LY -> 4799 (macro beacon: 62/LY -> 682)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 4799);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 682);

  const group = new THREE.Group();
  group.name = "Ross128System";
  group.position.copy(worldPosition);

  const starRadius = 4.9;
  const starLight = new THREE.PointLight("#ff9b5e", 3.6, 220, 0.18);
  group.add(starLight, new THREE.HemisphereLight("#3d5c84", "#120c0c", 0.24), createStarfield(starSprite, 11001));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 },
      uDeepCol: { value: new THREE.Color("#b82b0c") },
      uMidCol: { value: new THREE.Color("#ff7426") },
      uPeakCol: { value: new THREE.Color("#ffe090") },
      uSpotAmp: { value: 0.22 }
    }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));
  const coronaMat = new THREE.SpriteMaterial({ map: coronaSprite, color: "#ff6628", transparent: true, opacity: 0.84, blending: THREE.AdditiveBlending, depthWrite: false });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.8, starRadius * 3.8, 1);
  group.add(corona);

  // Subtle muted teal habitable-zone band around Ross 128 b
  const hzMesh = new THREE.Mesh(
    new THREE.RingGeometry(17.8, 27.6, 128),
    new THREE.MeshBasicMaterial({ color: "#2d8c92", transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
  );
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);
  group.add(createOrbitLoop(22.4, 0.28, "#8fd2d4"));

  const gridMat = createGravityGrid(52.0, 9.2);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(106, 106, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  const bTex = makeOceanTextures(1901, false);
  const bMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: OCEAN_WORLD_FS,
    uniforms: {
      uAlbedo: { value: bTex.albedo },
      uClouds: { value: bTex.clouds },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 },
      uRimDay: { value: new THREE.Color("#ff9b5e") },
      uRimNight: { value: new THREE.Color("#68a8e8") }
    }
  });
  const bRoot = new THREE.Group();
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(3.25, 64, 64), bMat);
  bRoot.add(bMesh, new THREE.Mesh(new THREE.SphereGeometry(3.38, 36, 36), createAtmosphereMaterial("#88c4f4", 0.30, 3.4)));
  group.add(bRoot);

  let bAngle = 2.08;
  const bOrbit = 22.4;
  const syncPos = () => {
    bRoot.position.set(Math.cos(bAngle) * bOrbit, 0, Math.sin(bAngle) * bOrbit);
    gridMat.uniforms.uP1Pos.value.set(bRoot.position.x, bRoot.position.z);
  };
  syncPos();

  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-4.0, 17.5, 48.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, -0.8, 2.0));
  const occ = [{ worldPos: new THREE.Vector3(), radius: 3.25 * 1.15 }];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      bRoot.getWorldPosition(occ[0].worldPos);
      return occ;
    },
    update: (delta, elapsed, paused, linearTarget) => {
      if (!paused) {
        bAngle += delta * 0.085;
        bMesh.rotation.y = -bAngle + Math.PI;
        syncPos();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1 + Math.sin(elapsed * 1.7) * 0.02;
      corona.scale.set(starRadius * 3.8 * pulse, starRadius * 3.8 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      coronaMat.color.set(mode === 2 ? "#6294ff" : mode === 1 ? "#ff7e28" : "#ff6628");
      starLight.color.set(mode === 2 ? "#6ebeff" : mode === 1 ? "#ffaa58" : "#ff9b5e");
    }
  };
}

/**
 * L 98-59 (34.6 LY, l = 275.3°, b = -28.0°) — compact M3V red dwarf hosting 4 rocky worlds (b, c volcanic, d ocean/steam hero, e).
 */
export function createL9859System(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): SimpleExoplanetSystemInstance {
  const dir = galacticDir(275.3, -28.0);
  // Proportional local sector (34.6 * 436.3 = 15,096); beacon gracefully compressed to 980 for clean Galaxy View legibility
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 15096);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 980);

  const group = new THREE.Group();
  group.name = "L9859System";
  group.position.copy(worldPosition);

  const starRadius = 4.6;
  const starLight = new THREE.PointLight("#ff8c4c", 3.6, 230, 0.18);
  group.add(starLight, new THREE.HemisphereLight("#3c5a7e", "#120c0c", 0.24), createStarfield(starSprite, 34601));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 },
      uDeepCol: { value: new THREE.Color("#c82c0a") },
      uMidCol: { value: new THREE.Color("#ff6618") },
      uPeakCol: { value: new THREE.Color("#ffe288") },
      uSpotAmp: { value: 0.35 }
    }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));
  const coronaMat = new THREE.SpriteMaterial({ map: coronaSprite, color: "#ff5a1c", transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // True proportional orbital ratios (b=0.0219, c=0.0304, d=0.0486, e=0.0717 AU -> 1 AU = 540 units)
  const orbits = [11.8, 16.4, 26.2, 38.7];
  orbits.forEach((r, idx) => group.add(createOrbitLoop(r, idx === 2 ? 0.28 : 0.18, idx === 2 ? "#94d2dc" : "#b8c0ce")));

  const gridMat = createGravityGrid(54.0, 9.6);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(110, 110, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  const bTex = makeRockTexture("#6e645e", "#b0a294", 1931);
  const bMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 32, 32),
    new THREE.MeshStandardMaterial({ map: bTex.albedo, bumpMap: bTex.bump, bumpScale: 0.04, roughness: 0.94 })
  );

  const cTex = makeLavaTexture(1949);
  const cMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: LAVA_WORLD_FS,
    uniforms: { uAlbedo: { value: cTex.albedo }, uLava: { value: cTex.lava }, uStarWorldPos: { value: worldPosition.clone() }, uSpectralMode: { value: 0 } }
  });
  const cMesh = new THREE.Mesh(new THREE.SphereGeometry(1.52, 40, 40), cMat);

  const dTex = makeOceanTextures(1973, true);
  const dMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: OCEAN_WORLD_FS,
    uniforms: {
      uAlbedo: { value: dTex.albedo },
      uClouds: { value: dTex.clouds },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 },
      uRimDay: { value: new THREE.Color("#ff9860") },
      uRimNight: { value: new THREE.Color("#72bce8") }
    }
  });
  const dRoot = new THREE.Group();
  const dMesh = new THREE.Mesh(new THREE.SphereGeometry(2.85, 64, 64), dMat);
  dRoot.add(dMesh, new THREE.Mesh(new THREE.SphereGeometry(2.98, 36, 36), createAtmosphereMaterial("#80c4e8", 0.30, 3.3)));

  const eTex = makeRockTexture("#4d6280", "#b8cde2", 1993);
  const eRoot = new THREE.Group();
  const eMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 40, 40),
    new THREE.MeshStandardMaterial({ map: eTex.albedo, bumpMap: eTex.bump, bumpScale: 0.04, roughness: 0.78 })
  );
  eRoot.add(eMesh, new THREE.Mesh(new THREE.SphereGeometry(1.70, 28, 28), createAtmosphereMaterial("#9ad0ff", 0.32, 3.2)));

  const bodies: THREE.Object3D[] = [bMesh, cMesh, dRoot, eRoot];
  const radii = [0.95, 1.52, 2.85, 1.62];
  bodies.forEach((b) => group.add(b));

  const angles = [0.14, -0.62, 2.28, 0.42];
  const speeds = [0.34, 0.24, 0.125, 0.072];
  const syncPos = () => {
    for (let i = 0; i < bodies.length; i += 1) {
      bodies[i].position.set(Math.cos(angles[i]) * orbits[i], 0, Math.sin(angles[i]) * orbits[i]);
    }
    gridMat.uniforms.uP1Pos.value.set(dRoot.position.x, dRoot.position.z);
    gridMat.uniforms.uP2Pos.value.set(cMesh.position.x, cMesh.position.z);
  };
  syncPos();

  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, 22.0, 58.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(0, -1.0, 1.5));
  const occ = radii.map((r) => ({ worldPos: new THREE.Vector3(), radius: r * 1.15 }));

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      for (let i = 0; i < bodies.length; i += 1) {
        bodies[i].getWorldPosition(occ[i].worldPos);
      }
      return occ;
    },
    update: (delta, elapsed, paused, linearTarget) => {
      if (!paused) {
        for (let i = 0; i < bodies.length; i += 1) angles[i] += delta * speeds[i];
        bMesh.rotation.y += delta * 0.28;
        cMesh.rotation.y += delta * 0.22;
        dMesh.rotation.y = -angles[2] + Math.PI;
        eMesh.rotation.y += delta * 0.15;
        syncPos();
      }
      starMat.uniforms.uTime.value = elapsed;
      cMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      dMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1 + Math.sin(elapsed * 1.9) * 0.024;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode) => {
      starMat.uniforms.uSpectralMode.value = mode;
      cMat.uniforms.uSpectralMode.value = mode;
      dMat.uniforms.uSpectralMode.value = mode;
      coronaMat.color.set(mode === 2 ? "#6294ff" : mode === 1 ? "#ff7622" : "#ff5a1c");
      starLight.color.set(mode === 2 ? "#6ec0ff" : mode === 1 ? "#ffa050" : "#ff8c4c");
    }
  };
}

const EYEBALL_WORLD_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uIceTex;
  uniform sampler2D uCloudTex;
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
    float diff = max(ndl, 0.0);

    vec3 iceAlb = texture2D(uIceTex, vUv).rgb;
    float cl = texture2D(uCloudTex, vUv).a;

    // Bullseye open ocean strictly centered on the sub-stellar point facing LHS 1140!
    float oceanEdge = 0.72 + (cl - 0.5) * 0.16;
    float openOcean = smoothstep(oceanEdge - 0.10, oceanEdge + 0.08, ndl);
    // Towering cream-white nitrogen cloud ring framing the sapphire eyeball ocean
    float cloudRingDist = (ndl - (oceanEdge - 0.04)) / 0.16;
    float cloudRing = exp(-(cloudRingDist * cloudRingDist)) * (0.52 + cl * 0.65);

    vec3 deepOcean = uSpectralMode == 2 ? vec3(0.08, 0.42, 0.85) : vec3(0.04, 0.14, 0.34);
    vec3 midOcean = uSpectralMode == 2 ? vec3(0.18, 0.78, 1.0) : vec3(0.09, 0.32, 0.58);
    vec3 oceanCol = mix(deepOcean, midOcean, smoothstep(oceanEdge, 0.96, ndl));

    // Specular star glint on the open sapphire ocean
    vec3 H = normalize(L + V);
    oceanCol += vec3(0.95, 0.86, 0.76) * pow(max(dot(N, H), 0.0001), 40.0) * openOcean * 0.55;

    // Frozen pale white-blue glacial night & terminator ice sheets
    vec3 iceLit = iceAlb * vec3(0.84, 0.92, 1.0) * (0.28 + diff * 0.98);
    vec3 col = mix(iceLit, oceanCol, openOcean);

    // Thick bright swirling white cloud ring around the eyeball pupil
    col = mix(col, vec3(0.96, 0.96, 0.94) * (0.56 + 0.58 * diff), clamp(cloudRing * 0.88 + cl * 0.28, 0.0, 0.92));

    // Cool pale blue atmospheric Fresnel rim
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.3);
    col += vec3(0.46, 0.76, 1.0) * fresnel * (0.38 + diff * 0.32);

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * GJ 667 C (23.6 LY, l = 353.3°, b = +6.0°) — triple-star system (foreground M1.5V host + twin A/B golden beacons).
 */
export function createGJ667CSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): SimpleExoplanetSystemInstance {
  const dir = galacticDir(353.3, 6.0);
  // Proportional local scale (23.6 * 436.3 = 10,297); macro beacon gracefully positioned at 890
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 10297);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 890);

  const group = new THREE.Group();
  group.name = "GJ667CSystem";
  group.position.copy(worldPosition);

  const starRadius = 4.9;
  const starLight = new THREE.PointLight("#ff8c4c", 3.6, 230, 0.16);
  group.add(starLight, new THREE.HemisphereLight("#3c567a", "#140e0c", 0.24), createStarfield(starSprite, 23601));

  // Distant twin golden-orange companion stars GJ 667 A & B gleaming in upper-right void
  const compA = new THREE.Sprite(new THREE.SpriteMaterial({ map: coronaSprite, color: "#ffd884", transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false }));
  compA.position.set(29, 21, -54);
  compA.scale.set(9.4, 9.4, 1);
  const compB = new THREE.Sprite(new THREE.SpriteMaterial({ map: coronaSprite, color: "#ffab52", transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }));
  compB.position.set(34, 19.2, -54.5);
  compB.scale.set(7.4, 7.4, 1);
  group.add(compA, compB);

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 },
      uDeepCol: { value: new THREE.Color("#be280a") },
      uMidCol: { value: new THREE.Color("#ff661a") },
      uPeakCol: { value: new THREE.Color("#ffe28c") },
      uSpotAmp: { value: 0.28 }
    }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));
  const coronaMat = new THREE.SpriteMaterial({ map: coronaSprite, color: "#ff5c22", transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // Habitable-zone teal band wrapping Cc & Cf
  const hzMesh = new THREE.Mesh(
    new THREE.RingGeometry(15.2, 27.6, 128),
    new THREE.MeshBasicMaterial({ color: "#2b868e", transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
  );
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);

  // Proportional AU orbits (c=0.125, f=0.156, e=0.213 AU -> 1 AU = 152 units)
  const orbits = [19.0, 23.7, 32.4];
  orbits.forEach((r, idx) => group.add(createOrbitLoop(r, idx === 0 ? 0.28 : 0.18, idx < 2 ? "#8acfd0" : "#b8c6d4")));

  const gridMat = createGravityGrid(52.0, 9.4);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(106, 106, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  const cTex = makeOceanTextures(2111, false);
  const cMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: OCEAN_WORLD_FS,
    uniforms: {
      uAlbedo: { value: cTex.albedo },
      uClouds: { value: cTex.clouds },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 },
      uRimDay: { value: new THREE.Color("#ff8e52") },
      uRimNight: { value: new THREE.Color("#68a0dc") }
    }
  });
  const cRoot = new THREE.Group();
  const cMesh = new THREE.Mesh(new THREE.SphereGeometry(2.85, 64, 64), cMat);
  cRoot.add(cMesh, new THREE.Mesh(new THREE.SphereGeometry(2.96, 36, 36), createAtmosphereMaterial("#ff9a68", 0.24, 3.5)));

  const fTex = makeRockTexture("#4a6484", "#c6dcee", 2131);
  const fRoot = new THREE.Group();
  const fMesh = new THREE.Mesh(new THREE.SphereGeometry(1.70, 40, 40), new THREE.MeshStandardMaterial({ map: fTex.albedo, bumpMap: fTex.bump, bumpScale: 0.04, roughness: 0.76 }));
  fRoot.add(fMesh, new THREE.Mesh(new THREE.SphereGeometry(1.78, 28, 28), createAtmosphereMaterial("#9ad0ff", 0.30, 3.2)));

  const eTex = makeRockTexture("#5c6878", "#ccd6e4", 2141);
  const eMesh = new THREE.Mesh(new THREE.SphereGeometry(1.56, 36, 36), new THREE.MeshStandardMaterial({ map: eTex.albedo, bumpMap: eTex.bump, bumpScale: 0.04, roughness: 0.80 }));

  const bodies: THREE.Object3D[] = [cRoot, fRoot, eMesh];
  const radii = [2.85, 1.70, 1.56];
  bodies.forEach((b) => group.add(b));

  const angles = [2.18, 0.08, 0.62];
  const speeds = [0.11, 0.075, 0.046];
  const syncPos = () => {
    for (let i = 0; i < bodies.length; i += 1) {
      bodies[i].position.set(Math.cos(angles[i]) * orbits[i], 0, Math.sin(angles[i]) * orbits[i]);
    }
    gridMat.uniforms.uP1Pos.value.set(cRoot.position.x, cRoot.position.z);
    gridMat.uniforms.uP2Pos.value.set(fRoot.position.x, fRoot.position.z);
  };
  syncPos();

  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, 19.5, 52.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(1.5, -0.5, 1.5));
  const occ = radii.map((r) => ({ worldPos: new THREE.Vector3(), radius: r * 1.15 }));

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      for (let i = 0; i < bodies.length; i += 1) bodies[i].getWorldPosition(occ[i].worldPos);
      return occ;
    },
    update: (delta, elapsed, paused, linearTarget) => {
      if (!paused) {
        for (let i = 0; i < bodies.length; i += 1) angles[i] += delta * speeds[i];
        cMesh.rotation.y = -angles[0] + Math.PI;
        fMesh.rotation.y += delta * 0.16;
        eMesh.rotation.y += delta * 0.14;
        syncPos();
      }
      starMat.uniforms.uTime.value = elapsed;
      cMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1 + Math.sin(elapsed * 1.8) * 0.024;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode) => {
      starMat.uniforms.uSpectralMode.value = mode;
      cMat.uniforms.uSpectralMode.value = mode;
      coronaMat.color.set(mode === 2 ? "#6294ff" : mode === 1 ? "#ff7622" : "#ff5c22");
      starLight.color.set(mode === 2 ? "#6ec0ff" : mode === 1 ? "#ffa050" : "#ff8c4c");
    }
  };
}

/**
 * LHS 1140 (48.9 LY, l = 123.5°, b = -74.0°) — famous tidally locked "eyeball ocean" super-Earth world.
 */
export function createLHS1140System(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): SimpleExoplanetSystemInstance {
  const dir = galacticDir(123.5, -74.0);
  // Proportional local scale (48.9 * 436.3 = 21,335); macro beacon compressed cleanly at 1,160
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 21335);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 1160);

  const group = new THREE.Group();
  group.name = "LHS1140System";
  group.position.copy(worldPosition);

  const starRadius = 4.9;
  const starLight = new THREE.PointLight("#ff8a4e", 3.6, 220, 0.16);
  group.add(starLight, new THREE.HemisphereLight("#4a6e98", "#12161e", 0.28), createStarfield(starSprite, 48901));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 },
      uDeepCol: { value: new THREE.Color("#c4280a") },
      uMidCol: { value: new THREE.Color("#ff661a") },
      uPeakCol: { value: new THREE.Color("#ffe288") },
      uSpotAmp: { value: 0.28 }
    }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));
  const coronaMat = new THREE.SpriteMaterial({ map: coronaSprite, color: "#ff5c20", transparent: true, opacity: 0.86, blending: THREE.AdditiveBlending, depthWrite: false });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // Subtle muted teal habitable-zone band wrapping LHS 1140 b
  const hzMesh = new THREE.Mesh(
    new THREE.RingGeometry(20.6, 31.8, 128),
    new THREE.MeshBasicMaterial({ color: "#2d8c92", transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide })
  );
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);

  // Proportional orbits (c=0.0268 AU, b=0.0946 AU -> inner rock snug, hero eyeball ocean wide in HZ)
  const orbits = [10.4, 26.8];
  group.add(createOrbitLoop(orbits[0], 0.20, "#c8c2be"));
  group.add(createOrbitLoop(orbits[1], 0.30, "#8cd2e4"));

  const gridMat = createGravityGrid(52.0, 9.4);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(106, 106, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  const cTex = makeRockTexture("#5a524c", "#988e86", 2203);
  const cMesh = new THREE.Mesh(new THREE.SphereGeometry(1.06, 32, 32), new THREE.MeshStandardMaterial({ map: cTex.albedo, bumpMap: cTex.bump, bumpScale: 0.04, roughness: 0.94 }));

  // Hero LHS 1140 b — Eyeball Ocean World!
  const bTex = makeOceanTextures(2221, true);
  const iceTex = makeRockTexture("#9eb8d0", "#eef6ff", 2237);
  const bMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: EYEBALL_WORLD_FS,
    uniforms: {
      uIceTex: { value: iceTex.albedo },
      uCloudTex: { value: bTex.clouds },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 }
    }
  });
  const bRoot = new THREE.Group();
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(3.25, 64, 64), bMat);
  bRoot.add(bMesh, new THREE.Mesh(new THREE.SphereGeometry(3.38, 36, 36), createAtmosphereMaterial("#88ccff", 0.34, 3.2)));

  group.add(cMesh, bRoot);
  const angles = [0.22, 2.18];
  const syncPos = () => {
    cMesh.position.set(Math.cos(angles[0]) * orbits[0], 0, Math.sin(angles[0]) * orbits[0]);
    bRoot.position.set(Math.cos(angles[1]) * orbits[1], 0, Math.sin(angles[1]) * orbits[1]);
    gridMat.uniforms.uP1Pos.value.set(bRoot.position.x, bRoot.position.z);
    gridMat.uniforms.uP2Pos.value.set(cMesh.position.x, cMesh.position.z);
  };
  syncPos();

  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-4.0, 17.5, 50.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, -0.8, 2.0));
  const occ = [
    { worldPos: new THREE.Vector3(), radius: 1.06 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 3.25 * 1.15 }
  ];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      cMesh.getWorldPosition(occ[0].worldPos);
      bRoot.getWorldPosition(occ[1].worldPos);
      return occ;
    },
    update: (delta, elapsed, paused, linearTarget) => {
      if (!paused) {
        angles[0] += delta * 0.28;
        angles[1] += delta * 0.082;
        cMesh.rotation.y += delta * 0.26;
        bMesh.rotation.y = -angles[1] + Math.PI;
        syncPos();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1 + Math.sin(elapsed * 1.8) * 0.022;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      coronaMat.color.set(mode === 2 ? "#6294ff" : mode === 1 ? "#ff7622" : "#ff5c20");
      starLight.color.set(mode === 2 ? "#6ec0ff" : mode === 1 ? "#ffa050" : "#ff8a4e");
    }
  };
}

/**
 * K2-18 (124 LY, l = 254.2°, b = +68.5°) — calm M2.5V dwarf hosting JWST-studied Hycean sub-Neptune K2-18 b.
 */
export function createK218System(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): SimpleExoplanetSystemInstance {
  const dir = galacticDir(254.2, 68.5);
  // Cleanly separated local sector (well inside camera.far=78000); macro beacon placed past LHS 1140 (1,250)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 18400);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 1250);

  const group = new THREE.Group();
  group.name = "K218System";
  group.position.copy(worldPosition);

  const starRadius = 4.9;
  const starLight = new THREE.PointLight("#ff8c4e", 3.6, 230, 0.16);
  group.add(starLight, new THREE.HemisphereLight("#466e92", "#10141c", 0.26), createStarfield(starSprite, 12401));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS,
    fragmentShader: STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 },
      uDeepCol: { value: new THREE.Color("#c02e0c") },
      uMidCol: { value: new THREE.Color("#ff6e20") },
      uPeakCol: { value: new THREE.Color("#ffe490") },
      uSpotAmp: { value: 0.26 }
    }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));
  const coronaMat = new THREE.SpriteMaterial({ map: coronaSprite, color: "#ff6022", transparent: true, opacity: 0.86, blending: THREE.AdditiveBlending, depthWrite: false });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // Subtle muted teal habitable-zone band wrapping K2-18 b
  const hzMesh = new THREE.Mesh(
    new THREE.RingGeometry(21.4, 34.0, 128),
    new THREE.MeshBasicMaterial({ color: "#2d9298", transparent: true, opacity: 0.15, depthWrite: false, side: THREE.DoubleSide })
  );
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);

  // True proportional AU orbits (c=0.0670 AU, b=0.1591 AU -> 1 AU = 185 units)
  const orbits = [12.4, 29.4];
  group.add(createOrbitLoop(orbits[0], 0.20, "#c8c2be"));
  group.add(createOrbitLoop(orbits[1], 0.30, "#8ad8e4"));

  const gridMat = createGravityGrid(56.0, 9.6);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(114, 114, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.6;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  const cTex = makeRockTexture("#4e4a4c", "#8c827a", 2311);
  const cMesh = new THREE.Mesh(new THREE.SphereGeometry(1.24, 32, 32), new THREE.MeshStandardMaterial({ map: cTex.albedo, bumpMap: cTex.bump, bumpScale: 0.04, roughness: 0.94 }));

  // Banded seafoam-cyan / pale slate-blue H2-atmosphere Hycean sub-Neptune K2-18 b
  const cw = 1024;
  const ch = 512;
  const cA = document.createElement("canvas");
  cA.width = cw;
  cA.height = ch;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(cw, ch);
  const cC = document.createElement("canvas");
  cC.width = cw;
  cC.height = ch;
  const ctxC = cC.getContext("2d")!;
  const imgC = ctxC.createImageData(cw, ch);
  const palette = ["#2d5574", "#5d92ac", "#8ac2ce", "#6898b2", "#3a6484", "#82bac6", "#467696"];
  const stops = palette.map((hex) => new THREE.Color(hex));
  const out = new THREE.Color();
  for (let py = 0; py < ch; py += 1) {
    const v = py / ch;
    for (let px = 0; px < cw; px += 1) {
      const u = px / cw;
      const lon = u * Math.PI * 2;
      const turb = fbm2D(Math.cos(lon) * 2.8 + 2.1, Math.sin(lon) * 2.8 + v * 11.0, 5, 2347);
      const fine = fbm2D(Math.cos(lon) * 6.4 - 1.5, Math.sin(lon) * 6.4 + v * 22.0, 4, 2357);
      const bv = clamp01(v + (turb - 0.5) * 0.095 + (fine - 0.5) * 0.03);
      const fi = bv * (stops.length - 1);
      const i0 = Math.floor(fi);
      out.copy(stops[i0]).lerp(stops[Math.min(stops.length - 1, i0 + 1)], fi - i0);
      const i = (py * cw + px) * 4;
      imgA.data[i] = Math.round(clamp01(out.r * (0.86 + fine * 0.28)) * 255);
      imgA.data[i + 1] = Math.round(clamp01(out.g * (0.86 + fine * 0.28)) * 255);
      imgA.data[i + 2] = Math.round(clamp01(out.b * (0.86 + fine * 0.28)) * 255);
      imgA.data[i + 3] = 255;
      const cl = smoothstep(0.46, 0.78, fbm2D(Math.cos(lon) * 2.4 + turb, Math.sin(lon) * 2.4 + v * 7.5, 4, 2371));
      imgC.data[i] = 240;
      imgC.data[i + 1] = 244;
      imgC.data[i + 2] = 248;
      imgC.data[i + 3] = Math.round(clamp01(cl * 0.65) * 255);
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxC.putImageData(imgC, 0, 0);
  const albTex = new THREE.CanvasTexture(cA);
  albTex.colorSpace = THREE.SRGBColorSpace;
  albTex.anisotropy = 8;
  const cldTex = new THREE.CanvasTexture(cC);
  cldTex.colorSpace = THREE.SRGBColorSpace;
  cldTex.anisotropy = 8;

  const bMat = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: OCEAN_WORLD_FS,
    uniforms: {
      uAlbedo: { value: albTex },
      uClouds: { value: cldTex },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 },
      uRimDay: { value: new THREE.Color("#ffbe8e") },
      uRimNight: { value: new THREE.Color("#68bce2") }
    }
  });
  const bRoot = new THREE.Group();
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(3.45, 64, 64), bMat);
  bRoot.add(bMesh, new THREE.Mesh(new THREE.SphereGeometry(3.60, 36, 36), createAtmosphereMaterial("#88d4ee", 0.34, 3.2)));

  group.add(cMesh, bRoot);
  const angles = [0.20, 2.18];
  const syncPos = () => {
    cMesh.position.set(Math.cos(angles[0]) * orbits[0], 0, Math.sin(angles[0]) * orbits[0]);
    bRoot.position.set(Math.cos(angles[1]) * orbits[1], 0, Math.sin(angles[1]) * orbits[1]);
    gridMat.uniforms.uP1Pos.value.set(bRoot.position.x, bRoot.position.z);
    gridMat.uniforms.uP2Pos.value.set(cMesh.position.x, cMesh.position.z);
  };
  syncPos();

  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-4.0, 18.5, 52.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, -0.8, 2.0));
  const occ = [
    { worldPos: new THREE.Vector3(), radius: 1.24 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 3.45 * 1.15 }
  ];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      cMesh.getWorldPosition(occ[0].worldPos);
      bRoot.getWorldPosition(occ[1].worldPos);
      return occ;
    },
    update: (delta, elapsed, paused, linearTarget) => {
      if (!paused) {
        angles[0] += delta * 0.24;
        angles[1] += delta * 0.072;
        cMesh.rotation.y += delta * 0.24;
        bMesh.rotation.y = -angles[1] + Math.PI;
        syncPos();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1 + Math.sin(elapsed * 1.8) * 0.022;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      coronaMat.color.set(mode === 2 ? "#6294ff" : mode === 1 ? "#ff7622" : "#ff6022");
      starLight.color.set(mode === 2 ? "#6ec0ff" : mode === 1 ? "#ffa050" : "#ff8c4e");
    }
  };
}
