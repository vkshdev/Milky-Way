import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface TauCetiSystemInstance {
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

// True Galactic direction of Tau Ceti from Sol: l = 173.1 deg, b = -73.4 deg (11.9 LY)
function getTauCetiDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(173.1);
  const b = THREE.MathUtils.degToRad(-73.4);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const G8V_STAR_VS = /* glsl */ `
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

const G8V_STAR_FS = /* glsl */ `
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
      p = p * 2.04 + vec3(2.3, -1.7, 2.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.4);

    vec3 p = vObjPos * 5.6 + vec3(uTime * 0.038, -uTime * 0.022, uTime * 0.030);
    float gran = fbm3(p * 1.85);
    float fine = fbm3(p * 4.4 + vec3(gran * 1.1));
    float cell = clamp(gran * 0.54 + fine * 0.46, 0.0, 1.0);

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.10, 0.06, 0.34), vec3(0.46, 0.68, 1.0), smoothstep(0.18, 0.72, cell));
      col = mix(col, vec3(0.48, 0.96, 1.0), clamp(smoothstep(0.65, 0.92, cell) * 0.75 + limb * 0.35, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.36, 0.08, 0.012), vec3(1.0, 0.56, 0.14), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.92, 0.62), smoothstep(0.62, 0.92, cell) * 0.85);
    } else {
      // Crisp pale warm-yellow G8.5V Sun-like star matching reference
      vec3 cDeep = vec3(0.95, 0.64, 0.22);
      vec3 cMid = vec3(1.0, 0.86, 0.52);
      vec3 cPeak = vec3(1.0, 0.98, 0.86);
      col = mix(cDeep, cMid, smoothstep(0.18, 0.66, cell));
      col = mix(col, cPeak, smoothstep(0.56, 0.92, cell) * 0.88);
      col += vec3(1.0, 0.80, 0.42) * limb * 0.42;
    }

    gl_FragColor = vec4(col * 1.22, 1.0);
  }
`;

function createTauCetiGravityGridMaterial(maxRadius = 64.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.32 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uEPos: { value: new THREE.Vector2(-19, 10) },
      uFPos: { value: new THREE.Vector2(27, 13) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uEPos;
      uniform vec2 uFPos;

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

        float starCurve = -5.8 * pow(max(1.0 - rNorm, 0.0001), 1.46);
        float starThroat = -2.5 / (1.0 + rStarSq / 28.0);
        float y = starCurve + starThroat + well(xz, uEPos, 1.35, 10.5) + well(xz, uFPos, 1.30, 10.5);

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

        float weave = gridLine(vWorldXZ, 2.4, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.74, uMaxRadius, r);
        float innerCut = smoothstep(3.0, 5.8, r);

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

function generatePlanetTexture(
  w: number,
  h: number,
  colors: [string, string, string],
  seed: number,
  banded = false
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

  const col0 = new THREE.Color(colors[0]);
  const col1 = new THREE.Color(colors[1]);
  const col2 = new THREE.Color(colors[2]);
  const out = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    const lat = (v - 0.5) * Math.PI;
    for (let px = 0; px < w; px += 1) {
      const lon = (px / w) * Math.PI * 2;
      const sx = Math.cos(lat) * Math.cos(lon) * 3.0;
      const sy = Math.sin(lat) * 3.0;
      const sz = Math.cos(lat) * Math.sin(lon) * 3.0;
      const n1 = fbm2D(sx + 1.8, sz + sy * 1.4 - 2.1, 5, seed);
      const n2 = fbm2D(sx * 3.2 - 3.1, sz * 3.2 + sy * 2.4, 4, seed + 19);

      let t = clamp01(n1 * 0.62 + n2 * 0.38);
      if (banded) {
        t = clamp01(0.5 + 0.5 * Math.sin(v * 18.0 + (n1 - 0.5) * 3.2) * 0.65 + (n2 - 0.5) * 0.45);
      }

      if (t < 0.5) out.copy(col0).lerp(col1, t * 2.0);
      else out.copy(col1).lerp(col2, (t - 0.5) * 2.0);

      const i = (py * w + px) * 4;
      imgA.data[i] = Math.round(out.r * 255);
      imgA.data[i + 1] = Math.round(out.g * 255);
      imgA.data[i + 2] = Math.round(out.b * 255);
      imgA.data[i + 3] = 255;

      const bVal = Math.round(t * 255);
      imgB.data[i] = bVal;
      imgB.data[i + 1] = bVal;
      imgB.data[i + 2] = bVal;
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

function generateDebrisDiscSheetTexture(): THREE.CanvasTexture {
  const size = 1024;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const half = size * 0.5;

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      if (r < 0.52 || r > 0.99) continue;

      const n1 = fbm2D(nx * 8.5 + 1.4, ny * 8.5 - 2.3, 4, 1191);
      const n2 = fbm2D(nx * 19.0 - 3.6, ny * 19.0 + 4.1, 3, 1199);
      const lanes = 0.62 + 0.38 * Math.sin(r * 58.0 + n1 * 4.2);
      const inner = smoothstep(0.54, 0.66, r);
      const outer = 1.0 - smoothstep(0.84, 0.98, r);
      const body = inner * outer * lanes * (0.42 + n1 * 0.38 + n2 * 0.28);

      // Warm slate-taupe & dusty silver collisional debris bands matching reference
      const R = 172 * (0.72 + n1 * 0.34);
      const G = 158 * (0.72 + n1 * 0.30);
      const B = 140 * (0.70 + n2 * 0.32);

      const i = (py * size + px) * 4;
      img.data[i] = Math.min(255, Math.round(R));
      img.data[i + 1] = Math.min(255, Math.round(G));
      img.data[i + 2] = Math.min(255, Math.round(B));
      img.data[i + 3] = Math.round(clamp01(body * 0.62) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createRockGeo(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 0);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    v.multiplyScalar(0.72 + (h - Math.floor(h)) * 0.44);
    v.y *= 0.78;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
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
 * Full 3D Tau Ceti planetary system (11.9 LY from Sol, Sun-like G8.5V star):
 * - Pale warm-yellow Sun-like star with subtle corona & camera glare
 * - 4 candidate super-Earths: g, h, warm amber banded e, and icy blue-white f
 * - Signature dense 10x Kuiper cometary debris belt (layered dust sheet + 9.5K particles + 950 rocks)
 * - Subtle diagonal Milky Way sky backdrop + minimal grey spacetime gravity net
 */
export function createTauCetiSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture,
  milkyWayTex: THREE.Texture
): TauCetiSystemInstance {
  const dir = getTauCetiDirection();
  // Exact proportional scale vs Proxima (4.24 LY -> 1850): 11.9 LY -> 5192 (macro beacon: 62 units/LY)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 5192);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 738);

  const group = new THREE.Group();
  group.name = "TauCetiSystem";
  group.position.copy(worldPosition);

  const starRadius = 5.4;

  const starLight = new THREE.PointLight("#fff0cb", 3.8, 280, 0.14);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#465874", "#121010", 0.24));

  // Faint diagonal Milky Way band far behind Tau Ceti (matching reference image!)
  const mwBackdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(520, 220),
    new THREE.MeshBasicMaterial({
      map: milkyWayTex,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  mwBackdrop.position.set(16, 48, -195);
  mwBackdrop.rotation.set(0.18, -0.14, 0.92);
  group.add(mwBackdrop);

  // Local crisp #000000-backed starfield
  const sfCount = 2600;
  const rng = mulberry32(11901);
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 145 + rng() * 340;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.18 ? "#ffe6bd" : roll < 0.42 ? "#bfd8ff" : "#f4f6fc");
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
        opacity: 0.90,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  // Pale warm-yellow G8.5V Sun-like star
  const starMat = new THREE.ShaderMaterial({
    vertexShader: G8V_STAR_VS,
    fragmentShader: G8V_STAR_FS,
    uniforms: { uTime: { value: 0 }, uSpectralMode: { value: 0 } }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  starMesh.name = "TauCetiStar";
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ffd98c",
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 3.9, starRadius * 3.9, 1);
  group.add(corona);

  // Signature Massive 10x Kuiper Debris Disc (layered swirling dust sheet + 9.5K particles + 950 boulders)
  const debrisGroup = new THREE.Group();
  debrisGroup.name = "TauCetiDebrisDisc";
  const discSheetMat = new THREE.MeshBasicMaterial({
    map: generateDebrisDiscSheetTexture(),
    transparent: true,
    opacity: 0.82,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const discSheet = new THREE.Mesh(new THREE.PlaneGeometry(118, 118), discSheetMat);
  discSheet.rotation.x = -Math.PI * 0.5;
  discSheet.position.y = -0.15;
  debrisGroup.add(discSheet);

  const dustCount = 9500;
  const dPos = new Float32Array(dustCount * 3);
  const dCol = new Float32Array(dustCount * 3);
  const dTint = new THREE.Color("#b8aea2");
  for (let i = 0; i < dustCount; i += 1) {
    const r = 34.5 + (rng() * 0.55 + ((rng() + rng()) * 0.5) * 0.45) * 23.0;
    const a = rng() * Math.PI * 2;
    dPos[i * 3] = Math.cos(a) * r;
    dPos[i * 3 + 1] = (rng() + rng() - 1.0) * 1.45;
    dPos[i * 3 + 2] = Math.sin(a) * r;
    const s = 0.42 + rng() * 0.62;
    dCol[i * 3] = dTint.r * s;
    dCol[i * 3 + 1] = dTint.g * s;
    dCol[i * 3 + 2] = dTint.b * s;
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute("position", new THREE.BufferAttribute(dPos, 3));
  dGeo.setAttribute("color", new THREE.BufferAttribute(dCol, 3));
  const dustMat = new THREE.PointsMaterial({
    map: starSprite,
    size: 0.46,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.72,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  debrisGroup.add(new THREE.Points(dGeo, dustMat));

  const rockCount = 950;
  const rocks = new THREE.InstancedMesh(
    createRockGeo(1193),
    new THREE.MeshStandardMaterial({ color: "#9c938a", roughness: 0.94, metalness: 0.04, flatShading: true }),
    rockCount
  );
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rockCount; i += 1) {
    const r = 35.0 + rng() * 22.0;
    const a = rng() * Math.PI * 2;
    dummy.position.set(Math.cos(a) * r, (rng() + rng() - 1.0) * 1.25, Math.sin(a) * r);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const sc = 0.14 + Math.pow(rng(), 2.5) * 0.42;
    dummy.scale.set(sc * (0.8 + rng() * 0.4), sc * (0.7 + rng() * 0.3), sc * (0.8 + rng() * 0.4));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  rocks.instanceMatrix.needsUpdate = true;
  debrisGroup.add(rocks);
  group.add(debrisGroup);

  // Ultra-thin hairline orbital tracks for g, h, e, f
  group.add(createOrbitLoop(10.8, 0.22, "#c8ccd4"));
  group.add(createOrbitLoop(14.6, 0.22, "#c8ccd4"));
  group.add(createOrbitLoop(21.4, 0.26, "#d8c8b6"));
  group.add(createOrbitLoop(29.8, 0.28, "#b2cce4"));

  // Minimal grey spacetime gravity net matching Solar System style & color parity
  const gridMat = createTauCetiGravityGridMaterial(64.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(130, 130, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -3.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // 4 Candidate Worlds matching reference image: g (upper-right), h (lower-right), e (warm amber), f (icy blue)
  const gOrbit = 10.8;
  let gAngle = -0.35;
  const gTex = generatePlanetTexture(256, 128, ["#5c544f", "#8a8078", "#b8afa6"], 1201);
  const gMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.92, 32, 32),
    new THREE.MeshStandardMaterial({ map: gTex.albedo, bumpMap: gTex.bump, bumpScale: 0.04, roughness: 0.94 })
  );
  group.add(gMesh);

  const hOrbit = 14.6;
  let hAngle = 0.52;
  const hTex = generatePlanetTexture(256, 128, ["#4d4844", "#7e7064", "#aa9b8e"], 1217);
  const hMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.86, 32, 32),
    new THREE.MeshStandardMaterial({ map: hTex.albedo, bumpMap: hTex.bump, bumpScale: 0.04, roughness: 0.94 })
  );
  group.add(hMesh);

  const eOrbit = 21.4;
  let eAngle = 2.66;
  const eTex = generatePlanetTexture(512, 256, ["#5c3d28", "#b87a4a", "#e4c59e"], 1231, true);
  const eRoot = new THREE.Group();
  const eMesh = new THREE.Mesh(
    new THREE.SphereGeometry(2.68, 56, 56),
    new THREE.MeshStandardMaterial({ map: eTex.albedo, bumpMap: eTex.bump, bumpScale: 0.035, roughness: 0.80 })
  );
  eRoot.add(eMesh);
  eRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.80, 32, 32), createAtmosphereMaterial("#eab87e", 0.24, 3.6)));
  group.add(eRoot);

  const fOrbit = 29.8;
  let fAngle = 0.46;
  const fTex = generatePlanetTexture(512, 256, ["#58738e", "#9ec0da", "#e6f2fa"], 1249);
  const fRoot = new THREE.Group();
  const fMesh = new THREE.Mesh(
    new THREE.SphereGeometry(2.58, 56, 56),
    new THREE.MeshStandardMaterial({ map: fTex.albedo, bumpMap: fTex.bump, bumpScale: 0.04, roughness: 0.72 })
  );
  fRoot.add(fMesh);
  fRoot.add(new THREE.Mesh(new THREE.SphereGeometry(2.70, 32, 32), createAtmosphereMaterial("#9ad0ff", 0.34, 3.2)));
  group.add(fRoot);

  const updateBodyPositions = () => {
    gMesh.position.set(Math.cos(gAngle) * gOrbit, 0, Math.sin(gAngle) * gOrbit);
    hMesh.position.set(Math.cos(hAngle) * hOrbit, 0, Math.sin(hAngle) * hOrbit);
    eRoot.position.set(Math.cos(eAngle) * eOrbit, 0, Math.sin(eAngle) * eOrbit);
    fRoot.position.set(Math.cos(fAngle) * fOrbit, 0, Math.sin(fAngle) * fOrbit);
    gridMat.uniforms.uEPos.value.set(eRoot.position.x, eRoot.position.z);
    gridMat.uniforms.uFPos.value.set(fRoot.position.x, fRoot.position.z);
  };
  updateBodyPositions();

  // Elevated overview framing matching uploaded image: full massive debris disc + all 4 worlds around Tau Ceti
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(0, 26.5, 68.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(0, -1.5, 2.0));

  const occBodies = [
    { worldPos: new THREE.Vector3(), radius: 0.92 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 0.86 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 2.68 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 2.58 * 1.15 }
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
      gMesh.getWorldPosition(occBodies[0].worldPos);
      hMesh.getWorldPosition(occBodies[1].worldPos);
      eRoot.getWorldPosition(occBodies[2].worldPos);
      fRoot.getWorldPosition(occBodies[3].worldPos);
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        gAngle += delta * 0.24;
        hAngle += delta * 0.16;
        eAngle += delta * 0.088;
        fAngle += delta * 0.052;
        gMesh.rotation.y += delta * 0.30;
        hMesh.rotation.y += delta * 0.24;
        eMesh.rotation.y += delta * 0.20;
        fMesh.rotation.y += delta * 0.18;
        debrisGroup.rotation.y += delta * 0.016;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      const pulse = 1.0 + Math.sin(elapsed * 1.6) * 0.022;
      corona.scale.set(starRadius * 3.9 * pulse, starRadius * 3.9 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ffa242");
        starLight.color.set("#ffc678");
        discSheetMat.color.set("#ffbe84");
        dustMat.color.set("#ffba80");
      } else if (mode === 2) {
        coronaMat.color.set("#629eff");
        starLight.color.set("#7cd0ff");
        discSheetMat.color.set("#78c2ff");
        dustMat.color.set("#84d4ff");
      } else {
        coronaMat.color.set("#ffd98c");
        starLight.color.set("#fff0cb");
        discSheetMat.color.set("#ffffff");
        dustMat.color.set("#ffffff");
      }
    }
  };
}
