import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface Kepler90SystemInstance {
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

// True Galactic direction of Kepler-90 (Draco/Kepler field): l = 79.9 deg, b = +13.7 deg (2,840 LY)
function getKepler90Direction(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(79.9);
  const b = THREE.MathUtils.degToRad(13.7);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const F9V_STAR_VS = /* glsl */ `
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

const F9V_STAR_FS = /* glsl */ `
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
      p = p * 2.04 + vec3(1.7, -2.5, 3.3);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.5);

    vec3 p = vObjPos * 5.8 + vec3(uTime * 0.042, -uTime * 0.024, uTime * 0.032);
    float gran = fbm3(p * 1.9);
    float fine = fbm3(p * 4.5 + vec3(gran * 1.1));
    float cell = clamp(gran * 0.54 + fine * 0.46, 0.0, 1.0);

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.12, 0.08, 0.36), vec3(0.50, 0.76, 1.0), smoothstep(0.18, 0.72, cell));
      col = mix(col, vec3(0.68, 0.98, 1.0), clamp(smoothstep(0.65, 0.92, cell) * 0.75 + limb * 0.3, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.38, 0.10, 0.015), vec3(1.0, 0.62, 0.18), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.94, 0.68), smoothstep(0.60, 0.92, cell) * 0.85);
    } else {
      // Bright crisp white-yellow F9V star (hotter & slightly brighter than Sol)
      vec3 cDeep = vec3(0.96, 0.72, 0.30);
      vec3 cMid = vec3(1.0, 0.91, 0.64);
      vec3 cPeak = vec3(1.0, 0.99, 0.93);
      col = mix(cDeep, cMid, smoothstep(0.16, 0.64, cell));
      col = mix(col, cPeak, smoothstep(0.52, 0.90, cell) * 0.92);
      col += vec3(1.0, 0.86, 0.52) * limb * 0.36;
    }

    gl_FragColor = vec4(col * 1.28, 1.0);
  }
`;

function createKepler90GravityGridMaterial(maxRadius = 60.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.32 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uGPos: { value: new THREE.Vector2(31, -15) },
      uHPos: { value: new THREE.Vector2(36, 20) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uGPos;
      uniform vec2 uHPos;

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

        float starCurve = -5.6 * pow(max(1.0 - rNorm, 0.0001), 1.46);
        float starThroat = -2.4 / (1.0 + rStarSq / 28.0);
        float y = starCurve + starThroat + well(xz, uHPos, 3.0, 22.0) + well(xz, uGPos, 1.9, 14.0);

        vWorldXZ = xz;
        vDepth = clamp(-y / 9.2, 0.0, 1.0);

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
        float innerCut = smoothstep(2.8, 5.4, r);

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

function generateBandedTexture(
  w: number,
  h: number,
  palette: string[],
  seed: number,
  withStorm = false
): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const cA = document.createElement("canvas");
  cA.width = w;
  cA.height = h;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);

  const cB = document.createElement("canvas");
  cB.width = w;
  cB.height = h;
  const ctxB = cB.getContext("2d")!;
  const imgB = ctxB.createImageData(w, h);

  const stops = palette.map((hex) => new THREE.Color(hex));
  const out = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    for (let px = 0; px < w; px += 1) {
      const u = px / w;
      const lon = u * Math.PI * 2;
      const turb = fbm2D(Math.cos(lon) * 3.0 + 1.9, Math.sin(lon) * 3.0 + v * 11.5, 5, seed);
      const chevron = Math.sin(lon * 7.0 + turb * 4.8 + v * 26.0) * 0.011;
      const fine = fbm2D(Math.cos(lon) * 7.4 - 2.3, Math.sin(lon) * 7.4 + v * 24.0, 4, seed + 19);

      const bv = clamp01(v + (turb - 0.5) * 0.088 + chevron + (fine - 0.5) * 0.025);
      const fIdx = bv * (stops.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(stops.length - 1, i0 + 1);
      out.copy(stops[i0]).lerp(stops[i1], fIdx - i0);

      let oval = 0;
      if (withStorm) {
        const d1 = Math.hypot((u - 0.36) * 14.0, (v - 0.64) * 26.0);
        const d2 = Math.hypot((u - 0.70) * 18.0, (v - 0.42) * 32.0);
        oval = Math.exp(-d1 * d1 * 2.2) * 0.72 + Math.exp(-d2 * d2 * 2.6) * 0.44;
        if (oval > 0.01) {
          const stormCol = new THREE.Color("#b46b3e").lerp(new THREE.Color("#f0dfc4"), Math.sin(d1 * 5.2) * 0.5 + 0.5);
          out.lerp(stormCol, clamp01(oval));
        }
      }

      const shade = 0.84 + fine * 0.32;
      const i = (py * w + px) * 4;
      imgA.data[i] = Math.min(255, Math.round(out.r * shade * 255));
      imgA.data[i + 1] = Math.min(255, Math.round(out.g * shade * 255));
      imgA.data[i + 2] = Math.min(255, Math.round(out.b * shade * 255));
      imgA.data[i + 3] = 255;

      const ch = Math.min(255, Math.max(0, Math.round((0.35 + turb * 0.4 + fine * 0.25 + oval * 0.2) * 255)));
      imgB.data[i] = ch;
      imgB.data[i + 1] = ch;
      imgB.data[i + 2] = ch;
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

function generateRockyTexture(hexA: string, hexB: string, seed: number): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const cA = document.createElement("canvas");
  cA.width = 256;
  cA.height = 128;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(256, 128);
  const cB = document.createElement("canvas");
  cB.width = 256;
  cB.height = 128;
  const ctxB = cB.getContext("2d")!;
  const imgB = ctxB.createImageData(256, 128);
  const c1 = new THREE.Color(hexA);
  const c2 = new THREE.Color(hexB);
  const out = new THREE.Color();
  for (let py = 0; py < 128; py += 1) {
    const lat = (py / 128 - 0.5) * Math.PI;
    for (let px = 0; px < 256; px += 1) {
      const lon = (px / 256) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.4 + 1.2, Math.sin(lon) * Math.cos(lat) * 3.4 + Math.sin(lat) * 2.4, 4, seed);
      const t = clamp01(smoothstep(0.24, 0.78, n));
      out.copy(c1).lerp(c2, t);
      const i = (py * 256 + px) * 4;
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
 * Full 3D Kepler-90 system (~2,840 LY away — 8 planets, tied with our Solar System):
 * - Bright white-yellow F9V star (1.2 M☉) with camera glare
 * - 3 inner rocky worlds (b, c, AI-discovered scorched i)
 * - 3 mid mini-Neptunes (d pale blue, e muted amber, f icy blue-white)
 * - 2 outer gas giants (g golden-cream, foreground hero h with turbulent storm bands)
 * - Faint diagonal Milky Way band behind the system + minimal grey spacetime gravity net
 */
export function createKepler90System(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture,
  milkyWayTex: THREE.Texture
): Kepler90SystemInstance {
  const dir = getKepler90Direction();
  // Cleanly separated local 3D sector (12,400 units) + clearly spaced macro beacon (1,380 units)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 12400);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 1380);

  const group = new THREE.Group();
  group.name = "Kepler90System";
  group.position.copy(worldPosition);

  const starRadius = 2.6;
  const starLight = new THREE.PointLight("#fff5da", 4.0, 320, 0.12);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#3c4c66", "#101010", 0.24));

  // Faint diagonal Milky Way band far behind Kepler-90 (matching uploaded image!)
  const mwBackdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(540, 230),
    new THREE.MeshBasicMaterial({
      map: milkyWayTex,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  mwBackdrop.position.set(22, 26, -190);
  mwBackdrop.rotation.set(0.14, -0.10, 0.72);
  group.add(mwBackdrop);

  // Local crisp #000000-backed starfield
  const sfCount = 2600;
  const rng = mulberry32(28401);
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 140 + rng() * 340;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.18 ? "#ffe6bd" : roll < 0.44 ? "#bfd8ff" : "#f4f6fc");
    const dim = 0.26 + Math.pow(rng(), 2.3) * 0.74;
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
        opacity: 0.90,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  // Bright white-yellow F9V star
  const starMat = new THREE.ShaderMaterial({
    vertexShader: F9V_STAR_VS,
    fragmentShader: F9V_STAR_FS,
    uniforms: { uTime: { value: 0 }, uSpectralMode: { value: 0 } }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ffe49e",
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 4.0, starRadius * 4.0, 1);
  group.add(corona);

  // True proportional Kepler-90 AU semi-major axes (1 AU = 56 scene units):
  // b=0.074, c=0.089, i=0.107, d=0.32, e=0.42, f=0.48, g=0.71, h=1.01 AU
  const orbits = [4.14, 4.98, 5.99, 17.92, 23.52, 26.88, 39.76, 56.56];
  orbits.forEach((r, idx) => group.add(createOrbitLoop(r, idx === 7 ? 0.28 : 0.18, idx === 7 ? "#e0d0b8" : "#c0c8d4")));

  // Minimal grey spacetime gravity net matching Solar System parity
  const gridMat = createKepler90GravityGridMaterial(74.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(150, 150, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -3.6;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // 8 Confirmed Worlds scaled proportionally (compact rocky trio -> mid mini-Neptunes -> outer gas giants)
  const bTex = generateRockyTexture("#5a524c", "#988e84", 1601);
  const bMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 28, 28),
    new THREE.MeshStandardMaterial({ map: bTex.albedo, bumpMap: bTex.bump, bumpScale: 0.04, roughness: 0.94 })
  );
  const cTex = generateRockyTexture("#4c423d", "#847266", 1607);
  const cMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 28, 28),
    new THREE.MeshStandardMaterial({ map: cTex.albedo, bumpMap: cTex.bump, bumpScale: 0.04, roughness: 0.94 })
  );
  const iTex = generateRockyTexture("#2e2422", "#6e4638", 1613);
  const iMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.44, 28, 28),
    new THREE.MeshStandardMaterial({ map: iTex.albedo, bumpMap: iTex.bump, bumpScale: 0.05, roughness: 0.92 })
  );

  const dTex = generateBandedTexture(512, 256, ["#4d6e96", "#88b2dc", "#bddaf2", "#6c98c8", "#486488"], 1619);
  const dRoot = new THREE.Group();
  dRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.02, 40, 40), new THREE.MeshStandardMaterial({ map: dTex.albedo, bumpMap: dTex.bump, bumpScale: 0.02, roughness: 0.72 })));
  dRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.08, 28, 28), createAtmosphereMaterial("#8cc8ff", 0.28, 3.4)));

  const eTex = generateBandedTexture(512, 256, ["#7a5c44", "#c49c74", "#ebd4b8", "#9e7350", "#684e3c"], 1627);
  const eRoot = new THREE.Group();
  eRoot.add(new THREE.Mesh(new THREE.SphereGeometry(0.96, 40, 40), new THREE.MeshStandardMaterial({ map: eTex.albedo, bumpMap: eTex.bump, bumpScale: 0.02, roughness: 0.76 })));
  eRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.02, 28, 28), createAtmosphereMaterial("#f0cca0", 0.22, 3.4)));

  const fTex = generateBandedTexture(512, 256, ["#5c7696", "#9dc2e0", "#e2f0fa", "#7da2c4", "#506480"], 1637);
  const fRoot = new THREE.Group();
  fRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.05, 40, 40), new THREE.MeshStandardMaterial({ map: fTex.albedo, bumpMap: fTex.bump, bumpScale: 0.02, roughness: 0.72 })));
  fRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1.11, 28, 28), createAtmosphereMaterial("#9cd4ff", 0.30, 3.3)));

  const gTex = generateBandedTexture(512, 256, ["#765840", "#d4b48a", "#9c623a", "#eadcc4", "#b48458", "#684c38"], 1657);
  const gRoot = new THREE.Group();
  gRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.65, 48, 48), new THREE.MeshStandardMaterial({ map: gTex.albedo, bumpMap: gTex.bump, bumpScale: 0.03, roughness: 0.78 })));
  gRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.76, 32, 32), createAtmosphereMaterial("#f0d4a4", 0.22, 3.6)));

  // Hero Kepler-90h (foreground-right grand Jupiter-scale giant at 1.01 AU)
  const hTex = generateBandedTexture(
    1024,
    512,
    ["#746458", "#c8b298", "#eee2ce", "#a26a40", "#efe4d2", "#c89668", "#7d4e32", "#e8d6bc", "#b28c6a", "#66584c"],
    1663,
    true
  );
  const hRoot = new THREE.Group();
  const hMesh = new THREE.Mesh(
    new THREE.SphereGeometry(3.85, 64, 64),
    new THREE.MeshStandardMaterial({ map: hTex.albedo, bumpMap: hTex.bump, bumpScale: 0.04, roughness: 0.76 })
  );
  hRoot.add(hMesh);
  hRoot.add(new THREE.Mesh(new THREE.SphereGeometry(4.0, 40, 40), createAtmosphereMaterial("#f4d8ac", 0.25, 3.5)));
  hRoot.rotation.z = 0.08;

  const bodies: THREE.Object3D[] = [bMesh, cMesh, iMesh, dRoot, eRoot, fRoot, gRoot, hRoot];
  const occRadii = [0.42, 0.38, 0.44, 1.02, 0.96, 1.05, 2.65, 3.85];
  bodies.forEach((b) => group.add(b));

  // Starting angles matched to uploaded image: inner b/c/i tight right, mid d/e/f left, g upper-right, h foreground-right
  const angles = [0.28, -0.35, 0.92, -2.62, 2.38, 2.92, -0.44, 0.52];
  const speeds = [0.46, 0.36, 0.29, 0.14, 0.105, 0.088, 0.056, 0.036];

  const updateBodyPositions = () => {
    for (let i = 0; i < bodies.length; i += 1) {
      bodies[i].position.set(Math.cos(angles[i]) * orbits[i], 0, Math.sin(angles[i]) * orbits[i]);
    }
    gridMat.uniforms.uGPos.value.set(gRoot.position.x, gRoot.position.z);
    gridMat.uniforms.uHPos.value.set(hRoot.position.x, hRoot.position.z);
  };
  updateBodyPositions();

  // Elevated overview framing showing the true realistic gaps across Kepler-90's full 1.01 AU span
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(6.5, 31.0, 88.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(4.5, -1.5, 2.0));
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
        bMesh.rotation.y += delta * 0.30;
        cMesh.rotation.y += delta * 0.26;
        iMesh.rotation.y += delta * 0.24;
        dRoot.children[0].rotation.y += delta * 0.22;
        eRoot.children[0].rotation.y += delta * 0.20;
        fRoot.children[0].rotation.y += delta * 0.18;
        gRoot.children[0].rotation.y += delta * 0.22;
        hMesh.rotation.y += delta * 0.24;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      const pulse = 1.0 + Math.sin(elapsed * 1.65) * 0.022;
      corona.scale.set(starRadius * 4.0 * pulse, starRadius * 4.0 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ffa84a");
        starLight.color.set("#ffc878");
      } else if (mode === 2) {
        coronaMat.color.set("#6ca6ff");
        starLight.color.set("#7cd4ff");
      } else {
        coronaMat.color.set("#ffe49e");
        starLight.color.set("#fff5da");
      }
    }
  };
}
