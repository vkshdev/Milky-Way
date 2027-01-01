import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";

export interface BarnardSystemInstance {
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

// True Galactic direction of Barnard's Star from Sol: l = 31.0 deg, b = +14.1 deg (5.96 LY)
function getBarnardDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(31.0);
  const b = THREE.MathUtils.degToRad(14.1);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const BARNARD_STAR_VS = /* glsl */ `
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

const BARNARD_STAR_FS = /* glsl */ `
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
      p = p * 2.03 + vec3(2.7, -1.9, 1.6);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.5);

    vec3 p = vObjPos * 5.2 + vec3(uTime * 0.032, -uTime * 0.018, uTime * 0.025);
    float gran = fbm3(p * 1.75);
    float fine = fbm3(p * 4.2 + vec3(gran * 1.2));
    float cell = clamp(gran * 0.60 + fine * 0.40, 0.0, 1.0);

    // Subtle scattered ancient starspots matching uploaded reference
    float spots = fbm3(vObjPos * 3.8 + vec3(-1.2, 2.4, -0.7) + uTime * 0.012);
    float spotMask = smoothstep(0.66, 0.82, spots) * (1.0 - limb * 0.70);

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.08, 0.02, 0.28), vec3(0.42, 0.34, 0.96), smoothstep(0.2, 0.72, cell));
      col = mix(col, vec3(0.32, 0.92, 1.0), clamp(smoothstep(0.68, 0.94, cell) * 0.8 + limb * 0.45, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.28, 0.03, 0.006), vec3(0.96, 0.38, 0.06), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.86, 0.44), clamp(smoothstep(0.66, 0.92, cell) * 0.85 + limb * 0.4, 0.0, 1.0));
    } else {
      // Quiet ancient M4V warm amber-orange dwarf (softer/warmer peach core than Proxima)
      vec3 cSpot = vec3(0.24, 0.024, 0.006);
      vec3 cDeep = vec3(0.86, 0.22, 0.042);
      vec3 cMid = vec3(1.0, 0.50, 0.14);
      vec3 cPeak = vec3(1.0, 0.88, 0.56);
      col = mix(cDeep, cMid, smoothstep(0.24, 0.70, cell));
      col = mix(col, cPeak, smoothstep(0.62, 0.94, cell) * 0.82);
      col = mix(col, cSpot, spotMask * 0.86);
      col += vec3(1.0, 0.46, 0.14) * limb * 0.68;
    }

    gl_FragColor = vec4(col * 1.18, 1.0);
  }
`;

const BARNARD_B_VS = /* glsl */ `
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

const BARNARD_B_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uAlbedo;
  uniform sampler2D uBump;
  uniform sampler2D uLavaMask;
  uniform vec3 uStarWorldPos;
  uniform float uTime;
  uniform int uSpectralMode;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 baseN = normalize(vWorldNormal);
    // Crisp micro crater & canyon normal relief along the stark sunlit terminator
    float hC = texture2D(uBump, vUv).r;
    float hX = texture2D(uBump, vUv + vec2(0.0022, 0.0)).r;
    float hY = texture2D(uBump, vUv + vec2(0.0, 0.0044)).r;
    vec3 tangent = normalize(cross(vec3(0.0, 1.0, 0.0), baseN) + vec3(0.0001, 0.0, 0.0));
    vec3 bitangent = normalize(cross(baseN, tangent) + vec3(0.0, 0.0001, 0.0));
    vec3 N = normalize(baseN + tangent * ((hC - hX) * 5.2) + bitangent * ((hC - hY) * 5.2));
    vec3 L = normalize(uStarWorldPos - vWorldPos);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float ndl = dot(N, L);
    float dayMask = smoothstep(-0.14, 0.24, ndl);
    float diff = max(ndl, 0.0);

    vec3 albedo = texture2D(uAlbedo, vUv).rgb;
    float lava = texture2D(uLavaMask, vUv).r;

    // Airless rocky sub-Earth: pitch-dark nightside, stark warm crimson-amber lit highlands on dayside
    vec3 starTint = uSpectralMode == 2
      ? vec3(0.58, 0.84, 1.0)
      : vec3(1.12, 0.72, 0.50);
    vec3 dayCol = albedo * starTint * (0.06 + diff * 1.32);
    vec3 nightCol = albedo * vec3(0.06, 0.055, 0.065);

    vec3 baseCol = mix(nightCol, dayCol, dayMask);

    // Subtle hairline molten lava fissures glowing strictly along the hot sub-stellar terminator
    float lavaPulse = 0.84 + 0.16 * sin(uTime * 1.7 + vUv.x * 16.0);
    float lavaZone = smoothstep(-0.08, 0.55, ndl);
    vec3 lavaCol = uSpectralMode == 2
      ? vec3(0.28, 0.88, 1.0)
      : vec3(1.0, 0.34, 0.05);
    baseCol += lavaCol * lava * lavaZone * lavaPulse * 1.35;

    // Razor-thin faint warm scatter right along the bare rock limb facing the star
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 4.8);
    baseCol += vec3(0.95, 0.42, 0.18) * fresnel * dayMask * 0.26;

    gl_FragColor = vec4(baseCol, 1.0);
  }
`;

function createBarnardGravityGridMaterial(maxRadius = 48.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.34 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uDPos: { value: new THREE.Vector2(8, -7) },
      uBPos: { value: new THREE.Vector2(-8, 16) },
      uCPos: { value: new THREE.Vector2(-17, -17) },
      uEPos: { value: new THREE.Vector2(30, 8) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uDPos;
      uniform vec2 uBPos;
      uniform vec2 uCPos;
      uniform vec2 uEPos;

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

        float starCurve = -5.2 * pow(max(1.0 - rNorm, 0.0001), 1.48);
        float starThroat = -2.2 / (1.0 + rStarSq / 24.0);

        float y =
          starCurve +
          starThroat +
          well(xz, uBPos, 1.15, 7.5) +
          well(xz, uCPos, 0.62, 6.0) +
          well(xz, uDPos, 0.48, 5.0) +
          well(xz, uEPos, 0.40, 5.0);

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

        float weave = gridLine(vWorldXZ, 2.0, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.72, uMaxRadius, r);
        float innerCut = smoothstep(2.6, 5.2, r);

        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.15, 0.0, 1.0));
        float wellBoost = 0.65 + vDepth * 0.58;
        float alpha = clamp(weave * outerFade * innerCut * wellBoost * uOpacity, 0.0, 0.60);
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

function generateBarnardBTextures(): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture; lavaMask: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;
  const cAlb = document.createElement("canvas");
  cAlb.width = w;
  cAlb.height = h;
  const ctxA = cAlb.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);

  const cBmp = document.createElement("canvas");
  cBmp.width = w;
  cBmp.height = h;
  const ctxB = cBmp.getContext("2d")!;
  const imgB = ctxB.createImageData(w, h);

  const cLav = document.createElement("canvas");
  cLav.width = w;
  cLav.height = h;
  const ctxL = cLav.getContext("2d")!;
  const imgL = ctxL.createImageData(w, h);

  const rng = mulberry32(9911);
  const craters: Array<{ x: number; y: number; r: number }> = [];
  for (let k = 0; k < 58; k += 1) {
    craters.push({ x: rng() * w, y: (0.12 + rng() * 0.76) * h, r: 6 + Math.pow(rng(), 2.2) * 34 });
  }

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    const lat = (v - 0.5) * Math.PI;
    for (let px = 0; px < w; px += 1) {
      const u = px / w;
      const lon = u * Math.PI * 2;
      const sx = Math.cos(lat) * Math.cos(lon) * 3.1;
      const sy = Math.sin(lat) * 3.1;
      const sz = Math.cos(lat) * Math.sin(lon) * 3.1;

      const base = fbm2D(sx + 2.4, sz + sy * 1.4 - 0.8, 5, 811);
      const detail = fbm2D(sx * 3.6 - 5.2, sz * 3.6 + sy * 2.8, 4, 821);
      const crackNoise = fbm2D(sx * 4.5 + 1.1, sz * 4.5 - sy * 2.1, 4, 829);

      let craterDisp = 0;
      for (const cr of craters) {
        const dx = Math.min(Math.abs(px - cr.x), w - Math.abs(px - cr.x));
        const dy = py - cr.y;
        const d = Math.hypot(dx, dy) / cr.r;
        if (d < 1.35) {
          if (d < 0.82) craterDisp -= (1 - (d / 0.82) * (d / 0.82)) * 0.28;
          else {
            const rim = 1 - Math.abs(d - 0.98) / 0.36;
            craterDisp += Math.max(0, rim) * 0.16;
          }
        }
      }

      const hgt = clamp01(base * 0.58 + detail * 0.42 + craterDisp);
      // Gunmetal-grey basalt highlands + muted dusty rust-iron plains matching reference
      const rustMix = smoothstep(0.46, 0.78, base + (detail - 0.5) * 0.22);
      const rCol = (0.20 + hgt * 0.24) * (1 - rustMix * 0.38) + 0.54 * rustMix * 0.38;
      const gCol = (0.20 + hgt * 0.22) * (1 - rustMix * 0.45) + 0.30 * rustMix * 0.45;
      const bCol = (0.21 + hgt * 0.22) * (1 - rustMix * 0.55) + 0.22 * rustMix * 0.55;

      // Delicate thin glowing magma fissures inside deep fractured trenches
      const crack = (1.0 - smoothstep(0.0, 0.032, Math.abs(crackNoise - 0.5))) * smoothstep(0.35, 0.72, 1.0 - base);

      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(clamp01(rCol) * 255);
      imgA.data[i + 1] = Math.round(clamp01(gCol) * 255);
      imgA.data[i + 2] = Math.round(clamp01(bCol) * 255);
      imgA.data[i + 3] = 255;

      const bVal = Math.round(hgt * 255);
      imgB.data[i] = bVal;
      imgB.data[i + 1] = bVal;
      imgB.data[i + 2] = bVal;
      imgB.data[i + 3] = 255;

      const lVal = Math.round(clamp01(crack * 1.4) * 255);
      imgL.data[i] = lVal;
      imgL.data[i + 1] = lVal;
      imgL.data[i + 2] = lVal;
      imgL.data[i + 3] = 255;
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxB.putImageData(imgB, 0, 0);
  ctxL.putImageData(imgL, 0, 0);

  const albedo = new THREE.CanvasTexture(cAlb);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(cBmp);
  bump.anisotropy = 8;
  const lavaMask = new THREE.CanvasTexture(cLav);
  lavaMask.anisotropy = 8;
  return { albedo, bump, lavaMask };
}

function generateMiniRockTexture(hexA: string, hexB: string, seed: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(256, 128);
  const c1 = new THREE.Color(hexA);
  const c2 = new THREE.Color(hexB);
  const out = new THREE.Color();
  for (let py = 0; py < 128; py += 1) {
    const lat = (py / 128 - 0.5) * Math.PI;
    for (let px = 0; px < 256; px += 1) {
      const lon = (px / 256) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.8 + 1.5, Math.sin(lon) * Math.cos(lat) * 3.8 + Math.sin(lat) * 2.2, 4, seed);
      out.copy(c1).lerp(c2, clamp01(smoothstep(0.26, 0.78, n)));
      const i = (py * 256 + px) * 4;
      img.data[i] = Math.round(out.r * 255);
      img.data[i + 1] = Math.round(out.g * 255);
      img.data[i + 2] = Math.round(out.b * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createZodiacalDustRing(innerR: number, outerR: number): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(256, 256);
  for (let py = 0; py < 256; py += 1) {
    const ny = (py - 128) / 128;
    for (let px = 0; px < 256; px += 1) {
      const nx = (px - 128) / 128;
      const r = Math.hypot(nx, ny);
      if (r >= 0.99 || r < 0.35) continue;
      const n = fbm2D(nx * 5.2 + 3.1, ny * 5.2 - 1.4, 3, 941);
      const band = smoothstep(0.36, 0.62, r) * (1.0 - smoothstep(0.72, 0.98, r));
      const a = band * (0.35 + n * 0.65) * 0.20;
      const i = (py * 256 + px) * 4;
      img.data[i] = 175;
      img.data[i + 1] = 148;
      img.data[i + 2] = 132;
      img.data[i + 3] = Math.round(clamp01(a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(outerR * 2, outerR * 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  mesh.rotation.x = -Math.PI * 0.5;
  mesh.position.y = -0.06;
  void innerR;
  return mesh;
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#c4b6ac"): THREE.LineLoop {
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
 * Full 3D Barnard's Star planetary system (5.96 LY from Sol, ~10 BY old M4V dwarf):
 * - Quiet warm orange-amber dwarf star with subtle magnetic spots & delicate coronal loops
 * - All 4 confirmed sub-Earth rocky worlds (NASA March 2025): d, b (foreground hero w/ lava fissures), c, e
 * - Faint dusty zodiacal haze + minimal grey spacetime gravity net matching Solar System parity
 */
export function createBarnardStarSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): BarnardSystemInstance {
  const dir = getBarnardDirection();
  // Exact proportional scale vs Proxima (4.24 LY -> 1850): 5.96 LY -> 2600 (macro beacon: 62 units/LY)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 2600);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 370);

  const group = new THREE.Group();
  group.name = "BarnardStarSystem";
  group.position.copy(worldPosition);

  const starRadius = 5.2;

  const starLight = new THREE.PointLight("#ff9a5c", 3.4, 210, 0.2);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#28202a", "#0d090a", 0.22));

  // Crisp #000000-backed local starfield
  const sfCount = 2200;
  const rng = mulberry32(59601);
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 120 + rng() * 300;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.16 ? "#ffe2b8" : roll < 0.36 ? "#bfd8ff" : "#f2f4fa");
    const dim = 0.26 + Math.pow(rng(), 2.4) * 0.74;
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

  // Quiet ancient M4V orange-red dwarf
  const starMat = new THREE.ShaderMaterial({
    vertexShader: BARNARD_STAR_VS,
    fragmentShader: BARNARD_STAR_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 }
    }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  starMesh.name = "BarnardStar";
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ff7232",
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.8, starRadius * 3.8, 1);
  group.add(corona);

  // Delicate small prominence arcs matching quiet ancient dwarf
  const flareLoops = new THREE.Group();
  const flareMat = new THREE.MeshBasicMaterial({
    color: "#ff9b42",
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const loopSpecs = [
    { az: -0.65, elev: 0.35, arch: 1.10, span: 0.42 },
    { az: 1.85, elev: 0.25, arch: 1.25, span: 0.46 },
    { az: 2.75, elev: -0.22, arch: 1.05, span: 0.38 },
    { az: 0.45, elev: 0.62, arch: 0.95, span: 0.36 }
  ];
  for (const sp of loopSpecs) {
    const start = new THREE.Vector3().setFromSphericalCoords(starRadius * 0.97, Math.PI * 0.5 - sp.elev - sp.span * 0.4, sp.az);
    const end = new THREE.Vector3().setFromSphericalCoords(starRadius * 0.97, Math.PI * 0.5 - sp.elev + sp.span * 0.4, sp.az + 0.12);
    const mid = start.clone().add(end).multiplyScalar(0.5).normalize().multiplyScalar(starRadius + sp.arch);
    flareLoops.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(start, mid, end), 20, 0.06, 6, false), flareMat));
  }
  group.add(flareLoops);

  // Subtle dusty warm zodiacal haze band curling softly around the orbits
  const dustRing = createZodiacalDustRing(13.0, 29.0);
  group.add(dustRing);

  // Ultra-thin hairline orbital tracks for all 4 confirmed sub-Earths (d, b, c, e)
  group.add(createOrbitLoop(11.4, 0.16, "#a49a94"));
  group.add(createOrbitLoop(17.8, 0.32, "#d8c6b8")); // hero Barnard b orbit
  group.add(createOrbitLoop(24.8, 0.16, "#a49a94"));
  group.add(createOrbitLoop(33.4, 0.14, "#928b88"));

  // Minimal grey spacetime gravity net matching Solar System style & color parity
  const gridMat = createBarnardGravityGridMaterial(48.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(98, 98, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.2;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // 4 confirmed sub-Earth planets (NASA Exoplanet Archive, March 2025)
  const dOrbit = 11.4;
  let dAngle = -0.78;
  const dMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.72, 28, 28),
    new THREE.MeshStandardMaterial({ map: generateMiniRockTexture("#4a3832", "#8e6a56", 911), roughness: 0.96 })
  );
  dMesh.name = "BarnardD";
  group.add(dMesh);

  const bOrbit = 17.8;
  let bAngle = 2.04;
  const bTex = generateBarnardBTextures();
  const bMat = new THREE.ShaderMaterial({
    vertexShader: BARNARD_B_VS,
    fragmentShader: BARNARD_B_FS,
    uniforms: {
      uAlbedo: { value: bTex.albedo },
      uBump: { value: bTex.bump },
      uLavaMask: { value: bTex.lavaMask },
      uStarWorldPos: { value: worldPosition.clone() },
      uTime: { value: 0 },
      uSpectralMode: { value: 0 }
    }
  });
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(2.85, 64, 64), bMat);
  bMesh.name = "BarnardB";
  group.add(bMesh);

  const cOrbit = 24.8;
  let cAngle = -2.35;
  const cMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.88, 28, 28),
    new THREE.MeshStandardMaterial({ map: generateMiniRockTexture("#504c4e", "#8f7868", 929), roughness: 0.94 })
  );
  cMesh.name = "BarnardC";
  group.add(cMesh);

  const eOrbit = 33.4;
  let eAngle = 0.28;
  const eMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 28, 28),
    new THREE.MeshStandardMaterial({ map: generateMiniRockTexture("#444a52", "#7c848c", 947), roughness: 0.95 })
  );
  eMesh.name = "BarnardE";
  group.add(eMesh);

  const updateBodyPositions = () => {
    dMesh.position.set(Math.cos(dAngle) * dOrbit, 0, Math.sin(dAngle) * dOrbit);
    bMesh.position.set(Math.cos(bAngle) * bOrbit, 0, Math.sin(bAngle) * bOrbit);
    cMesh.position.set(Math.cos(cAngle) * cOrbit, 0, Math.sin(cAngle) * cOrbit);
    eMesh.position.set(Math.cos(eAngle) * eOrbit, 0, Math.sin(eAngle) * eOrbit);
    // Tidally lock Barnard b so its glowing lava-cracked hemisphere always faces Barnard's Star
    bMesh.rotation.y = -bAngle + Math.PI;
    gridMat.uniforms.uDPos.value.set(dMesh.position.x, dMesh.position.z);
    gridMat.uniforms.uBPos.value.set(bMesh.position.x, bMesh.position.z);
    gridMat.uniforms.uCPos.value.set(cMesh.position.x, cMesh.position.z);
    gridMat.uniforms.uEPos.value.set(eMesh.position.x, eMesh.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image: Barnard's Star center-right, Barnard b foreground-left
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-4.2, 8.8, 37.5));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-3.2, -0.4, 2.2));

  const occBodies = [
    { worldPos: new THREE.Vector3(), radius: 0.72 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 2.85 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 0.88 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 0.62 * 1.15 }
  ];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out: THREE.Vector3) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      dMesh.getWorldPosition(occBodies[0].worldPos);
      bMesh.getWorldPosition(occBodies[1].worldPos);
      cMesh.getWorldPosition(occBodies[2].worldPos);
      eMesh.getWorldPosition(occBodies[3].worldPos);
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        dAngle += delta * 0.28;
        bAngle += delta * 0.105;
        cAngle += delta * 0.068;
        eAngle += delta * 0.042;
        dMesh.rotation.y += delta * 0.34;
        cMesh.rotation.y += delta * 0.26;
        eMesh.rotation.y += delta * 0.22;
        flareLoops.rotation.y += delta * 0.025;
        dustRing.rotation.z += delta * 0.012;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1.0 + Math.sin(elapsed * 1.5) * 0.02;
      corona.scale.set(starRadius * 3.8 * pulse, starRadius * 3.8 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ff8028");
        flareMat.color.set("#ffbf52");
        starLight.color.set("#ffaa56");
      } else if (mode === 2) {
        coronaMat.color.set("#5e88ff");
        flareMat.color.set("#3ce8ff");
        starLight.color.set("#6ebeff");
      } else {
        coronaMat.color.set("#ff7232");
        flareMat.color.set("#ff9b42");
        starLight.color.set("#ff9a5c");
      }
    }
  };
}
