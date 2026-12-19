import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import init, { GravitySimulation } from "../rust-physics/pkg/rust_physics.js";
import {
  createMilkyWayStars,
  createSolarAnchor,
  createInterstellarDustLanes,
  createFermiBubbles,
  generateGalaxyTextureSet,
  getGalacticViewPresets,
  GALACTIC_CONSTANTS,
  type GalaxyTextureSet
} from "./galaxy/index.ts";
import { createSagittariusACore } from "./shaders/index.ts";
import { ScaleController } from "./camera/index.ts";
import { GalacticRadar, SceneLabels, TargetInspector, type LabelAnchor } from "./ui/index.ts";
import { PerformanceManager } from "./performance/index.ts";
import {
  CELESTIAL_DATABASE,
  HERO_ORBIT_LAYOUT,
  PlanetPreviewRenderer,
  createAsteroidBelt,
  createKuiperBelt,
  createPlanetMoons,
  createCometsSystem,
  createAtmosphereMaterial,
  createEarthCloudsMaterial,
  createEarthMaterial,
  createGravityGridMaterial,
  createPlanetRingMaterial,
  createSunMaterial,
  generateAllPlanetTextures,
  mulberry32,
  type AsteroidBeltInstance,
  type AttachedMoonSystem,
  type CometsSystemInstance,
  type EarthTextureBundle,
  type PlanetTextureBundle
} from "./planets/index.ts";

export interface BodyMetadata {
  name: string;
  radius: number;
  color: string;
  trail_color: string;
  glow_color: string;
  parent_index?: number | null;
  is_sun: boolean;
}

export interface BodyVisualEntry {
  key: string;
  metadata: BodyMetadata;
  root: THREE.Group;
  tiltGroup: THREE.Group;
  mesh: THREE.Mesh;
  clouds?: THREE.Mesh;
  ring?: THREE.Mesh;
  ringMat?: THREE.ShaderMaterial;
  earthMat?: THREE.ShaderMaterial;
  cloudMat?: THREE.ShaderMaterial;
  sunMat?: THREE.ShaderMaterial;
  corona?: THREE.Sprite;
  glint?: THREE.Sprite;
  displayRadius: number;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  inclination: number;
}

type AppViewMode = "sol" | "galaxy" | "sgrA" | "planet";

const GALAXY_SCALE = 300.0;

// Visual angular speeds (rad/s) preserving Kepler order (inner faster, outer clearly gliding around Sun)
const VISUAL_ORBIT_SPEEDS: Record<string, number> = {
  mercury: 0.22,
  venus: 0.155,
  earth: 0.12,
  mars: 0.092,
  jupiter: 0.058,
  saturn: 0.044,
  uranus: 0.032,
  neptune: 0.025,
  pluto: 0.019,
  moon: 0.85
};

// Authentic relative axial rotation speeds (rad/s; Venus, Uranus & Pluto retrograde)
const AXIAL_SPIN_SPEEDS: Record<string, number> = {
  sun: 0.08,
  mercury: 0.14,
  venus: -0.08,
  earth: 0.38,
  mars: 0.36,
  jupiter: 0.78,
  saturn: 0.68,
  uranus: -0.48,
  neptune: 0.50,
  pluto: -0.22
};

const perfManager = new PerformanceManager();
const canvasEl = document.querySelector("#scene") as HTMLCanvasElement;

const renderer = new THREE.WebGLRenderer({
  canvas: canvasEl,
  antialias: true,
  alpha: false,
  powerPreference: "high-performance",
  logarithmicDepthBuffer: false
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, perfManager.getConfig().maxPixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.setClearColor(0x000000, 1);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

// Post-processing: Lightweight 2x MSAA offscreen target (sharp edges, half the VRAM of 4x MSAA)
const msaaTarget = new THREE.WebGLRenderTarget(
  Math.max(1, Math.floor(window.innerWidth * renderer.getPixelRatio())),
  Math.max(1, Math.floor(window.innerHeight * renderer.getPixelRatio())),
  {
    type: THREE.HalfFloatType,
    samples: renderer.capabilities.isWebGL2 ? 2 : 0
  }
);
const composer = new EffectComposer(renderer, msaaTarget);
const renderPass = new RenderPass(scene, new THREE.PerspectiveCamera());
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.max(1, Math.floor(window.innerWidth * 0.5)), Math.max(1, Math.floor(window.innerHeight * 0.5))),
  0.11, // crisp tight glow — no blue haze washing over black space
  0.16,
  1.08  // trigger only on intense Sun/core highlights, not blue stars or arms
);
bloomPass.enabled = perfManager.getConfig().bloomQuality > 0;
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

const solarGalacticPos = new THREE.Vector3(
  GALACTIC_CONSTANTS.SOLAR_POSITION.x * GALAXY_SCALE,
  GALACTIC_CONSTANTS.SOLAR_POSITION.y * GALAXY_SCALE,
  GALACTIC_CONSTANTS.SOLAR_POSITION.z * GALAXY_SCALE
);

const solarSystemGroup = new THREE.Group();
solarSystemGroup.position.copy(solarGalacticPos);
scene.add(solarSystemGroup);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.15, 48000);
renderPass.camera = camera;

const initialSolPreset = getGalacticViewPresets(GALAXY_SCALE).solSystem;
camera.position.copy(initialSolPreset.cameraPosition);

const controls = new OrbitControls(camera, canvasEl);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.enablePan = true;
controls.minDistance = 2.0;
controls.maxDistance = 22000;
controls.target.copy(initialSolPreset.targetPosition);
controls.update();

// Lighting carefully calibrated for vivid readable planets + natural day/night terminators
const ambientLight = new THREE.AmbientLight("#38507c", 0.42);
const hemiLight = new THREE.HemisphereLight("#8cb4ff", "#101828", 0.48);
const sunLight = new THREE.PointLight("#fff4df", 3.6, 1600, 0.14);
const frontFillLight = new THREE.DirectionalLight("#c8dcff", 0.38);
frontFillLight.position.set(160, 120, 480);
scene.add(ambientLight, hemiLight);
solarSystemGroup.add(sunLight);
solarSystemGroup.add(frontFillLight);

// Runtime state
let simulation: GravitySimulation;
let bodyEntries: BodyVisualEntry[] = [];
let milkyWay: ReturnType<typeof createMilkyWayStars> | null = null;
let solarAnchor: ReturnType<typeof createSolarAnchor> | null = null;
let scaleController: ScaleController | null = null;
let sagittariusA: ReturnType<typeof createSagittariusACore> | null = null;
let dustLanes: ReturnType<typeof createInterstellarDustLanes> | null = null;
let fermiBubbles: ReturnType<typeof createFermiBubbles> | null = null;
let galacticRadar: GalacticRadar | null = null;
let targetInspector: TargetInspector | null = null;
let sceneLabels: SceneLabels | null = null;
let previewRenderer: PlanetPreviewRenderer | null = null;
let asteroidBelt: AsteroidBeltInstance | null = null;
let kuiperBelt: AsteroidBeltInstance | null = null;
let cometsSystem: CometsSystemInstance | null = null;
const planetMoonSystems: AttachedMoonSystem[] = [];
let galaxyBackdropGroup: THREE.Group | null = null;
let localStarfield: THREE.Points | null = null;
let gravityFieldGroup: THREE.Group | null = null;
let gravityGridMat: THREE.ShaderMaterial | null = null;
let moonOrbitGuide: THREE.LineLoop | null = null;
let orbitGuidesGroup: THREE.Group | null = null;
let galaxyTextures: GalaxyTextureSet | null = null;

let appViewMode: AppViewMode = "sol";
let selectedBodyKey = "saturn"; // Matches Reference View 1 on launch
let focusedPlanetKey: string | null = null;
let orbitalPaused = false;
let currentSpectralMode: 0 | 1 | 2 = 0;

// Deep space local pinpoint starfield
function createLocalStarfield(starSprite: THREE.Texture): THREE.Points {
  const count = 5200;
  const rng = mulberry32(4242);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 1) {
    const radius = 1050 + rng() * 1650;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const roll = rng();
    const tint = new THREE.Color(
      roll < 0.16 ? "#ffe2b0" : roll < 0.42 ? "#bfd8ff" : "#f4f7ff"
    );
    const dim = 0.42 + Math.pow(rng(), 2.0) * 0.58;
    colors[i * 3] = tint.r * dim;
    colors[i * 3 + 1] = tint.g * dim;
    colors[i * 3 + 2] = tint.b * dim;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    map: starSprite,
    size: 2.6,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.94,
    vertexColors: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const pts = new THREE.Points(geo, mat);
  pts.name = "LocalStarfield";
  return pts;
}

/**
 * Dramatic diagonal Milky Way horizon backdrop shown inside Solar System & Earth views
 * (matching Reference Images 1, 3, and 4) and smoothly faded out during the 3D Galactic Overview.
 */
function createGalacticBandBackdrop(textures: GalaxyTextureSet): THREE.Group {
  const group = new THREE.Group();
  group.name = "GalacticHorizonBand";

  const bandGeo = new THREE.PlaneGeometry(3200, 1380);
  const bandMat = new THREE.MeshBasicMaterial({
    map: textures.visible,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  const bandMesh = new THREE.Mesh(bandGeo, bandMat);
  bandMesh.name = "bandMesh";
  // Single sweeping diagonal galactic disc across the upper sky behind the full 30 AU Solar System
  bandMesh.position.set(-90, 380, -1080);
  bandMesh.rotation.set(-1.18, 0.14, 0.28);
  group.add(bandMesh);

  // Distant lensed Sagittarius A* locked dead-center inside the Milky Way backdrop nucleus
  const coreGroup = new THREE.Group();
  coreGroup.name = "horizonSgrA";
  coreGroup.position.set(0, 0, 2);

  const glowSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textures.coronaSprite,
      color: "#ffbe68",
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  glowSprite.scale.set(170, 56, 1);
  glowSprite.renderOrder = 1;
  coreGroup.add(glowSprite);

  const diskRing = new THREE.Mesh(
    new THREE.RingGeometry(12.5, 68, 96),
    new THREE.MeshBasicMaterial({
      map: textures.coronaSprite,
      color: "#ffc972",
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  diskRing.renderOrder = 2;
  coreGroup.add(diskRing);

  const shadow = new THREE.Mesh(
    new THREE.SphereGeometry(12, 24, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, depthWrite: false })
  );
  shadow.renderOrder = 3;
  coreGroup.add(shadow);

  bandMesh.add(coreGroup);
  return group;
}

/**
 * Single-draw-call GPU spacetime gravity fabric extending past Neptune (maxRadius = 405)
 * with ultra-fine anti-aliased multi-scale cells (0.5 / 2.0 / 8.0) and live planet curvature wells.
 */
function createRefinedGravityGrid(maxRadius = 405): THREE.Group {
  const group = new THREE.Group();
  const mat = createGravityGridMaterial(maxRadius);
  gravityGridMat = mat;

  const size = maxRadius * 2.05;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size, 192, 192), mat);
  mesh.rotation.x = -Math.PI * 0.5;
  mesh.position.y = -1.4;
  mesh.renderOrder = -1;
  group.add(mesh);

  return group;
}

function createOrbitGuide(radius: number, inclination = 0, opacity = 0.28, segments = 192): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const y = Math.sin(a) * radius * Math.sin(inclination);
    pts.push(new THREE.Vector3(x, y, z));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: "#d6e2f2", transparent: true, opacity, depthWrite: false })
  );
}

function buildSolarBodies(
  metadata: BodyMetadata[],
  planetTextures: ReturnType<typeof generateAllPlanetTextures>,
  coronaSprite: THREE.CanvasTexture,
  starSprite: THREE.CanvasTexture
): void {
  const keyMap: Record<string, string> = {
    Sun: "sun",
    Mercury: "mercury",
    Venus: "venus",
    Earth: "earth",
    Moon: "moon",
    Mars: "mars",
    Jupiter: "jupiter",
    Saturn: "saturn",
    Uranus: "uranus",
    Neptune: "neptune",
    Pluto: "pluto"
  };

  // Append Pluto (Kuiper Belt dwarf planet) if Rust metadata doesn't include it
  const extendedMetadata: BodyMetadata[] = metadata.some((m) => m.name === "Pluto")
    ? metadata
    : [
        ...metadata,
        {
          name: "Pluto",
          radius: 0.56,
          color: "#d4baa4",
          trail_color: "#cbb29e",
          glow_color: "#e6d8cc",
          parent_index: 0,
          is_sun: false
        }
      ];

  orbitGuidesGroup = new THREE.Group();
  solarSystemGroup.add(orbitGuidesGroup);

  extendedMetadata.forEach((meta, idx) => {
    const key = keyMap[meta.name] ?? meta.name.toLowerCase();
    const layout = HERO_ORBIT_LAYOUT[meta.name];
    const isSun = meta.is_sun || meta.name === "Sun";
    const isMoon = meta.name === "Moon";
    const displayRadius = isSun ? 2.6 : isMoon ? 0.23 : (layout?.radius ?? meta.radius);
    const orbitRadius = isSun ? 0 : isMoon ? 2.2 : (layout?.orbitRadius ?? 20 + idx * 10);
    const orbitAngle = layout?.angleRad ?? idx * 0.8;
    const inclination = isMoon ? 0.14 : (layout?.inclination ?? 0.03);
    const orbitSpeed = isSun ? 0 : (VISUAL_ORBIT_SPEEDS[key] ?? 0.05);

    const root = new THREE.Group();
    root.name = `Body_${meta.name}`;
    root.userData.bodyKey = key;

    const tiltGroup = new THREE.Group();
    const dataInfo = CELESTIAL_DATABASE[key];
    if (dataInfo && !isSun && !isMoon) {
      tiltGroup.rotation.z = THREE.MathUtils.degToRad(meta.name === "Uranus" ? -72 : dataInfo.axialTiltDeg * 0.65);
    }
    root.add(tiltGroup);

    let mesh: THREE.Mesh;
    let clouds: THREE.Mesh | undefined;
    let ring: THREE.Mesh | undefined;
    let ringMat: THREE.ShaderMaterial | undefined;
    let earthMat: THREE.ShaderMaterial | undefined;
    let cloudMat: THREE.ShaderMaterial | undefined;
    let sunMat: THREE.ShaderMaterial | undefined;
    let corona: THREE.Sprite | undefined;
    let glint: THREE.Sprite | undefined;

    if (isSun) {
      sunMat = createSunMaterial();
      mesh = new THREE.Mesh(new THREE.SphereGeometry(displayRadius, 64, 64), sunMat);
      corona = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: coronaSprite,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0.94
        })
      );
      corona.scale.set(displayRadius * 4.4, displayRadius * 4.4, 1);
      root.add(corona);
    } else if (meta.name === "Earth") {
      const eb: EarthTextureBundle = planetTextures.earth;
      earthMat = createEarthMaterial(eb);
      mesh = new THREE.Mesh(new THREE.SphereGeometry(displayRadius, 72, 72), earthMat);
      mesh.rotation.y = 0.52; // Americas facing camera for close-up View 3

      cloudMat = createEarthCloudsMaterial(eb.clouds);
      clouds = new THREE.Mesh(new THREE.SphereGeometry(displayRadius * 1.015, 64, 64), cloudMat);
      tiltGroup.add(clouds);

      const atmoFront = new THREE.Mesh(
        new THREE.SphereGeometry(displayRadius * 1.032, 48, 48),
        createAtmosphereMaterial("#54adff", 0.72, 3.8)
      );
      tiltGroup.add(atmoFront);

      const atmoHalo = new THREE.Mesh(
        new THREE.SphereGeometry(displayRadius * 1.09, 48, 48),
        createAtmosphereMaterial("#2f8cff", 0.24, 4.0, true)
      );
      tiltGroup.add(atmoHalo);
    } else {
      const bundleMap: Record<string, PlanetTextureBundle> = {
        Mercury: planetTextures.mercury,
        Venus: planetTextures.venus,
        Moon: planetTextures.moon,
        Mars: planetTextures.mars,
        Jupiter: planetTextures.jupiter,
        Saturn: planetTextures.saturn,
        Uranus: planetTextures.uranus,
        Neptune: planetTextures.neptune,
        Pluto: planetTextures.mercury
      };
      const bundle = bundleMap[meta.name] ?? planetTextures.mercury;
      const mat = new THREE.MeshStandardMaterial({
        map: bundle.albedo,
        color: meta.name === "Pluto" ? "#e2c8b2" : "#ffffff",
        bumpMap: bundle.bump,
        bumpScale: bundle.bump ? 0.08 : 0,
        roughness: meta.name === "Mercury" || meta.name === "Moon" || meta.name === "Mars" || meta.name === "Pluto" ? 0.94 : 0.78,
        metalness: 0.02
      });
      mesh = new THREE.Mesh(new THREE.SphereGeometry(displayRadius, 64, 64), mat);

      // Subtle atmospheric rim glows on planets with atmospheres
      const atmoDefs: Record<string, [string, number]> = {
        Venus: ["#f2cf94", 0.30],
        Mars: ["#df8456", 0.16],
        Jupiter: ["#f0d2a8", 0.14],
        Saturn: ["#f2dfb4", 0.14],
        Uranus: ["#86e2f5", 0.28],
        Neptune: ["#4d8cff", 0.36]
      };
      const atmo = atmoDefs[meta.name];
      if (atmo) {
        tiltGroup.add(
          new THREE.Mesh(
            new THREE.SphereGeometry(displayRadius * 1.036, 36, 36),
            createAtmosphereMaterial(atmo[0], atmo[1], 3.8)
          )
        );
      }

      if (meta.name === "Saturn") {
        const innerR = displayRadius * 1.24;
        const outerR = displayRadius * 2.38;
        ringMat = createPlanetRingMaterial(displayRadius, innerR, outerR, false);
        ring = new THREE.Mesh(new THREE.RingGeometry(innerR, outerR, 160), ringMat);
        ring.rotation.x = Math.PI * 0.48;
        tiltGroup.add(ring);
      } else if (meta.name === "Uranus") {
        const innerR = displayRadius * 1.48;
        const outerR = displayRadius * 1.98;
        ringMat = createPlanetRingMaterial(displayRadius, innerR, outerR, true);
        ring = new THREE.Mesh(new THREE.RingGeometry(innerR, outerR, 128), ringMat);
        ring.rotation.x = Math.PI * 0.46;
        tiltGroup.add(ring);
      }
    }

    mesh.userData.bodyKey = key;
    tiltGroup.add(mesh);

    // Larger invisible hit sphere around tiny distant Pluto so clicking it in 3D is effortless
    if (key === "pluto") {
      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(4.2, 10, 10),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
      );
      hitMesh.userData.bodyKey = "pluto";
      root.add(hitMesh);
    }

    // Subtle spacecraft-style optical glint when planets are viewed from far across the Solar System
    if (!isSun && !isMoon) {
      const glintColor = meta.name === "Earth" ? "#9bd4ff"
        : meta.name === "Mars" ? "#ffb08a"
        : meta.name === "Venus" ? "#ffe4b5"
        : meta.name === "Jupiter" ? "#ffe1b8"
        : meta.name === "Saturn" ? "#f5e3b8"
        : meta.name === "Uranus" ? "#9eeaf7"
        : meta.name === "Neptune" ? "#7ea8ff"
        : "#e2d6c8";
      glint = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: starSprite,
          color: glintColor,
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      glint.scale.setScalar(displayRadius * 2.8);
      root.add(glint);
    }

    solarSystemGroup.add(root);

    if (!isSun && !isMoon) {
      orbitGuidesGroup!.add(createOrbitGuide(orbitRadius, inclination, 0.24, 256));
      const moonSys = createPlanetMoons(key, starSprite);
      if (moonSys) {
        root.add(moonSys.group);
        planetMoonSystems.push(moonSys);
      }
    }

    bodyEntries.push({
      key,
      metadata: meta,
      root,
      tiltGroup,
      mesh,
      clouds,
      ring,
      ringMat,
      earthMat,
      cloudMat,
      sunMat,
      corona,
      glint,
      displayRadius,
      orbitRadius,
      orbitAngle,
      orbitSpeed,
      inclination
    });
  });

  // Add subtle tilted Moon orbit guide around Earth
  const earthEntry = bodyEntries.find((e) => e.key === "earth");
  if (earthEntry) {
    moonOrbitGuide = createOrbitGuide(2.2, 0.14, 0.34, 128);
    earthEntry.root.add(moonOrbitGuide);
  }
}

function getBodyEntry(key: string): BodyVisualEntry | undefined {
  return bodyEntries.find((e) => e.key === key);
}

function updateSolarPositions(delta: number, elapsed: number): void {
  const earthEntry = getBodyEntry("earth");
  const sunEntry = getBodyEntry("sun");
  const sunWorldPos = new THREE.Vector3();
  if (sunEntry) {
    sunEntry.root.getWorldPosition(sunWorldPos);
    sunLight.position.copy(sunEntry.root.position);
    if (sunEntry.sunMat) sunEntry.sunMat.uniforms.uTime.value = elapsed;
    if (!orbitalPaused) sunEntry.mesh.rotation.y += delta * AXIAL_SPIN_SPEEDS.sun;
    if (sunEntry.corona) {
      const pulse = 1 + Math.sin(elapsed * 1.4) * 0.025;
      sunEntry.corona.scale.set(sunEntry.displayRadius * 4.4 * pulse, sunEntry.displayRadius * 4.4 * pulse, 1);
    }
  }

  for (const entry of bodyEntries) {
    if (entry.key === "sun") continue;

    if (!orbitalPaused) {
      const speedFactor = appViewMode === "planet" && focusedPlanetKey === entry.key ? 0.35 : 1.0;
      entry.orbitAngle += delta * entry.orbitSpeed * speedFactor;
    }

    if (entry.key === "moon" && earthEntry) {
      const a = appViewMode === "planet" && focusedPlanetKey === "earth" ? -0.18 : 0.25 + elapsed * VISUAL_ORBIT_SPEEDS.moon;
      entry.root.position.set(
        earthEntry.root.position.x + Math.cos(a) * entry.orbitRadius,
        earthEntry.root.position.y + Math.sin(a) * entry.orbitRadius * Math.sin(entry.inclination),
        earthEntry.root.position.z + Math.sin(a) * entry.orbitRadius
      );
      entry.mesh.rotation.y = -a + Math.PI * 0.3;
    } else {
      entry.root.position.set(
        Math.cos(entry.orbitAngle) * entry.orbitRadius,
        Math.sin(entry.orbitAngle) * entry.orbitRadius * Math.sin(entry.inclination),
        Math.sin(entry.orbitAngle) * entry.orbitRadius
      );
      // Every planet revolves continuously on its own axis
      if (!orbitalPaused) {
        const spin = AXIAL_SPIN_SPEEDS[entry.key] ?? 0.25;
        entry.mesh.rotation.y += delta * spin;
      }
      if (entry.clouds && !orbitalPaused) {
        entry.clouds.rotation.y += delta * (AXIAL_SPIN_SPEEDS.earth + 0.08);
      }
    }

    if (entry.earthMat) {
      entry.earthMat.uniforms.uSunWorldPos.value.copy(sunWorldPos);
      entry.earthMat.uniforms.uUseHeroLight.value =
        appViewMode === "planet" && focusedPlanetKey === "earth" ? 1.0 : 0.0;
    }
    if (entry.cloudMat) {
      entry.cloudMat.uniforms.uSunWorldPos.value.copy(sunWorldPos);
      entry.cloudMat.uniforms.uUseHeroLight.value =
        appViewMode === "planet" && focusedPlanetKey === "earth" ? 1.0 : 0.0;
    }
    if (entry.ringMat) {
      const pWorld = new THREE.Vector3();
      entry.root.getWorldPosition(pWorld);
      entry.ringMat.uniforms.uPlanetWorldPos.value.copy(pWorld);
      entry.ringMat.uniforms.uSunWorldPos.value.copy(sunWorldPos);
    }

    if (entry.glint) {
      const pWorld = new THREE.Vector3();
      entry.root.getWorldPosition(pWorld);
      const dist = camera.position.distanceTo(pWorld);
      const glintFade = THREE.MathUtils.clamp((dist / Math.max(0.1, entry.displayRadius) - 18) / 36, 0, 0.9);
      (entry.glint.material as THREE.SpriteMaterial).opacity = glintFade;
      const worldSize = Math.max(entry.displayRadius * 2.2, dist * 0.015);
      entry.glint.scale.set(worldSize, worldSize, 1);
    }
  }
}

function getGalaxyOverviewAnchors(): LabelAnchor[] {
  return [
    { key: "core", text: "SGR A*", worldPos: new THREE.Vector3(0, 8, 0), style: "core", interactive: true },
    {
      key: "sol-spur",
      text: "SOL / ORION SPUR",
      subtext: "(26,740 LY)",
      worldPos: solarGalacticPos.clone(),
      style: "sol-beacon",
      interactive: true
    }
  ];
}

function updateSceneLabels(): void {
  if (!sceneLabels) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const anchors: LabelAnchor[] = [];

  if (appViewMode === "galaxy") {
    anchors.push(...getGalaxyOverviewAnchors());
  }

  sceneLabels.update(anchors, camera, selectedBodyKey, null, 0, w, h);
}

function updateHUDReadouts(fpsText?: string): void {
  const sectorText = document.querySelector("#hud-sector");
  const scaleText = document.querySelector("#hud-scale");
  const perfText = document.querySelector("#hud-perf");
  const perfSep = document.querySelector("#hud-perf-sep") as HTMLElement | null;

  const btnSol = document.querySelector("#btn-view-sol");
  const btnGalaxy = document.querySelector("#btn-view-galaxy");
  const btnSgrA = document.querySelector("#btn-view-sgra");

  btnSol?.classList.toggle("active", appViewMode === "sol" || appViewMode === "planet");
  btnGalaxy?.classList.toggle("active", appViewMode === "galaxy");
  btnSgrA?.classList.toggle("active", appViewMode === "sgrA");

  if (sectorText) {
    sectorText.textContent =
      appViewMode === "galaxy" ? "GALAXY VIEW" : appViewMode === "sgrA" ? "SAGITTARIUS A*" : "SOL SYSTEM";
  }

  if (scaleText) {
    if (appViewMode === "galaxy") {
      scaleText.textContent = "SCALE: GALACTIC DISC (100K LY)";
    } else if (appViewMode === "planet" && focusedPlanetKey === "earth") {
      scaleText.textContent = "SCALE: EARTH-MOON SYSTEM | 1.00 AU";
    } else if (appViewMode === "planet" && focusedPlanetKey) {
      scaleText.textContent = CELESTIAL_DATABASE[focusedPlanetKey]?.scalePill ?? "SCALE: SOLAR SYSTEM (AU)";
    } else if (appViewMode === "sgrA") {
      scaleText.textContent = "SCALE: GALACTIC CORE | 0.00 KPC (SGR A*)";
    } else if (
      selectedBodyKey.startsWith("belt-") ||
      selectedBodyKey.startsWith("comet-") ||
      selectedBodyKey === "pluto"
    ) {
      scaleText.textContent = CELESTIAL_DATABASE[selectedBodyKey]?.scalePill ?? "SCALE: SOLAR SYSTEM (AU)";
    } else {
      scaleText.textContent = "SCALE: SOLAR SYSTEM (AU) | 26,740 LY TO SGR A*";
    }
  }

  const showPerf = appViewMode === "sol" && selectedBodyKey !== "sun";
  if (perfText) {
    if (fpsText) perfText.textContent = fpsText;
    (perfText as HTMLElement).style.display = showPerf ? "inline" : "none";
  }
  if (perfSep) {
    perfSep.style.display = showPerf ? "inline" : "none";
  }

  // Hide left inspector on full Milky Way overview (exact Reference View 2!)
  if (targetInspector) {
    targetInspector.setVisible(appViewMode !== "galaxy");
  }
}

function selectBody(key: string): void {
  selectedBodyKey = key;
  if (targetInspector) {
    targetInspector.setTarget(key);
  }
  if (previewRenderer) {
    previewRenderer.setTarget(key);
  }

  if (key === "sgrA") {
    triggerViewTransition("sgrA");
    return;
  }

  // Comets & asteroid belts only open/update the left Inspector panel (no forced camera jump)
  if (key.startsWith("comet-") || key.startsWith("belt-")) {
    updateHUDReadouts();
    return;
  }

  // If user is currently in planet close-up and clicks another planet, glide to that planet!
  if (appViewMode === "planet" && key !== "sun") {
    focusPlanetCloseUp(key);
    return;
  }

  // Otherwise stay in full Solar System overview with the chosen body displayed in Inspector
  if (appViewMode !== "sol") {
    triggerViewTransition("sol", key);
  } else {
    updateHUDReadouts();
  }
}

function focusPlanetCloseUp(key: string): void {
  if (key === "sun") {
    triggerViewTransition("sol", "sun");
    return;
  }
  if (key === "sgrA") {
    triggerViewTransition("sgrA");
    return;
  }
  if (key.startsWith("belt-")) {
    // Stay in Sol overview when clicking belt portrait so user sees the entire belt clearly
    triggerViewTransition("sol", key);
    return;
  }
  if (key.startsWith("comet-") && cometsSystem && scaleController) {
    const cPos = new THREE.Vector3();
    if (cometsSystem.getCometPosition(key, cPos)) {
      selectedBodyKey = key;
      if (targetInspector) targetInspector.setTarget(key);
      if (previewRenderer) previewRenderer.setTarget(key);
      scaleController.flyTo(
        key,
        {
          name: CELESTIAL_DATABASE[key]?.title ?? "Comet",
          cameraPosition: cPos.clone().add(new THREE.Vector3(10, 6, 16)),
          targetPosition: cPos.clone(),
          description: "Comet close-up view"
        },
        1.5
      );
      updateHUDReadouts();
    }
    return;
  }

  const entry = getBodyEntry(key);
  if (!entry || !scaleController) return;

  selectedBodyKey = key;
  focusedPlanetKey = key;
  appViewMode = "planet";

  if (targetInspector) targetInspector.setTarget(key);
  if (previewRenderer) previewRenderer.setTarget(key);

  const wp = new THREE.Vector3();
  entry.root.getWorldPosition(wp);
  const sunEntry = getBodyEntry("sun");
  const sunWorld = new THREE.Vector3();
  if (sunEntry) sunEntry.root.getWorldPosition(sunWorld);
  else sunWorld.copy(solarSystemGroup.position);

  // Place camera just OUTSIDE the planet's orbit looking BACK INWARD across the sunlit Solar System
  // so the Sun and surrounding planets appear naturally in the background!
  const outward = wp.clone().sub(sunWorld);
  if (outward.lengthSq() < 0.001) outward.set(0, 0, 1);
  outward.y = 0;
  outward.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const tangent = new THREE.Vector3().crossVectors(up, outward).normalize();

  const camDist = key === "saturn" ? entry.displayRadius * 5.2
    : key === "earth" ? entry.displayRadius * 3.4
    : key === "jupiter" ? entry.displayRadius * 4.4
    : entry.displayRadius * 4.0;

  const camOffset = outward.clone().multiplyScalar(camDist * 0.88)
    .addScaledVector(tangent, camDist * 0.42)
    .addScaledVector(up, camDist * 0.24);
  const camPos = wp.clone().add(camOffset);

  // Shift target left in screen space so the hero planet stays clear of the left Inspector card
  const viewDir = wp.clone().sub(camPos).normalize();
  const screenRight = new THREE.Vector3().crossVectors(viewDir, up).normalize();
  const targetPos = wp.clone().addScaledVector(screenRight, -entry.displayRadius * (key === "earth" ? 0.32 : 0.42));

  if (key === "earth") {
    const moon = getBodyEntry("moon");
    if (moon) {
      moon.root.position.copy(entry.root.position)
        .addScaledVector(screenRight, moon.orbitRadius * 0.92)
        .addScaledVector(up, 0.2);
    }
  }

  scaleController.flyTo(
    `planet-${key}`,
    {
      name: `${entry.metadata.name} Close-Up`,
      cameraPosition: camPos,
      targetPosition: targetPos,
      description: `${entry.metadata.name} close-up looking across the Solar System`
    },
    1.6
  );

  updateHUDReadouts();
}

function triggerViewTransition(targetKey: "sol" | "galaxy" | "sgrA", overrideSelectKey?: string): void {
  const presets = getGalacticViewPresets(GALAXY_SCALE);
  let preset;
  if (targetKey === "sol") preset = presets.solSystem;
  else if (targetKey === "galaxy") preset = presets.galaxyOverview;
  else preset = presets.sagittariusA;

  appViewMode = targetKey;
  focusedPlanetKey = null;

  if (overrideSelectKey) {
    selectedBodyKey = overrideSelectKey;
  } else if (targetKey === "sgrA") {
    selectedBodyKey = "sgrA";
  } else if (targetKey === "sol" && selectedBodyKey === "sgrA") {
    selectedBodyKey = "saturn";
  }

  if (targetInspector) {
    targetInspector.setTarget(selectedBodyKey);
  }
  if (previewRenderer) {
    previewRenderer.setTarget(selectedBodyKey);
  }

  if (scaleController) {
    scaleController.flyTo(targetKey, preset, 1.85);
  }

  updateHUDReadouts();
}

function setSpectralMode(mode: 0 | 1 | 2): void {
  currentSpectralMode = mode;
  if (milkyWay) milkyWay.setSpectralMode(mode);
  if (sagittariusA) sagittariusA.setSpectralMode(mode);
  if (dustLanes) dustLanes.setSpectralMode(mode);
  if (fermiBubbles) fermiBubbles.setSpectralMode(mode);

  if (galaxyBackdropGroup && galaxyTextures) {
    const map = mode === 1 ? galaxyTextures.infrared : mode === 2 ? galaxyTextures.radio : galaxyTextures.visible;
    const band = galaxyBackdropGroup.getObjectByName("bandMesh") as THREE.Mesh | undefined;
    if (band) (band.material as THREE.MeshBasicMaterial).map = map;
  }

  ["#btn-spec-vis", "#btn-spec-ir", "#btn-spec-radio"].forEach((sel, idx) => {
    document.querySelector(sel)?.classList.toggle("active", idx === mode);
  });
}

function wireRaycasting(): void {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;

  canvasEl.addEventListener("pointerdown", (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });

  canvasEl.addEventListener("pointerup", (e) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
    if (appViewMode === "galaxy") return;

    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    // Priority 1: Planets, Sun & Pluto (including Pluto's enlarged invisible hit sphere)
    const planetTargets: THREE.Object3D[] = [];
    for (const b of bodyEntries) {
      planetTargets.push(b.mesh);
      if (b.key === "pluto") {
        b.root.children.forEach((ch) => {
          if (ch.userData.bodyKey === "pluto" && ch instanceof THREE.Mesh) {
            planetTargets.push(ch);
          }
        });
      }
    }
    const planetHits = raycaster.intersectObjects(planetTargets, false);
    if (planetHits.length > 0) {
      const key = planetHits[0].object.userData.bodyKey as string | undefined;
      if (key && key !== "moon") {
        if (selectedBodyKey === key && appViewMode === "sol") {
          focusPlanetCloseUp(key);
        } else {
          selectBody(key);
        }
      }
      return;
    }

    // Priority 2: Moving Comets (larger transparent hit spheres for effortless clicking)
    if (cometsSystem) {
      const cometHits = raycaster.intersectObjects(cometsSystem.hitTargets, false);
      if (cometHits.length > 0) {
        const key = cometHits[0].object.userData.bodyKey as string | undefined;
        if (key) {
          selectBody(key);
          return;
        }
      }
    }

    // Priority 3: Inner Asteroid Belt & Outer Kuiper Belt rings
    const beltTargets: THREE.Object3D[] = [];
    if (asteroidBelt) beltTargets.push(asteroidBelt.hitTarget);
    if (kuiperBelt) beltTargets.push(kuiperBelt.hitTarget);
    if (beltTargets.length > 0) {
      const beltHits = raycaster.intersectObjects(beltTargets, false);
      if (beltHits.length > 0) {
        const key = beltHits[0].object.userData.bodyKey as string | undefined;
        if (key) {
          selectBody(key);
        }
      }
    }
  });
}

function wireEvents(): void {
  window.addEventListener("resize", () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, perfManager.getConfig().maxPixelRatio);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  });

  window.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "1") triggerViewTransition("sol");
    if (e.key === "2") triggerViewTransition("galaxy");
    if (e.key === "3") triggerViewTransition("sgrA");
    if (e.key === "e" || e.key === "E") focusPlanetCloseUp("earth");
    if (e.key === "s" || e.key === "S") selectBody("saturn");
    if (e.key === "0") selectBody("sun");
    if (e.key === "v" || e.key === "V") setSpectralMode(0);
    if (e.key === "i" || e.key === "I") setSpectralMode(1);
    if (e.key === "r" || e.key === "R") setSpectralMode(2);
    if (e.key === " ") {
      e.preventDefault();
      orbitalPaused = !orbitalPaused;
    }
    if (e.key === "p" || e.key === "P") {
      const cur = perfManager.getTier();
      perfManager.setTier(cur === "HIGH" ? "MEDIUM" : cur === "MEDIUM" ? "LOW" : "HIGH");
    }
  });

  document.querySelector("#btn-view-sol")?.addEventListener("click", () => triggerViewTransition("sol"));
  document.querySelector("#btn-view-galaxy")?.addEventListener("click", () => triggerViewTransition("galaxy"));
  document.querySelector("#btn-view-sgra")?.addEventListener("click", () => triggerViewTransition("sgrA"));
  document.querySelector("#btn-spec-vis")?.addEventListener("click", () => setSpectralMode(0));
  document.querySelector("#btn-spec-ir")?.addEventListener("click", () => setSpectralMode(1));
  document.querySelector("#btn-spec-radio")?.addEventListener("click", () => setSpectralMode(2));
}

async function start(): Promise<void> {
  await init();
  simulation = new GravitySimulation();
  const metadata = simulation.get_body_metadata() as BodyMetadata[];

  // Generate photorealistic procedural WebGL textures (100% offline, zero CORS issues)
  galaxyTextures = generateGalaxyTextureSet();
  const planetTextures = generateAllPlanetTextures();

  // Macroscopic Milky Way 3D galaxy + dust + Sgr A* + Fermi bubbles
  const perfConfig = perfManager.getConfig();
  milkyWay = createMilkyWayStars({
    starCount: perfConfig.starCount,
    scaleFactor: GALAXY_SCALE,
    textures: galaxyTextures
  });
  scene.add(milkyWay.group);

  perfManager.onTierChange = (_tier, config) => {
    const dpr = Math.min(window.devicePixelRatio || 1, config.maxPixelRatio);
    if (milkyWay) milkyWay.setDrawCount(config.starCount);
    bloomPass.enabled = config.bloomQuality > 0;
    renderer.setPixelRatio(dpr);
    composer.setPixelRatio(dpr);
  };

  solarAnchor = createSolarAnchor(GALAXY_SCALE);
  scene.add(solarAnchor.group);

  sagittariusA = createSagittariusACore({ radius: 13.5, diskInnerRadius: 31.5, diskOuterRadius: 118.0 });
  scene.add(sagittariusA.group);

  dustLanes = createInterstellarDustLanes({ scaleFactor: GALAXY_SCALE, textures: galaxyTextures });
  scene.add(dustLanes.group);

  fermiBubbles = createFermiBubbles({ scaleFactor: GALAXY_SCALE });
  scene.add(fermiBubbles.group);

  // Local Solar System sky & detail elements
  localStarfield = createLocalStarfield(galaxyTextures.starSprite);
  solarSystemGroup.add(localStarfield);

  galaxyBackdropGroup = createGalacticBandBackdrop(galaxyTextures);
  solarSystemGroup.add(galaxyBackdropGroup);

  gravityFieldGroup = createRefinedGravityGrid(405);
  solarSystemGroup.add(gravityFieldGroup);

  asteroidBelt = createAsteroidBelt(galaxyTextures.starSprite);
  solarSystemGroup.add(asteroidBelt.group);

  kuiperBelt = createKuiperBelt(galaxyTextures.starSprite);
  solarSystemGroup.add(kuiperBelt.group);

  cometsSystem = createCometsSystem(galaxyTextures.starSprite);
  cometsSystem.update(0.001, new THREE.Vector3(), 0);
  solarSystemGroup.add(cometsSystem.group);

  buildSolarBodies(metadata, planetTextures, galaxyTextures.coronaSprite, galaxyTextures.starSprite);
  updateSolarPositions(0, 0);

  // Dual-scale smooth camera flight controller
  scaleController = new ScaleController(camera, controls, solarSystemGroup, solarAnchor, undefined, GALAXY_SCALE);

  // UI overlays
  const radarCanvas = document.querySelector("#galactic-radar-canvas") as HTMLCanvasElement | null;
  if (radarCanvas) {
    galacticRadar = new GalacticRadar({
      canvas: radarCanvas,
      scaleFactor: GALAXY_SCALE,
      backgroundImage: galaxyTextures.radarCanvas,
      onRadarClick: () => {
        triggerViewTransition("galaxy");
      }
    });
  }

  const inspectorCard = document.querySelector("#target-inspector") as HTMLElement | null;
  if (inspectorCard) {
    targetInspector = new TargetInspector({
      cardElement: inspectorCard,
      onSelectBody: (key) => selectBody(key),
      onFocusBody: (key) => focusPlanetCloseUp(key)
    });
    targetInspector.setTarget(selectedBodyKey);
  }

  const previewCanvas = document.querySelector("#inspector-preview-canvas") as HTMLCanvasElement | null;
  if (previewCanvas) {
    previewRenderer = new PlanetPreviewRenderer(previewCanvas, {
      ...planetTextures,
      coronaSprite: galaxyTextures.coronaSprite
    });
    previewRenderer.setTarget(selectedBodyKey);
  }

  const labelsLayer = document.querySelector("#scene-labels-layer") as HTMLElement | null;
  if (labelsLayer) {
    sceneLabels = new SceneLabels({
      container: labelsLayer,
      onLabelClick: (key) => {
        if (key === "core") triggerViewTransition("sgrA");
        else if (key === "sol-spur") triggerViewTransition("sol");
        else if (key === "moon") focusPlanetCloseUp("earth");
        else if (selectedBodyKey === key && appViewMode === "sol") focusPlanetCloseUp(key);
        else selectBody(key);
      }
    });
  }

  wireEvents();
  wireRaycasting();
  updateHUDReadouts("60 FPS • HIGH");

  const clock = new THREE.Clock();
  let perfFrame = 0;

  function frame(now: number): void {
    const delta = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;
    const frameIndex = perfFrame;
    perfFrame += 1;

    let transitionProgress = 0;
    if (scaleController) {
      const state = scaleController.update(now);
      transitionProgress = state.transitionProgress;
    }

    // Smooth non-overlapping handoff far past Neptune & Outer Kuiper Belt (1150 -> 2400)
    const isGalaxyMacro = appViewMode === "galaxy" || transitionProgress > 0.90;
    const showMacroLayers = isGalaxyMacro || appViewMode === "sgrA" || transitionProgress >= 0.48;
    solarSystemGroup.visible = !isGalaxyMacro && appViewMode !== "sgrA" && transitionProgress < 0.46;

    const macroFadeIn = isGalaxyMacro || appViewMode === "sgrA"
      ? 1.0
      : THREE.MathUtils.clamp((transitionProgress - 0.48) / 0.36, 0, 1);

    if (milkyWay) {
      milkyWay.group.visible = showMacroLayers;
      if (showMacroLayers) {
        milkyWay.setDiscIntensity((appViewMode === "galaxy" ? 0.96 : 0.72) * macroFadeIn);
        milkyWay.setOpacity(0.92 * macroFadeIn);
        milkyWay.update(elapsed);
      }
    }
    if (dustLanes) {
      dustLanes.group.visible = showMacroLayers;
      if (showMacroLayers) dustLanes.update(elapsed);
    }
    if (fermiBubbles) {
      fermiBubbles.group.visible = showMacroLayers && (currentSpectralMode === 2 || appViewMode === "galaxy");
      if (fermiBubbles.group.visible) fermiBubbles.update(elapsed, camera.position);
    }
    if (sagittariusA) {
      sagittariusA.group.visible = showMacroLayers;
      if (showMacroLayers) sagittariusA.update(elapsed, camera.position);
    }

    if (galaxyBackdropGroup) {
      const backdropFade = THREE.MathUtils.clamp(1.0 - transitionProgress / 0.45, 0, 1);
      galaxyBackdropGroup.visible = solarSystemGroup.visible && !showMacroLayers && backdropFade > 0.01;
      const horizonSgrA = galaxyBackdropGroup.getObjectByName("horizonSgrA");
      if (horizonSgrA) {
        horizonSgrA.visible = appViewMode === "sol" && backdropFade > 0.25;
      }
      const bandMesh = galaxyBackdropGroup.getObjectByName("bandMesh") as THREE.Mesh | undefined;
      if (bandMesh) {
        (bandMesh.material as THREE.MeshBasicMaterial).opacity =
          (appViewMode === "planet" ? 0.52 : 0.78) * backdropFade;
      }
    }

    if (gravityFieldGroup) {
      gravityFieldGroup.visible = appViewMode === "sol" || appViewMode === "planet";
      if (gravityGridMat && gravityFieldGroup.visible) {
        gravityGridMat.uniforms.uOpacity.value = appViewMode === "planet" ? 0.30 : 0.42;
        gravityGridMat.uniforms.uLinearTarget.value = bloomPass.enabled ? 1.0 : 0.0;
        const sunE = getBodyEntry("sun");
        if (sunE) gravityGridMat.uniforms.uSunPos.value.set(sunE.root.position.x, sunE.root.position.z);
        const jup = getBodyEntry("jupiter");
        const sat = getBodyEntry("saturn");
        const ear = getBodyEntry("earth");
        const mar = getBodyEntry("mars");
        if (jup) gravityGridMat.uniforms.uJupiterPos.value.set(jup.root.position.x, jup.root.position.z);
        if (sat) gravityGridMat.uniforms.uSaturnPos.value.set(sat.root.position.x, sat.root.position.z);
        if (ear) gravityGridMat.uniforms.uEarthPos.value.set(ear.root.position.x, ear.root.position.z);
        if (mar) gravityGridMat.uniforms.uMarsPos.value.set(mar.root.position.x, mar.root.position.z);
      }
    }
    if (orbitGuidesGroup) {
      orbitGuidesGroup.visible = appViewMode === "sol" || appViewMode === "planet";
    }
    if (asteroidBelt) {
      asteroidBelt.group.visible = appViewMode === "sol" || appViewMode === "planet";
      if (!orbitalPaused && asteroidBelt.group.visible) asteroidBelt.update(delta);
    }
    if (kuiperBelt) {
      kuiperBelt.group.visible = appViewMode === "sol" || appViewMode === "planet";
      if (!orbitalPaused && kuiperBelt.group.visible) kuiperBelt.update(delta);
    }
    if (!orbitalPaused && solarSystemGroup.visible) {
      for (const sys of planetMoonSystems) {
        sys.update(delta);
      }
      if (cometsSystem) {
        const sunE = getBodyEntry("sun");
        cometsSystem.update(delta, sunE ? sunE.root.position : new THREE.Vector3(), elapsed);
      }
    }
    if (cometsSystem) {
      cometsSystem.group.visible = appViewMode === "sol" || appViewMode === "planet";
    }

    // Keep Rust/WASM simulation stepping faithfully
    if (!orbitalPaused) {
      simulation.update(delta, 0.2);
    }

    if (solarSystemGroup.visible) {
      updateSolarPositions(delta, elapsed);
      // Keep camera smoothly locked onto focused planet while orbiting
      if (appViewMode === "planet" && focusedPlanetKey && scaleController && !scaleController.isTransitioning) {
        const entry = getBodyEntry(focusedPlanetKey);
        if (entry) {
          const wp = new THREE.Vector3();
          entry.root.getWorldPosition(wp);
          const viewDir = wp.clone().sub(camera.position).normalize();
          const screenRight = new THREE.Vector3().crossVectors(viewDir, new THREE.Vector3(0, 1, 0)).normalize();
          const targetOffset = screenRight.multiplyScalar(-entry.displayRadius * (focusedPlanetKey === "earth" ? 0.32 : 0.42));
          controls.target.lerp(wp.add(targetOffset), 0.08);
        }
      }
    }

    if (solarAnchor && showMacroLayers) solarAnchor.update(elapsed);
    // Throttle secondary 2D canvas & mini-preview context updates for silky 60 FPS
    if (galacticRadar && (frameIndex % 4 === 0)) {
      galacticRadar.render(camera, controls.target, elapsed);
    }
    if (previewRenderer && appViewMode !== "galaxy" && (frameIndex % 3 === 0)) {
      previewRenderer.render(elapsed, delta * 3);
    }

    controls.update();
    updateSceneLabels();
    if (bloomPass.enabled) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }

    const metrics = perfManager.recordFrame(renderer.info);
    if (frameIndex % 20 === 0) {
      const clampedFps = Math.max(1, Math.min(240, metrics.fps));
      updateHUDReadouts(`${clampedFps} FPS • ${metrics.tier}`);
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

start().catch((error) => {
  console.error("Milky Way Simulator failed to start:", error);
});
