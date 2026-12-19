import * as THREE from "three";
import { mulberry32 } from "./noise.ts";

interface HeroMoonSpec {
  name: string;
  radius: number;
  orbitRadius: number;
  speed: number; // rad/s (negative = retrograde)
  inclination: number;
  phase: number;
  color: string;
  roughness: number;
  hasOrbitLine?: boolean;
}

interface MinorSwarmSpec {
  count: number;
  innerRadius: number;
  outerRadius: number;
  speed: number;
  color: string;
}

interface PlanetMoonCatalog {
  heroes: HeroMoonSpec[];
  minorSwarm?: MinorSwarmSpec;
}

export interface AttachedMoonSystem {
  group: THREE.Group;
  update: (delta: number) => void;
}

/**
 * Scientifically accurate moon catalog matching our Inspector counts:
 * - Mars: 2 (Phobos, Deimos)
 * - Jupiter: 95 (4 Galilean hero moons + 91 minor irregular moons)
 * - Saturn: 146 (7 major hero moons + 139 minor ring/irregular moons)
 * - Uranus: 28 (5 major hero moons + 23 minor moons)
 * - Neptune: 16 (3 major hero moons incl. retrograde Triton + 13 minor moons)
 * (Earth's Moon is managed separately for close-up hero framing.)
 */
const MOON_CATALOG: Record<string, PlanetMoonCatalog> = {
  mars: {
    heroes: [
      { name: "Phobos", radius: 0.085, orbitRadius: 1.08, speed: 1.45, inclination: 0.08, phase: 0.4, color: "#9c8a7a", roughness: 0.96, hasOrbitLine: true },
      { name: "Deimos", radius: 0.062, orbitRadius: 1.62, speed: 0.82, inclination: 0.14, phase: 2.6, color: "#b5a695", roughness: 0.96, hasOrbitLine: true }
    ]
  },
  jupiter: {
    heroes: [
      { name: "Io", radius: 0.24, orbitRadius: 4.55, speed: 0.98, inclination: 0.02, phase: 0.2, color: "#e8cf68", roughness: 0.85, hasOrbitLine: true },
      { name: "Europa", radius: 0.21, orbitRadius: 5.75, speed: 0.72, inclination: 0.04, phase: 1.9, color: "#dfd5c3", roughness: 0.62, hasOrbitLine: true },
      { name: "Ganymede", radius: 0.31, orbitRadius: 7.35, speed: 0.50, inclination: 0.05, phase: 3.6, color: "#9c8e7f", roughness: 0.88, hasOrbitLine: true },
      { name: "Callisto", radius: 0.28, orbitRadius: 9.25, speed: 0.34, inclination: 0.06, phase: 5.1, color: "#6e655c", roughness: 0.94, hasOrbitLine: true }
    ],
    minorSwarm: { count: 91, innerRadius: 10.6, outerRadius: 16.5, speed: 0.09, color: "#a89f96" }
  },
  saturn: {
    heroes: [
      { name: "Mimas", radius: 0.09, orbitRadius: 6.45, speed: 1.05, inclination: 0.06, phase: 0.3, color: "#c9c4bc", roughness: 0.9 },
      { name: "Enceladus", radius: 0.11, orbitRadius: 6.95, speed: 0.88, inclination: 0.05, phase: 1.7, color: "#e8eef5", roughness: 0.45, hasOrbitLine: true },
      { name: "Tethys", radius: 0.13, orbitRadius: 7.55, speed: 0.74, inclination: 0.06, phase: 2.9, color: "#d4cec6", roughness: 0.82 },
      { name: "Dione", radius: 0.14, orbitRadius: 8.20, speed: 0.62, inclination: 0.05, phase: 4.1, color: "#ccc8c2", roughness: 0.85 },
      { name: "Rhea", radius: 0.17, orbitRadius: 9.05, speed: 0.48, inclination: 0.07, phase: 5.4, color: "#b8b4ad", roughness: 0.88, hasOrbitLine: true },
      { name: "Titan", radius: 0.30, orbitRadius: 10.65, speed: 0.32, inclination: 0.06, phase: 0.9, color: "#e0a24d", roughness: 0.74, hasOrbitLine: true },
      { name: "Iapetus", radius: 0.16, orbitRadius: 12.60, speed: 0.21, inclination: 0.24, phase: 3.2, color: "#8c8276", roughness: 0.92 }
    ],
    minorSwarm: { count: 139, innerRadius: 13.6, outerRadius: 19.5, speed: 0.07, color: "#b8b0a3" }
  },
  uranus: {
    heroes: [
      { name: "Miranda", radius: 0.08, orbitRadius: 3.15, speed: 0.95, inclination: 0.18, phase: 0.5, color: "#bcc4cc", roughness: 0.9 },
      { name: "Ariel", radius: 0.12, orbitRadius: 3.75, speed: 0.72, inclination: 0.14, phase: 1.8, color: "#d0d6dc", roughness: 0.78, hasOrbitLine: true },
      { name: "Umbriel", radius: 0.12, orbitRadius: 4.40, speed: 0.56, inclination: 0.12, phase: 3.0, color: "#8c9096", roughness: 0.94 },
      { name: "Titania", radius: 0.16, orbitRadius: 5.25, speed: 0.41, inclination: 0.10, phase: 4.4, color: "#b8c0c8", roughness: 0.85, hasOrbitLine: true },
      { name: "Oberon", radius: 0.15, orbitRadius: 6.10, speed: 0.31, inclination: 0.12, phase: 5.6, color: "#a4a09c", roughness: 0.88, hasOrbitLine: true }
    ],
    minorSwarm: { count: 23, innerRadius: 6.8, outerRadius: 10.2, speed: 0.08, color: "#9eb4c4" }
  },
  neptune: {
    heroes: [
      { name: "Proteus", radius: 0.09, orbitRadius: 2.35, speed: 0.92, inclination: 0.06, phase: 0.8, color: "#8e949c", roughness: 0.95 },
      { name: "Triton", radius: 0.20, orbitRadius: 3.45, speed: -0.54, inclination: 0.38, phase: 2.2, color: "#d8c4be", roughness: 0.72, hasOrbitLine: true },
      { name: "Nereid", radius: 0.08, orbitRadius: 5.15, speed: 0.24, inclination: 0.42, phase: 4.7, color: "#a4b0be", roughness: 0.92, hasOrbitLine: true }
    ],
    minorSwarm: { count: 13, innerRadius: 5.9, outerRadius: 8.8, speed: -0.07, color: "#94abc4" }
  },
  pluto: {
    heroes: [
      { name: "Charon", radius: 0.15, orbitRadius: 0.88, speed: 0.65, inclination: 0.12, phase: 0.6, color: "#a49c96", roughness: 0.9, hasOrbitLine: true }
    ],
    minorSwarm: { count: 4, innerRadius: 1.35, outerRadius: 2.05, speed: 0.28, color: "#c2cad4" }
  }
};

function createMoonOrbitLine(radius: number, inclination: number): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const segs = 72;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius * Math.sin(inclination), Math.sin(a) * radius));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: "#dce6f5", transparent: true, opacity: 0.20, depthWrite: false })
  );
}

/**
 * Builds the full scientifically indexed moon system for a planet:
 * detailed major hero moons + a single lightweight Points swarm representing all minor irregular moons.
 */
export function createPlanetMoons(
  planetKey: string,
  starSprite: THREE.Texture
): AttachedMoonSystem | null {
  const catalog = MOON_CATALOG[planetKey];
  if (!catalog) return null;

  const group = new THREE.Group();
  group.name = `Moons_${planetKey}`;

  const sharedSphereGeo = new THREE.SphereGeometry(1.0, 16, 16);
  const heroState: Array<{ mesh: THREE.Mesh; spec: HeroMoonSpec; angle: number }> = [];

  for (const spec of catalog.heroes) {
    const mat = new THREE.MeshStandardMaterial({
      color: spec.color,
      roughness: spec.roughness,
      metalness: 0.04
    });
    const mesh = new THREE.Mesh(sharedSphereGeo, mat);
    mesh.scale.setScalar(spec.radius);
    mesh.name = `Moon_${spec.name}`;
    group.add(mesh);

    if (spec.hasOrbitLine) {
      group.add(createMoonOrbitLine(spec.orbitRadius, spec.inclination));
    }

    heroState.push({ mesh, spec, angle: spec.phase });
  }

  let minorPoints: THREE.Points | null = null;
  let minorSpeed = 0;
  if (catalog.minorSwarm) {
    const s = catalog.minorSwarm;
    minorSpeed = s.speed;
    const rng = mulberry32(planetKey.charCodeAt(0) * 997 + s.count);
    const positions = new Float32Array(s.count * 3);
    const colors = new Float32Array(s.count * 3);
    const base = new THREE.Color(s.color);

    for (let i = 0; i < s.count; i += 1) {
      const r = s.innerRadius + rng() * (s.outerRadius - s.innerRadius);
      const theta = rng() * Math.PI * 2;
      const inc = (rng() - 0.5) * 0.65;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = Math.sin(theta) * r * Math.sin(inc);
      positions[i * 3 + 2] = Math.sin(theta) * r * Math.cos(inc);

      const shade = 0.58 + rng() * 0.42;
      colors[i * 3] = base.r * shade;
      colors[i * 3 + 1] = base.g * shade;
      colors[i * 3 + 2] = base.b * shade;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      map: starSprite,
      size: 0.18,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.72,
      vertexColors: true,
      depthWrite: false
    });
    minorPoints = new THREE.Points(geo, mat);
    minorPoints.name = `MinorMoons_${planetKey}`;
    group.add(minorPoints);
  }

  const positionHeroes = () => {
    for (const h of heroState) {
      const { spec, angle } = h;
      h.mesh.position.set(
        Math.cos(angle) * spec.orbitRadius,
        Math.sin(angle) * spec.orbitRadius * Math.sin(spec.inclination),
        Math.sin(angle) * spec.orbitRadius
      );
    }
  };
  positionHeroes();

  return {
    group,
    update: (delta: number) => {
      for (const h of heroState) {
        h.angle += delta * h.spec.speed;
        h.mesh.rotation.y += delta * 0.32;
      }
      positionHeroes();
      if (minorPoints) {
        minorPoints.rotation.y += delta * minorSpeed;
      }
    }
  };
}
