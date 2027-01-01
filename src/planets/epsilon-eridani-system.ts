import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface EpsilonEridaniSystemInstance {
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

// True Galactic direction of Epsilon Eridani from Sol: l = 195.8 deg, b = -48.1 deg (10.5 LY)
function getEpsilonDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(195.8);
  const b = THREE.MathUtils.degToRad(-48.1);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const K2V_STAR_VS = /* glsl */ `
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

const K2V_STAR_FS = /* glsl */ `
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
      p = p * 2.04 + vec3(1.9, -2.3, 3.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.35);

    vec3 p = vObjPos * 5.0 + vec3(uTime * 0.048, -uTime * 0.025, uTime * 0.036);
    float gran = fbm3(p * 1.7);
    float fine = fbm3(p * 4.0 + vec3(gran * 1.3));
    float cell = clamp(gran * 0.56 + fine * 0.44, 0.0, 1.0);
    float active = smoothstep(0.62, 0.84, fbm3(vObjPos * 3.8 + vec3(2.1, -1.6, 1.1) - uTime * 0.03));

    vec3 col;
    if (uSpectralMode == 2) {
      col = mix(vec3(0.08, 0.04, 0.30), vec3(0.40, 0.58, 1.0), smoothstep(0.20, 0.72, cell));
      col = mix(col, vec3(0.32, 0.94, 1.0), clamp(active * 0.85 + limb * 0.45, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.30, 0.04, 0.008), vec3(1.0, 0.46, 0.08), smoothstep(0.20, 0.68, cell));
      col = mix(col, vec3(1.0, 0.90, 0.52), clamp(active * 0.85 + limb * 0.40, 0.0, 1.0));
    } else {
      // Vibrant young K2V golden-amber star (warmer yellow-gold than Barnard/Proxima)
      vec3 cDeep = vec3(0.92, 0.32, 0.05);
      vec3 cMid = vec3(1.0, 0.64, 0.18);
      vec3 cBright = vec3(1.0, 0.92, 0.58);
      col = mix(cDeep, cMid, smoothstep(0.22, 0.68, cell));
      col = mix(col, cBright, clamp(smoothstep(0.58, 0.90, cell) * 0.75 + active * 0.72, 0.0, 1.0));
      col += vec3(1.0, 0.56, 0.16) * limb * 0.68;
    }

    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

function createEpsilonGravityGridMaterial(maxRadius = 64.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.32 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uPlanetPos: { value: new THREE.Vector2(18, 24) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uPlanetPos;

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

        float starCurve = -6.0 * pow(max(1.0 - rNorm, 0.0001), 1.45);
        float starThroat = -2.6 / (1.0 + rStarSq / 32.0);
        float y = starCurve + starThroat + well(xz, uPlanetPos, 3.2, 26.0);

        vWorldXZ = xz;
        vDepth = clamp(-y / 9.5, 0.0, 1.0);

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
        float wellBoost = 0.65 + vDepth * 0.60;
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

function generateAegirTexture(): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);

  const cB = document.createElement("canvas");
  cB.width = w;
  cB.height = h;
  const ctxB = cB.getContext("2d")!;
  const imgB = ctxB.createImageData(w, h);

  // Warm cream, golden-ochre, muted sienna & dark chocolate bands with swirling storms matching reference
  const stops = [
    new THREE.Color("#6a5b50"),
    new THREE.Color("#a88b6d"),
    new THREE.Color("#e4d2ba"),
    new THREE.Color("#944e2d"),
    new THREE.Color("#ede0cc"),
    new THREE.Color("#be8352"),
    new THREE.Color("#693a24"),
    new THREE.Color("#e2d3bf"),
    new THREE.Color("#9a7256"),
    new THREE.Color("#5c5047")
  ];
  const col = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    for (let px = 0; px < w; px += 1) {
      const u = px / w;
      const lon = u * Math.PI * 2;
      const turb = fbm2D(Math.cos(lon) * 3.0 + 3.2, Math.sin(lon) * 3.0 + v * 11.5, 5, 307);
      const chevron = Math.sin(lon * 8.0 + turb * 5.2 + v * 28.0) * 0.012;
      const fine = fbm2D(Math.cos(lon) * 7.8 - 1.4, Math.sin(lon) * 7.8 + v * 26.0, 4, 317);

      const bandV = clamp01(v + (turb - 0.5) * 0.092 + chevron + (fine - 0.5) * 0.028);
      const fIdx = bandV * (stops.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(stops.length - 1, i0 + 1);
      col.copy(stops[i0]).lerp(stops[i1], fIdx - i0);

      // Anticyclonic storm ovals & festoons matching reference
      const d1 = Math.hypot((u - 0.34) * 14.0, (v - 0.62) * 26.0);
      const d2 = Math.hypot((u - 0.72) * 18.0, (v - 0.38) * 32.0);
      const d3 = Math.hypot((u - 0.54) * 22.0, (v - 0.52) * 34.0);
      const oval = Math.exp(-d1 * d1 * 2.2) * 0.76 + Math.exp(-d2 * d2 * 2.6) * 0.48 + Math.exp(-d3 * d3 * 3.0) * 0.36;
      if (oval > 0.01) {
        const ringCol = new THREE.Color("#b45b32").lerp(new THREE.Color("#f0dbc0"), Math.sin(d1 * 5.4 + fine * 2.0) * 0.5 + 0.5);
        col.lerp(ringCol, clamp01(oval));
      }

      const shade = 0.80 + fine * 0.38;
      const i = (py * w + px) * 4;
      img.data[i] = Math.min(255, Math.round(col.r * shade * 255));
      img.data[i + 1] = Math.min(255, Math.round(col.g * shade * 255));
      img.data[i + 2] = Math.min(255, Math.round(col.b * shade * 255));
      img.data[i + 3] = 255;

      const cloudHeight = Math.min(255, Math.max(0, Math.round((0.35 + turb * 0.42 + fine * 0.23 + oval * 0.2) * 255)));
      imgB.data[i] = cloudHeight;
      imgB.data[i + 1] = cloudHeight;
      imgB.data[i + 2] = cloudHeight;
      imgB.data[i + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  ctxB.putImageData(imgB, 0, 0);
  const albedo = new THREE.CanvasTexture(c);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(cB);
  bump.anisotropy = 8;
  return { albedo, bump };
}

function createDebrisRockGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 0);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const h = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    v.multiplyScalar(0.70 + (h - Math.floor(h)) * 0.48);
    v.y *= 0.78;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createDebrisBelt(
  starSprite: THREE.Texture,
  innerR: number,
  outerR: number,
  dustCount: number,
  rockCount: number,
  rockSize: number,
  tintHex: string,
  opacity: number,
  seed: number
): THREE.Group {
  const group = new THREE.Group();
  const rng = mulberry32(seed);
  const base = new THREE.Color(tintHex);

  const pos = new Float32Array(dustCount * 3);
  const col = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i += 1) {
    const t = rng();
    const r = innerR + (t * 0.65 + ((rng() + rng()) * 0.5) * 0.35) * (outerR - innerR);
    const a = rng() * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = (rng() + rng() - 1.0) * 0.85;
    pos[i * 3 + 2] = Math.sin(a) * r;
    const s = 0.45 + rng() * 0.55;
    col[i * 3] = base.r * s;
    col[i * 3 + 1] = base.g * s;
    col[i * 3 + 2] = base.b * s;
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  dGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  group.add(
    new THREE.Points(
      dGeo,
      new THREE.PointsMaterial({
        map: starSprite,
        size: 0.48,
        sizeAttenuation: true,
        transparent: true,
        opacity,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  const rGeo = createDebrisRockGeometry(seed);
  const rMat = new THREE.MeshStandardMaterial({ color: tintHex, roughness: 0.94, metalness: 0.04, flatShading: true });
  const rocks = new THREE.InstancedMesh(rGeo, rMat, rockCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rockCount; i += 1) {
    const r = innerR + rng() * (outerR - innerR);
    const a = rng() * Math.PI * 2;
    dummy.position.set(Math.cos(a) * r, (rng() + rng() - 1.0) * 0.9, Math.sin(a) * r);
    dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
    const sc = rockSize * (0.45 + Math.pow(rng(), 2.2) * 1.65);
    dummy.scale.set(sc * (0.8 + rng() * 0.4), sc * (0.7 + rng() * 0.4), sc * (0.8 + rng() * 0.4));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  rocks.instanceMatrix.needsUpdate = true;
  group.add(rocks);
  return group;
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#d0c2b4"): THREE.LineLoop {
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
 * Full 3D Epsilon Eridani (Ran) planetary system (10.5 LY, young ~0.5 BY Solar System analog):
 * - Vibrant golden-orange K2V star
 * - 3 authentic debris rings (inner 3 AU silicate belt, mid 20 AU warm dust belt, outer icy Kuiper ring)
 * - Foreground hero gas giant Epsilon Eridani b (AEgir) matching uploaded image
 * - Minimal grey spacetime gravity net matching Solar System parity
 */
export function createEpsilonEridaniSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): EpsilonEridaniSystemInstance {
  const dir = getEpsilonDirection();
  // Exact proportional scale vs Proxima (4.24 LY -> 1850): 10.5 LY -> 4581 (macro beacon: 62 units/LY)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 4581);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 651);

  const group = new THREE.Group();
  group.name = "EpsilonEridaniSystem";
  group.position.copy(worldPosition);

  const starRadius = 5.4;

  const starLight = new THREE.PointLight("#ffd69a", 3.8, 260, 0.16);
  group.add(starLight);
  group.add(new THREE.HemisphereLight("#382c24", "#0c0a09", 0.24));

  // Crisp #000000-backed local starfield
  const sfCount = 2400;
  const rng = mulberry32(10501);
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
    const tint = new THREE.Color(roll < 0.18 ? "#ffe2b8" : roll < 0.42 ? "#bfd8ff" : "#f2f4fa");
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
        size: 1.45,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.90,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  // Vibrant golden-orange K2V star (Ran)
  const starMat = new THREE.ShaderMaterial({
    vertexShader: K2V_STAR_VS,
    fragmentShader: K2V_STAR_FS,
    uniforms: { uTime: { value: 0 }, uSpectralMode: { value: 0 } }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  starMesh.name = "EpsilonEridaniStar";
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ffa03a",
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 4.0, starRadius * 4.0, 1);
  group.add(corona);

  // 3 Debris / Asteroid Belts mirroring our young Solar System
  const innerBelt = createDebrisBelt(starSprite, 11.2, 14.2, 1800, 220, 0.24, "#b89c84", 0.72, 1101);
  const midBelt = createDebrisBelt(starSprite, 18.8, 22.8, 2800, 420, 0.32, "#a89686", 0.78, 1102);
  const outerBelt = createDebrisBelt(starSprite, 37.5, 53.0, 4200, 560, 0.28, "#b2a89c", 0.56, 1103);
  group.add(innerBelt, midBelt, outerBelt);

  // Ultra-thin hairline orbital tracks
  group.add(createOrbitLoop(12.6, 0.16, "#c4b09c"));
  group.add(createOrbitLoop(20.8, 0.20, "#c8b8a8"));
  group.add(createOrbitLoop(30.4, 0.26, "#dfd0bc")); // hero AEgir orbit
  group.add(createOrbitLoop(42.0, 0.18, "#b2b6be"));

  // Minimal grey spacetime gravity net matching Solar System style & color parity
  const gridMat = createEpsilonGravityGridMaterial(64.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(130, 130, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -3.4;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // Hero foreground gas giant: Epsilon Eridani b (AEgir, ~0.66 MJ)
  const bOrbit = 30.4;
  let bAngle = 1.12;
  const bRoot = new THREE.Group();
  bRoot.name = "EpsilonEridaniB";
  const aegirTex = generateAegirTexture();
  const bMesh = new THREE.Mesh(
    new THREE.SphereGeometry(5.6, 64, 64),
    new THREE.MeshStandardMaterial({
      map: aegirTex.albedo,
      bumpMap: aegirTex.bump,
      bumpScale: 0.045,
      roughness: 0.76,
      metalness: 0.02
    })
  );
  bRoot.add(bMesh);
  bRoot.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(5.82, 40, 40),
      createAtmosphereMaterial("#f2d0a0", 0.26, 3.6)
    )
  );
  bRoot.rotation.z = 0.14;
  group.add(bRoot);

  const updateBodyPositions = () => {
    bRoot.position.set(Math.cos(bAngle) * bOrbit, 0, Math.sin(bAngle) * bOrbit);
    gridMat.uniforms.uPlanetPos.value.set(bRoot.position.x, bRoot.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image:
  // Epsilon Eridani center-left, 3 debris belts sweeping diagonally, AEgir looming foreground-right!
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(6.5, 16.5, 51.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(5.2, -0.5, 3.5));

  const occBodies = [{ worldPos: new THREE.Vector3(), radius: 5.6 * 1.15 }];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out: THREE.Vector3) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      bRoot.getWorldPosition(occBodies[0].worldPos);
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        bAngle += delta * 0.055;
        bMesh.rotation.y += delta * 0.22;
        innerBelt.rotation.y += delta * 0.065;
        midBelt.rotation.y += delta * 0.038;
        outerBelt.rotation.y += delta * 0.015;
        updateBodyPositions();
      }
      starMat.uniforms.uTime.value = elapsed;
      const pulse = 1.0 + Math.sin(elapsed * 1.7) * 0.024;
      corona.scale.set(starRadius * 4.0 * pulse, starRadius * 4.0 * pulse, 1);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ff8c28");
        starLight.color.set("#ffb868");
      } else if (mode === 2) {
        coronaMat.color.set("#5c92ff");
        starLight.color.set("#72c8ff");
      } else {
        coronaMat.color.set("#ffa03a");
        starLight.color.set("#ffd69a");
      }
    }
  };
}
