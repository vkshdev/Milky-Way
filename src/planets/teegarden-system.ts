import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface TeegardenSystemInstance {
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

// True Galactic direction of Teegarden's Star from Sol: l = 160.3 deg, b = -37.1 deg (12.5 LY)
function getTeegardenDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(160.3);
  const b = THREE.MathUtils.degToRad(-37.1);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const M7V_STAR_VS = /* glsl */ `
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

const M7V_STAR_FS = /* glsl */ `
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
      p = p * 2.04 + vec3(2.5, -1.3, 1.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.4);

    vec3 p = vObjPos * 5.0 + vec3(uTime * 0.036, -uTime * 0.020, uTime * 0.028);
    float gran = fbm3(p * 1.8);
    float fine = fbm3(p * 4.2 + vec3(gran * 1.2));
    float cell = clamp(gran * 0.56 + fine * 0.44, 0.0, 1.0);

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.08, 0.02, 0.30), vec3(0.56, 0.20, 0.96), smoothstep(0.20, 0.68, cell));
      col = mix(col, vec3(0.32, 0.92, 1.0), clamp(smoothstep(0.64, 0.92, cell) * 0.8 + limb * 0.48, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.28, 0.022, 0.006), vec3(0.96, 0.32, 0.05), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.82, 0.42), smoothstep(0.60, 0.92, cell) * 0.86);
    } else {
      // Quiet deep crimson-orange M7V ultra-cool dwarf matching reference
      vec3 cDeep = vec3(0.80, 0.14, 0.026);
      vec3 cMid = vec3(1.0, 0.42, 0.08);
      vec3 cPeak = vec3(1.0, 0.86, 0.42);
      col = mix(cDeep, cMid, smoothstep(0.22, 0.68, cell));
      col = mix(col, cPeak, smoothstep(0.62, 0.94, cell) * 0.86);
      col += vec3(1.0, 0.36, 0.09) * limb * 0.65;
    }

    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

const TEE_B_VS = /* glsl */ `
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

const TEE_B_FS = /* glsl */ `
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
    float dayMask = smoothstep(-0.20, 0.28, ndl);
    float diff = max(ndl, 0.0);

    vec3 alb = texture2D(uAlbedo, vUv).rgb;
    vec4 cl = texture2D(uClouds, vUv);

    vec3 starTint = uSpectralMode == 2 ? vec3(0.66, 0.88, 1.0) : vec3(1.08, 0.80, 0.64);
    vec3 col = alb * starTint * (0.12 + diff * 1.25);

    vec3 cloudCol = mix(vec3(0.28, 0.38, 0.56), vec3(1.0, 0.90, 0.84), smoothstep(-0.20, 0.42, ndl));
    col = mix(col, cloudCol * (0.30 + 0.72 * dayMask), cl.a * 0.56);

    float tTerm = ndl * 4.2;
    col += vec3(0.95, 0.42, 0.22) * exp(-(tTerm * tTerm)) * 0.14;
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.4);
    col += mix(vec3(0.36, 0.62, 0.94), vec3(1.0, 0.58, 0.30), dayMask) * fresnel * (0.32 + dayMask * 0.40);

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createHabitableZoneMaterial(inner: number, outer: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInner: { value: inner },
      uOuter: { value: outer },
      uColor: { value: new THREE.Color("#2b868e") }
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform float uInner;
      uniform float uOuter;
      uniform vec3 uColor;
      varying vec3 vLocal;
      void main() {
        float r = length(vLocal.xy);
        float t = clamp((r - uInner) / max(uOuter - uInner, 0.01), 0.0, 1.0);
        float edgeIn = exp(-pow(max(t / 0.032, 0.0001), 2.0)) * 0.36;
        float edgeOut = exp(-pow(max((1.0 - t) / 0.032, 0.0001), 2.0)) * 0.36;
        float alpha = clamp(0.16 + edgeIn + edgeOut, 0.0, 0.42);
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function createTeegardenGravityGridMaterial(maxRadius = 60.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.36 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uBPos: { value: new THREE.Vector2(-10, 10) },
      uCPos: { value: new THREE.Vector2(24, -2) },
      uDPos: { value: new THREE.Vector2(29, -30) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uBPos;
      uniform vec2 uCPos;
      uniform vec2 uDPos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 center, float strength, float radiusSq) {
        vec2 d = p - center;
        return -strength / (1.0 + dot(d, d) / radiusSq);
      }

      void main() {
        vec2 xz = vec2(position.x, -position.y);
        float y =
          well(xz, uStarPos, 9.8, 34.0) +
          well(xz, uBPos, 1.4, 9.0) +
          well(xz, uCPos, 1.05, 8.0) +
          well(xz, uDPos, 0.72, 6.5);

        vWorldXZ = xz;
        vDepth = clamp(-y / 10.6, 0.0, 1.0);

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

        float weave = gridLine(vWorldXZ, 2.3, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.74, uMaxRadius, r);

        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.2, 0.0, 1.0));
        float wellBoost = 0.65 + vDepth * 0.68;
        float alpha = clamp(weave * outerFade * wellBoost * uOpacity, 0.0, 0.62);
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

function generateTeegardenBTextures(): { albedo: THREE.CanvasTexture; clouds: THREE.CanvasTexture } {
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
      const cont = fbm2D(sx + 3.4, sz + sy * 1.3 - 1.2, 5, 1801);
      const det = fbm2D(sx * 3.0 - 2.1, sz * 3.0 + sy * 2.1, 4, 1811);
      const ice = smoothstep(0.68, 0.88, absLat + (cont - 0.5) * 0.25);

      let R = 0;
      let G = 0;
      let B = 0;
      if (cont > 0.49) {
        // Russet-ochre islands & rocky highlands matching reference
        const hgt = clamp01((cont - 0.49) / 0.35);
        R = 0.34 + hgt * 0.32 + det * 0.12;
        G = 0.20 + hgt * 0.16 + det * 0.08;
        B = 0.13 + hgt * 0.08 + det * 0.04;
      } else {
        // Dark slate oceans
        R = 0.08 + det * 0.07;
        G = 0.14 + det * 0.12;
        B = 0.22 + det * 0.18;
      }
      R = R * (1 - ice * 0.85) + 0.88 * ice * 0.85;
      G = G * (1 - ice * 0.85) + 0.91 * ice * 0.85;
      B = B * (1 - ice * 0.85) + 0.96 * ice * 0.85;

      const cl = fbm2D(sx * 2.2 + cont * 0.7, sz * 2.2 + sy * 1.4 + 5.2, 4, 1823);
      const clA = clamp01(smoothstep(0.46, 0.78, cl) * (0.72 + absLat * 0.25));

      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(clamp01(R) * 255);
      imgA.data[i + 1] = Math.round(clamp01(G) * 255);
      imgA.data[i + 2] = Math.round(clamp01(B) * 255);
      imgA.data[i + 3] = 255;
      imgC.data[i] = 248;
      imgC.data[i + 1] = 242;
      imgC.data[i + 2] = 236;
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

function generateFrostRockTexture(cA: string, cB: string, seed: number): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const c1 = document.createElement("canvas");
  c1.width = 512;
  c1.height = 256;
  const ctxA = c1.getContext("2d")!;
  const imgA = ctxA.createImageData(512, 256);
  const c2 = document.createElement("canvas");
  c2.width = 512;
  c2.height = 256;
  const ctxB = c2.getContext("2d")!;
  const imgB = ctxB.createImageData(512, 256);
  const col0 = new THREE.Color(cA);
  const col1 = new THREE.Color(cB);
  const out = new THREE.Color();

  for (let py = 0; py < 256; py += 1) {
    const lat = (py / 256 - 0.5) * Math.PI;
    for (let px = 0; px < 512; px += 1) {
      const lon = (px / 512) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.1 + 1.5, Math.sin(lon) * Math.cos(lat) * 3.1 + Math.sin(lat) * 2.1, 5, seed);
      const t = clamp01(smoothstep(0.24, 0.78, n));
      out.copy(col0).lerp(col1, t);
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
  const albedo = new THREE.CanvasTexture(c1);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(c2);
  bump.anisotropy = 8;
  return { albedo, bump };
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#b8cbd6"): THREE.LineLoop {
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
 * Full 3D Teegarden's Star system (12.5 LY from Sol, ultra-cool M7V red dwarf):
 * - True proportional semi-major axis ratios (b=0.0259, c=0.0455, d=0.0791 AU -> 13.8, 24.2, 42.1)
 * - Hero russet/slate-ocean Teegarden's b, frosty blue-white c, icy outer d
 * - Muted teal habitable-zone band + minimal grey curved spacetime gravity net
 */
export function createTeegardenSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): TeegardenSystemInstance {
  const dir = getTeegardenDirection();
  // Exact proportional scale vs Proxima (4.24 LY -> 1850): 12.5 LY -> 5454 (macro beacon: 62 units/LY -> 775)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 5454);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 775);

  const group = new THREE.Group();
  group.name = "TeegardenStarSystem";
  group.position.copy(worldPosition);

  const starRadius = 4.5;
  const starLight = new THREE.PointLight("#ff8a52", 3.6, 220, 0.18);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#446084", "#120c0c", 0.24));

  // Crisp #000000-backed local starfield
  const sfCount = 2200;
  const rng = mulberry32(12501);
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

  // Quiet deep-crimson M7V ultra-cool dwarf
  const starMat = new THREE.ShaderMaterial({
    vertexShader: M7V_STAR_VS,
    fragmentShader: M7V_STAR_FS,
    uniforms: { uTime: { value: 0 }, uSpectralMode: { value: 0 } }
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat));

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ff5420",
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // Muted teal habitable-zone band wrapping b & c
  const hzMat = createHabitableZoneMaterial(11.4, 26.8);
  const hzMesh = new THREE.Mesh(new THREE.RingGeometry(11.4, 26.8, 128), hzMat);
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);

  // True proportional orbital ratios (b=0.0259, c=0.0455, d=0.0791 AU -> 1 AU = 532 units)
  const orbits = [13.8, 24.2, 42.1];
  orbits.forEach((r, idx) => group.add(createOrbitLoop(r, idx === 0 ? 0.28 : 0.20, idx < 2 ? "#8acfd0" : "#b8c4d2")));

  // Minimal grey spacetime gravity net matching Solar System parity
  const gridMat = createTeegardenGravityGridMaterial(60.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(122, 122, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // 3 Confirmed Earth-mass planets (b hero foreground-left, c frosty right, d icy upper-right)
  const bTex = generateTeegardenBTextures();
  const bMat = new THREE.ShaderMaterial({
    vertexShader: TEE_B_VS,
    fragmentShader: TEE_B_FS,
    uniforms: { uAlbedo: { value: bTex.albedo }, uClouds: { value: bTex.clouds }, uStarWorldPos: { value: worldPosition.clone() }, uSpectralMode: { value: 0 } }
  });
  const bRoot = new THREE.Group();
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(2.65, 64, 64), bMat);
  bRoot.add(bMesh);
  bRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.76, 36, 36), createAtmosphereMaterial("#80b8e8", 0.28, 3.4)));
  group.add(bRoot);

  const cTex = generateFrostRockTexture("#4a6484", "#d6e8f6", 1847);
  const cRoot = new THREE.Group();
  const cMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.72, 40, 40),
    new THREE.MeshStandardMaterial({ map: cTex.albedo, bumpMap: cTex.bump, bumpScale: 0.04, roughness: 0.72 })
  );
  cRoot.add(cMesh);
  cRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.80, 32, 32), createAtmosphereMaterial("#9cd4ff", 0.34, 3.2)));
  group.add(cRoot);

  const dTex = generateFrostRockTexture("#586274", "#c4d0e0", 1861);
  const dMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.30, 36, 36),
    new THREE.MeshStandardMaterial({ map: dTex.albedo, bumpMap: dTex.bump, bumpScale: 0.04, roughness: 0.80 })
  );
  group.add(dMesh);

  const angles = [2.36, -0.08, -0.78];
  const speeds = [0.16, 0.082, 0.042];
  const bodies: THREE.Object3D[] = [bRoot, cRoot, dMesh];
  const occRadii = [2.65, 1.72, 1.30];

  const updateBodyPositions = () => {
    for (let i = 0; i < bodies.length; i += 1) {
      bodies[i].position.set(Math.cos(angles[i]) * orbits[i], 0, Math.sin(angles[i]) * orbits[i]);
    }
    gridMat.uniforms.uBPos.value.set(bRoot.position.x, bRoot.position.z);
    gridMat.uniforms.uCPos.value.set(cRoot.position.x, cRoot.position.z);
    gridMat.uniforms.uDPos.value.set(dMesh.position.x, dMesh.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-2.5, 22.0, 58.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(0, -1.0, 1.5));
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
        bMesh.rotation.y = -angles[0] + Math.PI;
        cMesh.rotation.y += delta * 0.16;
        dMesh.rotation.y += delta * 0.14;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      const pulse = 1.0 + Math.sin(elapsed * 1.9) * 0.025;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ff6e24");
        hzMat.uniforms.uColor.value.set("#448080");
        starLight.color.set("#ff9852");
      } else if (mode === 2) {
        coronaMat.color.set("#7c58ff");
        hzMat.uniforms.uColor.value.set("#5e58d6");
        starLight.color.set("#70beff");
      } else {
        coronaMat.color.set("#ff5420");
        hzMat.uniforms.uColor.value.set("#2b868e");
        starLight.color.set("#ff8a52");
      }
    }
  };
}
