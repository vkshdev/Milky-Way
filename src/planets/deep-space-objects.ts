import * as THREE from "three";
import { createPlanetRingMaterial } from "./planet-shaders.ts";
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
  update: (delta: number, elapsed: number, sunWorldPos: THREE.Vector3, paused: boolean) => void;
  setTier: (tier: PerformanceTier) => void;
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

  let dysAngle = 0.8;
  const pWorld = new THREE.Vector3();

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
    update: (delta: number, elapsed: number, sunWorldPos: THREE.Vector3, paused: boolean) => {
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

      // Gentle amber telemetry pulse on Voyager 1
      const pulse = 0.62 + Math.sin(elapsed * 2.8) * 0.32;
      (beacon.material as THREE.SpriteMaterial).opacity = pulse;
      beacon.scale.setScalar(1.0 + Math.sin(elapsed * 2.8) * 0.22);
    },
    setTier: (tier: PerformanceTier) => {
      zMat.opacity = tier === "LOW" ? 0.05 : tier === "MEDIUM" ? 0.08 : 0.11;
    }
  };
}
