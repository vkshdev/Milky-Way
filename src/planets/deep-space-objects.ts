import * as THREE from "three";
import { createPlanetRingMaterial } from "./planet-shaders.ts";
import { mulberry32 } from "./noise.ts";
import type { PerformanceTier } from "../performance/performance-manager.ts";

export interface DeepSpaceTargetInfo {
  key: string;
  root: THREE.Group;
  displayRadius: number;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  inclination: number;
  isProbe?: boolean;
}

export interface DeepSpaceObjectsInstance {
  group: THREE.Group;
  hitTargets: THREE.Object3D[];
  targets: Map<string, DeepSpaceTargetInfo>;
  zodiacalMesh: THREE.Mesh;
  update: (
    delta: number,
    elapsed: number,
    sunWorldPos: THREE.Vector3,
    paused: boolean,
    earthLocalPos?: THREE.Vector3,
    camDistToSun?: number
  ) => void;
  setTier: (tier: PerformanceTier) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
}

function createCeresTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#8d8983";
  ctx.fillRect(0, 0, 256, 128);
  // Subtle craters + darker basins
  for (let i = 0; i < 65; i += 1) {
    const x = (i * 59) % 256;
    const y = (i * 37) % 128;
    const r = 2 + (i % 7) * 1.4;
    ctx.fillStyle = i % 2 === 0 ? "rgba(58,54,50,0.45)" : "rgba(158,154,148,0.3)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Iconic bright Occator Crater salt spots
  ctx.fillStyle = "rgba(242, 246, 252, 0.92)";
  ctx.beginPath();
  ctx.arc(146, 54, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(235, 240, 248, 0.7)";
  ctx.beginPath();
  ctx.arc(155, 58, 2.2, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createZodiacalTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0, "rgba(255, 232, 188, 0.45)");
  grad.addColorStop(0.28, "rgba(218, 204, 184, 0.16)");
  grad.addColorStop(0.62, "rgba(150, 155, 172, 0.05)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a clean, recognizable low-poly stylized Voyager 1 spacecraft mesh.
 * Reused for both the Solar System world and the left Inspector 3D preview.
 */
export function buildVoyagerProbeMesh(scale = 1.0): { group: THREE.Group; beacon: THREE.Sprite } {
  const g = new THREE.Group();
  g.scale.setScalar(scale);

  // Parabolic white high-gain dish antenna (3.7 m iconic silhouette)
  const dishPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10;
    dishPts.push(new THREE.Vector2(t * 0.92, t * t * 0.28));
  }
  const dishGeo = new THREE.LatheGeometry(dishPts, 24);
  const dishMat = new THREE.MeshStandardMaterial({ color: "#e6eaef", roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide });
  const dish = new THREE.Mesh(dishGeo, dishMat);
  dish.rotation.x = Math.PI * 0.5;
  g.add(dish);

  // Tripod feed horn above dish center
  const feedMat = new THREE.MeshStandardMaterial({ color: "#b6bec8", roughness: 0.4, metalness: 0.65 });
  const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.14, 10), feedMat);
  feed.rotation.x = Math.PI * 0.5;
  feed.position.z = 0.58;
  g.add(feed);
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.72, 6), feedMat);
    strut.position.set(Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0.36);
    strut.lookAt(0, 0, 0.58);
    strut.rotateX(Math.PI * 0.5);
    g.add(strut);
  }

  // Decagonal gold-foil instrument bus housing the Golden Record
  const bus = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.42, 0.24, 10),
    new THREE.MeshStandardMaterial({ color: "#c49c48", roughness: 0.38, metalness: 0.78 })
  );
  bus.rotation.x = Math.PI * 0.5;
  bus.position.z = -0.14;
  g.add(bus);

  // Golden Record accent plate on the side of the bus
  const record = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.11, 0.03, 16),
    new THREE.MeshStandardMaterial({ color: "#ffd86b", roughness: 0.2, metalness: 0.92, emissive: "#5e4308", emissiveIntensity: 0.35 })
  );
  record.position.set(0.42, 0, -0.14);
  record.rotation.z = Math.PI * 0.5;
  g.add(record);

  // RTG power boom + 3 cylindrical canisters
  const boomMat = new THREE.MeshStandardMaterial({ color: "#3d424a", roughness: 0.65, metalness: 0.5 });
  const rtgBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.35, 6), boomMat);
  rtgBoom.rotation.z = Math.PI * 0.5;
  rtgBoom.position.set(-0.78, -0.1, -0.14);
  g.add(rtgBoom);

  const rtgBody = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.48, 8), boomMat);
  rtgBody.rotation.z = Math.PI * 0.5;
  rtgBody.position.set(-1.32, -0.1, -0.14);
  g.add(rtgBody);

  // Long slender magnetometer boom extending outward
  const magBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 2.35, 6), feedMat);
  magBoom.rotation.z = Math.PI * 0.5;
  magBoom.position.set(1.25, 0.06, -0.14);
  g.add(magBoom);

  // Two thin plasma-wave whip antennas
  const whipGeo = new THREE.CylinderGeometry(0.008, 0.008, 1.45, 4);
  const w1 = new THREE.Mesh(whipGeo, feedMat);
  w1.position.set(0.18, 0.68, -0.25);
  w1.rotation.z = -0.35;
  g.add(w1);
  const w2 = new THREE.Mesh(whipGeo, feedMat);
  w2.position.set(-0.18, 0.68, -0.25);
  w2.rotation.z = 0.35;
  g.add(w2);

  // Tiny subtle pulsing amber telemetry beacon (helps spot probe in deep space)
  const beaconCanvas = document.createElement("canvas");
  beaconCanvas.width = 64;
  beaconCanvas.height = 64;
  const bCtx = beaconCanvas.getContext("2d")!;
  const bg = bCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
  bg.addColorStop(0, "rgba(255, 224, 150, 1)");
  bg.addColorStop(0.35, "rgba(255, 178, 72, 0.45)");
  bg.addColorStop(1, "rgba(0, 0, 0, 0)");
  bCtx.fillStyle = bg;
  bCtx.fillRect(0, 0, 64, 64);
  const bTex = new THREE.CanvasTexture(beaconCanvas);
  const beacon = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: bTex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  beacon.scale.setScalar(1.3);
  beacon.position.set(0, 0, 0.2);
  g.add(beacon);

  return { group: g, beacon };
}

/**
 * Builds a stylized low-poly James Webb Space Telescope (JWST) mesh
 * with its signature 5-layer kite sunshield and gold hexagonal primary mirror.
 */
export function buildJWSTProbeMesh(scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  g.scale.setScalar(scale);

  // Diamond/kite Kapton sunshield (layered thin metallic silver-violet plates)
  const shieldShape = new THREE.Shape();
  shieldShape.moveTo(0, 1.35);
  shieldShape.lineTo(0.88, 0.05);
  shieldShape.lineTo(0, -1.25);
  shieldShape.lineTo(-0.88, 0.05);
  shieldShape.closePath();
  const shieldGeo = new THREE.ShapeGeometry(shieldShape);
  for (let i = 0; i < 3; i += 1) {
    const shade = i === 0 ? "#8d94b0" : i === 1 ? "#b6bfd4" : "#d8dee8";
    const layer = new THREE.Mesh(
      shieldGeo,
      new THREE.MeshStandardMaterial({ color: shade, roughness: 0.35, metalness: 0.72, side: THREE.DoubleSide })
    );
    layer.rotation.x = -Math.PI * 0.5;
    layer.position.y = -0.18 + i * 0.06;
    layer.scale.setScalar(1.0 - i * 0.05);
    g.add(layer);
  }

  // Iconic gold-coated beryllium hexagonal primary mirror
  const mirrorMat = new THREE.MeshStandardMaterial({
    color: "#f2be42",
    roughness: 0.2,
    metalness: 0.92,
    emissive: "#5c3f06",
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide
  });
  const mirror = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.06, 6), mirrorMat);
  mirror.rotation.z = Math.PI * 0.5;
  mirror.position.set(0.0, 0.48, 0.0);
  g.add(mirror);

  // Secondary mirror + 3 slender tripod struts
  const strutMat = new THREE.MeshStandardMaterial({ color: "#2b303a", roughness: 0.65, metalness: 0.6 });
  const sec = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.04, 12), strutMat);
  sec.rotation.z = Math.PI * 0.5;
  sec.position.set(0.58, 0.48, 0.0);
  g.add(sec);
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 + Math.PI * 0.5;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.68, 5), strutMat);
    strut.position.set(0.28, 0.48 + Math.sin(a) * 0.20, Math.cos(a) * 0.20);
    strut.lookAt(0.58, 0.48, 0.0);
    strut.rotateX(Math.PI * 0.5);
    g.add(strut);
  }

  return g;
}

function createHeliopauseMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uOpacity: { value: 0.22 },
      uColor: { value: new THREE.Color("#6ba8d8") },
      uBowColor: { value: new THREE.Color("#a8e2ff") }
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position + vec3(0.0001));
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform vec3 uBowColor;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndotv = abs(dot(vWorldNormal, viewDir));
        float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);
        // Stronger bow-shock compression on leading -X nose against interstellar wind
        float bow = smoothstep(-0.2, 0.9, -vLocalDir.x);
        float ripple = 0.88 + 0.12 * sin(vLocalDir.x * 16.0 - uTime * 0.9 + vLocalDir.y * 8.0);
        vec3 col = mix(uColor, uBowColor, bow * 0.65) * ripple;
        float alpha = clamp(fresnel * (0.45 + 0.75 * bow) * uOpacity, 0.0, 0.36);
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function makeOrbitLoop(radius: number, inclination: number, opacity = 0.14): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const segs = 160;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius * Math.sin(inclination), Math.sin(a) * radius));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: "#b6c8e0", transparent: true, opacity, depthWrite: false })
  );
}

/**
 * Adds clickable Solar System deep-space objects without cluttering the bottom orb bar:
 * - Ceres (Main Belt dwarf planet with bright Occator salt spots)
 * - Haumea (rapidly spinning elongated icy dwarf planet with a faint ring)
 * - Eris (inclined outer dwarf planet with tiny moon Dysnomia)
 * - Voyager 1 (stylized probe cruising past the Kuiper Belt edge)
 * - Ultra-subtle inner zodiacal dust plane glow
 */
export function createDeepSpaceObjects(): DeepSpaceObjectsInstance {
  const group = new THREE.Group();
  group.name = "DeepSpaceObjects";

  const hitTargets: THREE.Object3D[] = [];
  const targets = new Map<string, DeepSpaceTargetInfo>();
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });

  // 1. Subtle zodiacal dust glow along the inner ecliptic plane
  const zMat = new THREE.MeshBasicMaterial({
    map: createZodiacalTexture(),
    transparent: true,
    opacity: 0.11,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const zodiacalMesh = new THREE.Mesh(new THREE.PlaneGeometry(148, 148), zMat);
  zodiacalMesh.rotation.x = -Math.PI * 0.5;
  zodiacalMesh.position.y = -0.3;
  zodiacalMesh.renderOrder = -2;
  group.add(zodiacalMesh);

  // 2. Ceres — rocky dwarf planet inside the Main Asteroid Belt (2.77 AU -> r=31.6)
  const ceresRoot = new THREE.Group();
  ceresRoot.name = "Body_Ceres";
  const ceresMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 32, 32),
    new THREE.MeshStandardMaterial({ map: createCeresTexture(), roughness: 0.94, metalness: 0.04 })
  );
  ceresMesh.userData.bodyKey = "ceres";
  ceresRoot.add(ceresMesh);
  const ceresHit = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 10), hitMat);
  ceresHit.userData.bodyKey = "ceres";
  ceresRoot.add(ceresHit);
  hitTargets.push(ceresHit);
  group.add(ceresRoot);
  group.add(makeOrbitLoop(31.6, 0.18, 0.12));
  targets.set("ceres", { key: "ceres", root: ceresRoot, displayRadius: 0.24, orbitRadius: 31.6, orbitAngle: 0.95, orbitSpeed: 0.072, inclination: 0.18 });

  // 3. Haumea — triaxial elongated spinning dwarf planet + icy ring inside Kuiper Belt
  const haumeaRoot = new THREE.Group();
  haumeaRoot.name = "Body_Haumea";
  const haumeaMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.30, 32, 32),
    new THREE.MeshStandardMaterial({ color: "#dce2e8", roughness: 0.58, metalness: 0.05 })
  );
  haumeaMesh.scale.set(1.48, 0.78, 1.0);
  haumeaMesh.userData.bodyKey = "haumea";
  haumeaRoot.add(haumeaMesh);
  const haumeaRingMat = createPlanetRingMaterial(0.38, 0.64, 0.80, true);
  const haumeaRing = new THREE.Mesh(new THREE.RingGeometry(0.64, 0.80, 72), haumeaRingMat);
  haumeaRing.rotation.x = Math.PI * 0.44;
  haumeaRoot.add(haumeaRing);
  const haumeaHit = new THREE.Mesh(new THREE.SphereGeometry(4.2, 10, 10), hitMat);
  haumeaHit.userData.bodyKey = "haumea";
  haumeaRoot.add(haumeaHit);
  hitTargets.push(haumeaHit);
  group.add(haumeaRoot);
  group.add(makeOrbitLoop(389.0, 0.42, 0.10));
  targets.set("haumea", { key: "haumea", root: haumeaRoot, displayRadius: 0.48, orbitRadius: 389.0, orbitAngle: 1.92, orbitSpeed: 0.017, inclination: 0.42 });

  // 4. Eris — bright icy dwarf planet beyond Pluto with tiny moon Dysnomia
  const erisRoot = new THREE.Group();
  erisRoot.name = "Body_Eris";
  const erisMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 32, 32),
    new THREE.MeshStandardMaterial({ color: "#d8dee6", roughness: 0.62, metalness: 0.04 })
  );
  erisMesh.userData.bodyKey = "eris";
  erisRoot.add(erisMesh);
  const dysnomia = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 16, 16),
    new THREE.MeshStandardMaterial({ color: "#8c929c", roughness: 0.92 })
  );
  erisRoot.add(dysnomia);
  const erisHit = new THREE.Mesh(new THREE.SphereGeometry(4.4, 10, 10), hitMat);
  erisHit.userData.bodyKey = "eris";
  erisRoot.add(erisHit);
  hitTargets.push(erisHit);
  group.add(erisRoot);
  group.add(makeOrbitLoop(432.0, 0.48, 0.10));
  targets.set("eris", { key: "eris", root: erisRoot, displayRadius: 0.34, orbitRadius: 432.0, orbitAngle: -1.42, orbitSpeed: 0.014, inclination: 0.48 });

  // 5. Voyager 1 — iconic interstellar probe cruising past the outer Kuiper edge
  const voyagerRoot = new THREE.Group();
  voyagerRoot.name = "Probe_Voyager1";
  const { group: probeMesh, beacon } = buildVoyagerProbeMesh(0.32);
  voyagerRoot.add(probeMesh);
  // Orient dish back toward the Sun / inner Solar System
  voyagerRoot.position.set(-285, 28, -305);
  voyagerRoot.lookAt(0, 0, 0);
  const vHit = new THREE.Mesh(new THREE.SphereGeometry(4.8, 10, 10), hitMat);
  vHit.userData.bodyKey = "voyager1";
  voyagerRoot.add(vHit);
  hitTargets.push(vHit);
  group.add(voyagerRoot);
  targets.set("voyager1", { key: "voyager1", root: voyagerRoot, displayRadius: 0.65, orbitRadius: 418, orbitAngle: 0, orbitSpeed: 0, inclination: 0, isProbe: true });

  // 6. James Webb Space Telescope (JWST) at Sun-Earth L2 halo orbit
  const jwstRoot = new THREE.Group();
  jwstRoot.name = "Probe_JWST";
  const jwstMesh = buildJWSTProbeMesh(0.28);
  jwstRoot.add(jwstMesh);
  const jwstHit = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 10), hitMat);
  jwstHit.userData.bodyKey = "jwst";
  jwstRoot.add(jwstHit);
  hitTargets.push(jwstHit);
  group.add(jwstRoot);
  targets.set("jwst", { key: "jwst", root: jwstRoot, displayRadius: 0.48, orbitRadius: 14.5, orbitAngle: 0, orbitSpeed: 0, inclination: 0, isProbe: true });

  // 7. Heliopause solar-wind bow-shock boundary shell (~472 units, stretched tailward)
  const helioMat = createHeliopauseMaterial();
  const helioGeo = new THREE.SphereGeometry(472, 48, 32);
  // Subtle asymmetric teardrop stretch along +X heliotail
  const hPos = helioGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < hPos.count; i += 1) {
    const x = hPos.getX(i);
    if (x > 0) hPos.setX(i, x * 1.28);
  }
  helioGeo.computeVertexNormals();
  const helioMesh = new THREE.Mesh(helioGeo, helioMat);
  helioMesh.name = "HeliopauseShell";
  helioMesh.renderOrder = -3;
  group.add(helioMesh);

  // 8. Outer icy Oort Cloud spherical halo (single draw-call Points, r = 620..1020)
  const oortCountMax = 3200;
  const oortRng = mulberry32(31415);
  const oortPos = new Float32Array(oortCountMax * 3);
  const oortCol = new Float32Array(oortCountMax * 3);
  for (let i = 0; i < oortCountMax; i += 1) {
    const r = 620 + Math.pow(oortRng(), 0.75) * 400;
    const th = oortRng() * Math.PI * 2;
    const ph = Math.acos(2 * oortRng() - 1);
    oortPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    oortPos[i * 3 + 1] = r * Math.cos(ph) * 0.92;
    oortPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const shade = 0.45 + oortRng() * 0.55;
    oortCol[i * 3] = 0.72 * shade;
    oortCol[i * 3 + 1] = 0.80 * shade;
    oortCol[i * 3 + 2] = 0.94 * shade;
  }
  const oortGeo = new THREE.BufferGeometry();
  oortGeo.setAttribute("position", new THREE.BufferAttribute(oortPos, 3));
  oortGeo.setAttribute("color", new THREE.BufferAttribute(oortCol, 3));
  const oortMat = new THREE.PointsMaterial({
    size: 1.65,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.24,
    vertexColors: true,
    depthWrite: false
  });
  const oortPoints = new THREE.Points(oortGeo, oortMat);
  oortPoints.name = "OortCloud";
  group.add(oortPoints);

  let oortBaseOpacity = 0.24;
  let dysAngle = 0.8;
  const pWorld = new THREE.Vector3();
  const earthDir = new THREE.Vector3(1, 0, 0);
  const upVec = new THREE.Vector3(0, 1, 0);
  const earthTan = new THREE.Vector3();

  const updatePositions = () => {
    targets.forEach((t) => {
      if (t.isProbe) return;
      t.root.position.set(
        Math.cos(t.orbitAngle) * t.orbitRadius,
        Math.sin(t.orbitAngle) * t.orbitRadius * Math.sin(t.inclination),
        Math.sin(t.orbitAngle) * t.orbitRadius
      );
    });
    dysnomia.position.set(Math.cos(dysAngle) * 0.92, Math.sin(dysAngle) * 0.14, Math.sin(dysAngle) * 0.92);
  };
  updatePositions();

  return {
    group,
    hitTargets,
    targets,
    zodiacalMesh,
    update: (
      delta: number,
      elapsed: number,
      sunWorldPos: THREE.Vector3,
      paused: boolean,
      earthLocalPos?: THREE.Vector3,
      camDistToSun = 260
    ) => {
      if (!paused) {
        targets.forEach((t) => {
          if (t.isProbe) return;
          t.orbitAngle += delta * t.orbitSpeed;
        });
        ceresMesh.rotation.y += delta * 0.45;
        haumeaMesh.rotation.y += delta * 1.45; // Real Haumea spins every ~3.9 hours!
        erisMesh.rotation.y += delta * 0.25;
        dysAngle += delta * 0.62;
        updatePositions();
      }
      haumeaRoot.getWorldPosition(pWorld);
      haumeaRingMat.uniforms.uPlanetWorldPos.value.copy(pWorld);
      haumeaRingMat.uniforms.uSunWorldPos.value.copy(sunWorldPos);

      // Update JWST halo orbit at Sun-Earth L2
      if (earthLocalPos && earthLocalPos.lengthSq() > 0.1) {
        const er = earthLocalPos.length();
        earthDir.copy(earthLocalPos).divideScalar(er);
        earthTan.crossVectors(upVec, earthDir).normalize();
        const haloX = Math.cos(elapsed * 0.85) * 0.55;
        const haloY = Math.sin(elapsed * 0.85) * 0.42;
        jwstRoot.position
          .copy(earthDir)
          .multiplyScalar(er + 3.05)
          .addScaledVector(earthTan, haloX)
          .addScaledVector(upVec, haloY);
        jwstRoot.lookAt(0, 0, 0);
      }

      // Gentle amber telemetry pulse on Voyager 1
      const pulse = 0.62 + Math.sin(elapsed * 2.8) * 0.32;
      (beacon.material as THREE.SpriteMaterial).opacity = pulse;
      beacon.scale.setScalar(1.0 + Math.sin(elapsed * 2.8) * 0.22);

      // Subtle Heliopause & Oort Cloud fade before Galactic macro overview
      const boundaryFade = 1.0 - THREE.MathUtils.smoothstep(camDistToSun, 820, 1480);
      helioMat.uniforms.uTime.value = elapsed;
      helioMat.uniforms.uOpacity.value = 0.20 * boundaryFade;
      helioMesh.visible = boundaryFade > 0.01;
      oortPoints.visible = boundaryFade > 0.01;
      oortMat.opacity = oortBaseOpacity * boundaryFade;
      oortPoints.rotation.y += paused ? 0 : delta * 0.002;
    },
    setTier: (tier: PerformanceTier) => {
      zMat.opacity = tier === "LOW" ? 0.05 : tier === "MEDIUM" ? 0.08 : 0.11;
      oortBaseOpacity = tier === "LOW" ? 0.14 : tier === "MEDIUM" ? 0.19 : 0.24;
      oortGeo.setDrawRange(0, tier === "LOW" ? 1100 : tier === "MEDIUM" ? 2000 : oortCountMax);
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      if (mode === 1) {
        helioMat.uniforms.uColor.value.set("#c97a3a");
        helioMat.uniforms.uBowColor.value.set("#ffd18a");
        oortMat.color.set("#ffdbb4");
      } else if (mode === 2) {
        helioMat.uniforms.uColor.value.set("#3896d8");
        helioMat.uniforms.uBowColor.value.set("#b278ff");
        oortMat.color.set("#a2e2ff");
      } else {
        helioMat.uniforms.uColor.value.set("#6ba8d8");
        helioMat.uniforms.uBowColor.value.set("#a8e2ff");
        oortMat.color.set("#ffffff");
      }
    }
  };
}
