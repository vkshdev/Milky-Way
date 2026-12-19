import * as THREE from "three";
import { mulberry32 } from "./noise.ts";

export interface AsteroidBeltInstance {
  group: THREE.Group;
  points: THREE.Points;
  rocks: THREE.InstancedMesh;
  hitTarget: THREE.Mesh;
  update: (delta: number) => void;
}

/**
 * Generates an irregular faceted rocky geometry so asteroids look like real tumbling stones,
 * not flat circles or dots.
 */
function createAsteroidGeometry(seed = 707): THREE.BufferGeometry {
  // Detail 0 (20 tris) + flatShading gives rugged rocky facets at 4x lower GPU cost
  const geo = new THREE.IcosahedronGeometry(1.0, 0);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    // Strictly position-based displacement so shared corners stay watertight
    const hash = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    const n = hash - Math.floor(hash);
    const scale = 0.72 + n * 0.46;
    v.multiplyScalar(scale);
    // Slight asteroid flattening
    v.y *= 0.80;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface BeltOptions {
  starSprite: THREE.Texture;
  innerRadius?: number;
  outerRadius?: number;
  dustCount?: number;
  rockCount?: number;
  baseRockSize?: number;
  rockTintHex?: string;
  dustOpacity?: number;
  rotationSpeed?: number;
  verticalSpread?: number;
  name?: string;
  bodyKey?: string;
  seed?: number;
}

function createBelt(options: BeltOptions): AsteroidBeltInstance {
  const innerRadius = options.innerRadius ?? 25.3;
  const outerRadius = options.outerRadius ?? 38.0;
  const dustCount = options.dustCount ?? 3200;
  const rockCount = options.rockCount ?? 420;
  const baseRockSize = options.baseRockSize ?? 0.34;
  const verticalSpread = options.verticalSpread ?? 1.4;
  const rotationSpeed = options.rotationSpeed ?? 0.036;
  const seed = options.seed ?? 9001;
  const rng = mulberry32(seed);

  const group = new THREE.Group();
  group.name = options.name ?? "MainAsteroidBelt";

  // 1. Fine rocky/icy dust particles framing the belt densely
  const positions = new Float32Array(dustCount * 3);
  const colors = new Float32Array(dustCount * 3);
  const baseTint = new THREE.Color(options.rockTintHex ?? "#c2ad96");

  for (let i = 0; i < dustCount; i += 1) {
    const t = rng();
    const bell = (rng() + rng() - 1.0) * 0.5;
    const r = innerRadius + (t * 0.65 + (bell + 0.5) * 0.35) * (outerRadius - innerRadius);
    const theta = rng() * Math.PI * 2;
    const y = (rng() + rng() - 1.0) * verticalSpread;

    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(theta) * r;

    const shade = 0.45 + rng() * 0.55;
    colors[i * 3] = baseTint.r * shade;
    colors[i * 3 + 1] = baseTint.g * shade;
    colors[i * 3 + 2] = baseTint.b * shade;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    map: options.starSprite,
    size: options.name === "KuiperBelt" ? 0.60 : 0.50,
    sizeAttenuation: true,
    transparent: true,
    opacity: options.dustOpacity ?? 0.82,
    vertexColors: true,
    depthWrite: false
  });

  const points = new THREE.Points(geo, mat);
  group.add(points);

  // 2. Single-draw-call InstancedMesh of real 3D faceted rocky stones
  const rockGeo = createAsteroidGeometry(seed + 13);
  const rockMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.92,
    metalness: 0.08,
    flatShading: true
  });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  for (let i = 0; i < rockCount; i += 1) {
    const r = innerRadius + (0.08 + rng() * 0.84) * (outerRadius - innerRadius);
    const theta = rng() * Math.PI * 2;
    const y = (rng() + rng() - 1.0) * verticalSpread * 0.9;

    dummy.position.set(Math.cos(theta) * r, y, Math.sin(theta) * r);
    dummy.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
    const s = baseRockSize * (0.45 + Math.pow(rng(), 1.8) * 1.45);
    dummy.scale.set(s * (0.7 + rng() * 0.6), s * (0.65 + rng() * 0.55), s * (0.75 + rng() * 0.6));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);

    const shade = 0.52 + rng() * 0.48;
    color.copy(baseTint).multiplyScalar(shade);
    rocks.setColorAt(i, color);
  }
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  group.add(rocks);

  // Invisible flat clickable ring so clicking anywhere on the inner/outer belt opens its Inspector panel
  const hitTarget = new THREE.Mesh(
    new THREE.RingGeometry(innerRadius, outerRadius, 96),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  hitTarget.rotation.x = -Math.PI * 0.5;
  hitTarget.userData.bodyKey = options.bodyKey ?? "belt-inner";
  group.add(hitTarget);

  return {
    group,
    points,
    rocks,
    hitTarget,
    update: (delta: number) => {
      group.rotation.y += delta * rotationSpeed;
    }
  };
}

/**
 * Main rocky asteroid belt located between Mars (~17.5 / 1.52 AU) and Jupiter (~59.8 / 5.20 AU).
 */
export function createAsteroidBelt(
  starSprite: THREE.Texture,
  innerRadius = 25.3,
  outerRadius = 38.0
): AsteroidBeltInstance {
  return createBelt({
    starSprite,
    innerRadius,
    outerRadius,
    dustCount: 14000,
    rockCount: 3000,
    baseRockSize: 0.17,
    rockTintHex: "#c9b39d",
    dustOpacity: 0.90,
    rotationSpeed: 0.036,
    verticalSpread: 1.9,
    name: "MainAsteroidBelt",
    bodyKey: "belt-inner",
    seed: 9001
  });
}

/**
 * Outer icy Kuiper Belt orbiting beyond Neptune (~346.2 / 30.1 AU).
 */
export function createKuiperBelt(
  starSprite: THREE.Texture,
  innerRadius = 358.0,
  outerRadius = 408.0
): AsteroidBeltInstance {
  return createBelt({
    starSprite,
    innerRadius,
    outerRadius,
    dustCount: 12000,
    rockCount: 2200,
    baseRockSize: 0.28,
    rockTintHex: "#abc2db",
    dustOpacity: 0.82,
    rotationSpeed: 0.014,
    verticalSpread: 6.5,
    name: "KuiperBelt",
    bodyKey: "belt-outer",
    seed: 9777
  });
}
