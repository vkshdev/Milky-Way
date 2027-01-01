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
  createDeepSkyBackdrop,
  createAndromedaGalaxy,
  createGalacticHaloExtras,
  createGalacticCoreNebula,
  generateGalaxyTextureSet,
  getGalacticViewPresets,
  GALACTIC_CONSTANTS,
  type GalaxyTextureSet,
  type DeepSkyInstance,
  type AndromedaInstance,
  type GalacticHaloExtrasInstance,
  type GalacticCoreNebulaInstance
} from "./galaxy/index.ts";
import { createCameraGlarePass, createSagittariusACore } from "./shaders/index.ts";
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
  createDeepSpaceObjects,
  createProximaCentauriSystem,
  createBarnardStarSystem,
  createEpsilonEridaniSystem,
  createTauCetiSystem,
  createTrappistSystem,
  createKepler90System,
  createAlphaCentauriSystem,
  createTeegardenSystem,
  createRoss128System,
  createL9859System,
  createGJ667CSystem,
  createLHS1140System,
  createK218System,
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
  type DeepSpaceObjectsInstance,
  type ProximaSystemInstance,
  type BarnardSystemInstance,
  type EpsilonEridaniSystemInstance,
  type TauCetiSystemInstance,
  type TrappistSystemInstance,
  type Kepler90SystemInstance,
  type AlphaCentauriSystemInstance,
  type TeegardenSystemInstance,
  type SimpleExoplanetSystemInstance,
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
  moonSystem?: AttachedMoonSystem;
}

type AppViewMode = "sol" | "galaxy" | "sgrA" | "planet" | "andromeda" | "m31Core" | "proxima" | "barnard" | "epsilon" | "tauCeti" | "trappist" | "kepler90" | "alphaCen" | "teegarden" | "ross128" | "l9859" | "gj667c" | "lhs1140" | "k218";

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

const glareController = createCameraGlarePass();
composer.addPass(glareController.pass);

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

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.15, 78000);
renderPass.camera = camera;

const initialSolPreset = getGalacticViewPresets(GALAXY_SCALE).solSystem;
camera.position.copy(initialSolPreset.cameraPosition);

const controls = new OrbitControls(camera, canvasEl);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.enablePan = true;
controls.minDistance = 2.0;
controls.maxDistance = 42000;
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
let coreNebula: GalacticCoreNebulaInstance | null = null;
let dustLanes: ReturnType<typeof createInterstellarDustLanes> | null = null;
let fermiBubbles: ReturnType<typeof createFermiBubbles> | null = null;
let galacticRadar: GalacticRadar | null = null;
let targetInspector: TargetInspector | null = null;
let sceneLabels: SceneLabels | null = null;
let previewRenderer: PlanetPreviewRenderer | null = null;
let asteroidBelt: AsteroidBeltInstance | null = null;
let kuiperBelt: AsteroidBeltInstance | null = null;
let cometsSystem: CometsSystemInstance | null = null;
let deepSky: DeepSkyInstance | null = null;
let andromedaGalaxy: AndromedaInstance | null = null;
let haloExtras: GalacticHaloExtrasInstance | null = null;
let deepSpaceObjects: DeepSpaceObjectsInstance | null = null;
let proximaSystem: ProximaSystemInstance | null = null;
let barnardSystem: BarnardSystemInstance | null = null;
let epsilonSystem: EpsilonEridaniSystemInstance | null = null;
let tauCetiSystem: TauCetiSystemInstance | null = null;
let trappistSystem: TrappistSystemInstance | null = null;
let kepler90System: Kepler90SystemInstance | null = null;
let alphaCenSystem: AlphaCentauriSystemInstance | null = null;
let teegardenSystem: TeegardenSystemInstance | null = null;
let ross128System: SimpleExoplanetSystemInstance | null = null;
let l9859System: SimpleExoplanetSystemInstance | null = null;
let gj667cSystem: SimpleExoplanetSystemInstance | null = null;
let lhs1140System: SimpleExoplanetSystemInstance | null = null;
let k218System: SimpleExoplanetSystemInstance | null = null;
const planetMoonSystems: AttachedMoonSystem[] = [];
let galaxyBackdropGroup: THREE.Group | null = null;
let horizonSgrAMat: THREE.ShaderMaterial | null = null;
let localStarfield: THREE.Points | null = null;
let gravityFieldGroup: THREE.Group | null = null;
let gravityGridMat: THREE.ShaderMaterial | null = null;
let moonOrbitGuide: THREE.LineLoop | null = null;
let orbitGuidesGroup: THREE.Group | null = null;
let galaxyTextures: GalaxyTextureSet | null = null;

let appViewMode: AppViewMode = "sol";
let selectedBodyKey = "earth"; // Default startup planet per user preference
let focusedPlanetKey: string | null = null;
let orbitalPaused = false;
let currentSpectralMode: 0 | 1 | 2 = 0;
let lastTransitionProgress = 0;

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

  horizonSgrAMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uOpacity: { value: 0.96 },
      uSpectralMode: { value: currentSpectralMode }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // Billboard around local center so the shadow remains circular while locked to bandMesh at (0,0,2)
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec4 worldCenter = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 worldPos = worldCenter.xyz + camRight * position.x + camUp * position.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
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
      uniform int uSpectralMode;
      varying vec2 vUv;

      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float safeAtan(vec2 v) {
        vec2 s = (dot(v, v) < 0.000001) ? vec2(0.001, 0.0) : v;
        return atan(s.y, s.x);
      }

      float diskFibers(float rad, float phi, float t) {
        float rSafe = max(rad, 0.06);
        float swirl = phi + log(rSafe) * 4.6 - t * 0.42 / pow(rSafe, 0.45);
        vec2 c = vec2(cos(swirl), sin(swirl));
        float n1 = vnoise(c * (2.6 + rSafe * 4.5) + vec2(rSafe * 6.0, 0.0));
        float n2 = vnoise(c * (5.2 + rSafe * 8.0) - vec2(0.0, rSafe * 5.0));
        float rings = smoothstep(-0.28, 0.80, sin(rSafe * 38.0 + n1 * 4.8 + t * 0.55));
        float rift = smoothstep(0.18, 0.78, n1 * 0.62 + n2 * 0.38);
        return clamp(rift * (0.42 + 0.78 * rings), 0.0, 1.4);
      }

      vec3 palette(float h, float shift) {
        float x = clamp(h, 0.0, 1.75);
        float s = clamp(shift, 0.42, 1.6);
        if (uSpectralMode == 1) {
          vec3 c0 = vec3(0.16, 0.018, 0.008);
          vec3 c1 = vec3(0.78, 0.20, 0.028);
          vec3 c2 = vec3(1.0, 0.56, 0.14);
          vec3 c3 = vec3(1.0, 0.88, 0.62);
          vec3 c = mix(c0, c1, smoothstep(0.0, 0.36, x));
          c = mix(c, c2, smoothstep(0.28, 0.78, x));
          return mix(c, c3, smoothstep(0.75, 1.32, x * (0.86 + 0.16 * s)));
        } else if (uSpectralMode == 2) {
          vec3 c0 = vec3(0.06, 0.03, 0.25);
          vec3 c1 = vec3(0.58, 0.12, 0.80);
          vec3 c2 = vec3(0.14, 0.78, 1.0);
          vec3 c3 = vec3(0.88, 0.97, 1.0);
          vec3 c = mix(c0, c1, smoothstep(0.0, 0.38, x));
          c = mix(c, c2, smoothstep(0.30, 0.80, x));
          return mix(c, c3, smoothstep(0.76, 1.36, x * (0.85 + 0.18 * s)));
        }
        // VIS: Ref 1 palette — deep crimson -> burnt orange -> amber-gold -> blazing white-gold
        vec3 c0 = vec3(0.18, 0.022, 0.004);
        vec3 c1 = vec3(0.70, 0.18, 0.024);
        vec3 c2 = vec3(0.98, 0.54, 0.12);
        vec3 c3 = vec3(1.0, 0.82, 0.38);
        vec3 c4 = vec3(1.0, 0.96, 0.86);
        vec3 c = mix(c0, c1, smoothstep(0.0, 0.26, x));
        c = mix(c, c2, smoothstep(0.20, 0.56, x));
        c = mix(c, c3, smoothstep(0.48, 0.92, x));
        return mix(c, c4, smoothstep(0.84, 1.40, x * (0.84 + 0.18 * s)));
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float rOuter = length(p);

        // Ref 1 & 2 exact tilt: +0.42 rad (~24 deg) sweeping bottom-left -> top-right
        float tilt = 0.42;
        float ct = cos(tilt);
        float st = sin(tilt);
        vec2 q = mat2(ct, -st, st, ct) * p;

        float rS = 0.165;
        vec2 sq = vec2(q.x - 0.008 * rS, q.y);
        float rRaw = length(sq);
        float rSafe = max(rRaw, 0.0001);

        // Doppler-bright bottom-left approaching crescent (-q.x), burnt-orange/crimson top-right (+q.x)
        float dopX = clamp(-q.x / max(rRaw, rS * 0.6), -1.0, 1.0);
        float doppler = clamp(1.0 + dopX * 0.52, 0.42, 1.56);
        float beam = pow(max(doppler, 0.0001), 1.95);

        // Pure pitch-black event horizon shadow punching cleanly through the Milky Way nucleus
        float shadowEdge = smoothstep(rS * 0.95, rS * 1.02, rSafe);
        float shadowOcc = 1.0 - shadowEdge;

        // Tight blazing photon ring + soft inner veil
        float phi = safeAtan(q);
        float ringDist = (rSafe - rS * 1.035) / max(rS, 0.0001);
        float photonSharp = exp(-pow(max(abs(ringDist) / 0.062, 0.0001), 1.5));
        float photonGlow = exp(-pow(max(abs(ringDist) / 0.25, 0.0001), 1.2));
        float swirl = vnoise(vec2(cos(phi - uTime * 0.25), sin(phi - uTime * 0.25)) * 2.8 + vec2(rSafe * 6.0, 0.0));
        float photon = (photonSharp * 1.58 + photonGlow * 0.48) * (0.68 + 0.44 * beam * 0.65) * (0.82 + 0.34 * swirl);
        photon *= smoothstep(rS * 0.94, rS * 1.015, rSafe);

        // Broader textured upper & lower gravitationally-lensed arches
        float upMask = smoothstep(-0.04 * rS, 0.18 * rS, q.y);
        float rUp = length(vec2(q.x * 0.96, q.y * 1.08));
        float upRad = clamp((rUp - rS) / max(rS * 1.45, 0.0001), 0.0, 1.0);
        float upTex = diskFibers(0.18 + upRad * 0.72, safeAtan(vec2(q.x, max(q.y, 0.01))), uTime);
        float upArch = upMask * smoothstep(rS * 0.98, rS * 1.09, rUp) * (1.0 - smoothstep(rS * 1.5, rS * 2.45, rUp));
        upArch *= (0.34 + 0.85 * upTex) * (0.58 + 0.44 * beam * 0.7) * exp(-pow(max(upRad * 1.25, 0.0001), 1.35)) * 1.12 * shadowEdge;

        float loMask = 1.0 - smoothstep(-0.16 * rS, 0.02 * rS, q.y);
        float rLo = length(vec2(q.x * 0.98, q.y * 1.18));
        float loRad = clamp((rLo - rS) / max(rS * 0.90, 0.0001), 0.0, 1.0);
        float loTex = diskFibers(0.20 + loRad * 0.62, phi, uTime * 1.08);
        float loArch = loMask * smoothstep(rS * 0.99, rS * 1.08, rLo) * (1.0 - smoothstep(rS * 1.25, rS * 1.82, rLo));
        loArch *= (0.28 + 0.72 * loTex) * (0.52 + 0.36 * beam * 0.7) * exp(-pow(max(loRad * 1.45, 0.0001), 1.38)) * 0.76 * shadowEdge;

        // Tilted fibrous equatorial accretion crescent (front edge sweeps over lower shadow)
        vec2 dCoord = vec2(q.x, q.y * 4.25);
        float dRad = length(dCoord);
        float dPhi = safeAtan(dCoord);
        float dNorm = clamp((dRad - rS) / max(0.92 - rS, 0.0001), 0.0, 1.0);
        float dIn = smoothstep(rS * 0.94, rS * 1.16, dRad);
        float dOut = 1.0 - smoothstep(0.50, 0.92, dRad);
        float dStreak = diskFibers(0.12 + dNorm * 0.85, dPhi, uTime);
        float frontMask = 1.0 - smoothstep(-0.015 * rS, 0.02 * rS, q.y);
        float disk = dIn * dOut * (0.34 + 0.95 * dStreak) * pow(max(1.0 - dNorm, 0.0001), 1.2) * beam * mix(shadowEdge, 1.0, frontMask) * 1.02;

        // Subtle outer equatorial corona fading cleanly to transparent black border
        float outerGlow = exp(-pow(max(length(vec2(q.x * 0.80, q.y * 2.45)) / 0.44, 0.0001), 1.45)) * 0.24 * shadowEdge;

        float totalBack = photon + upArch + loArch + outerGlow;
        vec3 hdr = palette(totalBack * 0.80, doppler) * totalBack * shadowEdge;
        hdr += palette(1.42, doppler) * photonSharp * smoothstep(rS * 0.97, rS * 1.02, rSafe) * 0.40;

        float beltOcc = clamp(disk * 1.25, 0.0, 1.0);
        vec3 beltCol = palette(disk * 0.92, doppler) * disk;
        hdr = mix(hdr, hdr * 0.22 + beltCol, beltOcc);

        // Smooth edge feather guarantees zero rectangular border
        float edgeFade = 1.0 - smoothstep(0.76, 0.96, rOuter);
        hdr = clamp(hdr, vec3(0.0), vec3(4.5)) * edgeFade;

        float peak = max(hdr.r, max(hdr.g, hdr.b));
        float alpha = max(shadowOcc * edgeFade, clamp(smoothstep(0.004, 0.20, peak) * 0.96 * edgeFade, 0.0, 1.0)) * clamp(uOpacity, 0.0, 1.0);
        hdr = mix(hdr, vec3(0.0), shadowOcc * (1.0 - beltOcc));

        gl_FragColor = vec4(hdr, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending
  });

  const bhMesh = new THREE.Mesh(new THREE.PlaneGeometry(168, 168), horizonSgrAMat);
  bhMesh.name = "horizonSgrAMesh";
  bhMesh.renderOrder = 3;
  coreGroup.add(bhMesh);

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

    let moonSystem: AttachedMoonSystem | undefined;
    if (!isSun && !isMoon) {
      orbitGuidesGroup!.add(createOrbitGuide(orbitRadius, inclination, 0.24, 256));
      const moonSys = createPlanetMoons(key, starSprite);
      if (moonSys) {
        root.add(moonSys.group);
        planetMoonSystems.push(moonSys);
        moonSystem = moonSys;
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
      inclination,
      moonSystem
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

const _cullFrustum = new THREE.Frustum();
const _cullMatrix = new THREE.Matrix4();
const _cullSphere = new THREE.Sphere();
const _cullPos = new THREE.Vector3();

function updateViewFrustum(): void {
  camera.updateMatrixWorld();
  _cullMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _cullFrustum.setFromProjectionMatrix(_cullMatrix);
}

function isSphereInView(worldCenter: THREE.Vector3, radius: number): boolean {
  _cullSphere.set(worldCenter, radius);
  return _cullFrustum.intersectsSphere(_cullSphere);
}

const _glareSourceWorld = new THREE.Vector3();
const _glareProj = new THREE.Vector3();
const _glareCamFwd = new THREE.Vector3();
const _glareToSrc = new THREE.Vector3();
const _glarePlanetWorld = new THREE.Vector3();
const _glareUv = new THREE.Vector2(0.5, 0.5);
const _glareOcclVec = new THREE.Vector3();

function computeCameraGlareTarget(
  showMacroLayers: boolean,
  isAndromeda: boolean,
  isProxima: boolean,
  isBarnard: boolean,
  isEpsilon: boolean,
  isTauCeti: boolean,
  isTrappist: boolean,
  isKepler90: boolean,
  isAlphaCen: boolean,
  isTeegarden: boolean,
  isRoss128: boolean,
  isL9859: boolean,
  isGJ667C: boolean,
  isLHS1140: boolean,
  isK218: boolean
): { intensity: number; uv: THREE.Vector2; color: string; holeRadius: number } {
  camera.getWorldDirection(_glareCamFwd);
  let hasSource = false;
  let maxDist = 0;
  let color = "#ffefd2";
  let holeRadius = 0.0;
  let distFade = 1.0;

  if (isK218 && k218System) {
    k218System.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff8c4e";
  } else if (isGJ667C && gj667cSystem) {
    gj667cSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff8e52";
  } else if (isLHS1140 && lhs1140System) {
    lhs1140System.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff8c4e";
  } else if (isRoss128 && ross128System) {
    ross128System.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff9b5e";
  } else if (isL9859 && l9859System) {
    l9859System.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff8c4c";
  } else if (isTeegarden && teegardenSystem) {
    teegardenSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff8654";
    holeRadius = 0.0;
  } else if (isAlphaCen && alphaCenSystem) {
    alphaCenSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.78, 0.34, THREE.MathUtils.clamp((maxDist - 22) / 180, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ffe6ad";
    holeRadius = 0.0;
  } else if (isKepler90 && kepler90System) {
    kepler90System.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.78, 0.34, THREE.MathUtils.clamp((maxDist - 22) / 180, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#fff0c2";
    holeRadius = 0.0;
  } else if (isTrappist && trappistSystem) {
    trappistSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.72, 0.30, THREE.MathUtils.clamp((maxDist - 18) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ff7e52";
    holeRadius = 0.0;
  } else if (isTauCeti && tauCetiSystem) {
    tauCetiSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.76, 0.34, THREE.MathUtils.clamp((maxDist - 22) / 180, 0, 1));
    color = currentSpectralMode === 2 ? "#7cd8ff" : "#ffe6ad";
    holeRadius = 0.0;
  } else if (isEpsilon && epsilonSystem) {
    epsilonSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.76, 0.32, THREE.MathUtils.clamp((maxDist - 20) / 160, 0, 1));
    color = currentSpectralMode === 2 ? "#6ee2ff" : "#ffcb7c";
    holeRadius = 0.0;
  } else if (isBarnard && barnardSystem) {
    barnardSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.68, 0.30, THREE.MathUtils.clamp((maxDist - 16) / 130, 0, 1));
    color = currentSpectralMode === 2 ? "#6ee2ff" : "#ffaa68";
    holeRadius = 0.0;
  } else if (isProxima && proximaSystem) {
    proximaSystem.getStarWorldPosition(_glareSourceWorld);
    hasSource = true;
    maxDist = _glareSourceWorld.distanceTo(camera.position);
    distFade = THREE.MathUtils.lerp(0.76, 0.34, THREE.MathUtils.clamp((maxDist - 18) / 140, 0, 1));
    color = currentSpectralMode === 2 ? "#6ee2ff" : "#ff9b5e";
    holeRadius = 0.0;
  } else if (solarSystemGroup.visible) {
    const sunE = getBodyEntry("sun");
    if (sunE) {
      sunE.root.getWorldPosition(_glareSourceWorld);
      hasSource = true;
      maxDist = _glareSourceWorld.distanceTo(camera.position);
      distFade = THREE.MathUtils.lerp(0.84, 0.34, THREE.MathUtils.clamp((maxDist - 25) / 480, 0, 1));
      color = "#fff0d1";
      holeRadius = 0.0;
    }
  } else if (showMacroLayers && sagittariusA && sagittariusA.group.visible) {
    _glareSourceWorld.set(0, 0, 0);
    maxDist = camera.position.length();
    // Fade glare completely to 0 before galactic overview so Sgr A* never blows out like a Sun
    distFade = (1.0 - THREE.MathUtils.smoothstep(maxDist, 460, 1280)) * 0.52;
    if (distFade > 0.01) {
      hasSource = true;
      color = currentSpectralMode === 2 ? "#6ee2ff" : "#ffd28a";
      const approxShadowWorld = 34.0;
      const halfHWorld = Math.max(1.0, Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * maxDist);
      holeRadius = THREE.MathUtils.clamp(approxShadowWorld / (halfHWorld * 2.0), 0.015, 0.24);
    }
  } else if (isAndromeda && andromedaGalaxy) {
    _glareSourceWorld.copy(andromedaGalaxy.worldPosition);
    maxDist = camera.position.distanceTo(_glareSourceWorld);
    distFade = (1.0 - THREE.MathUtils.smoothstep(maxDist, 460, 1280)) * 0.52;
    if (distFade > 0.01) {
      hasSource = true;
      color = currentSpectralMode === 2 ? "#7cd8ff" : "#ffd28a";
      const approxShadowWorld = 34.0;
      const halfHWorld = Math.max(1.0, Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * maxDist);
      holeRadius = THREE.MathUtils.clamp(approxShadowWorld / (halfHWorld * 2.0), 0.015, 0.24);
    }
  }

  if (!hasSource) {
    return { intensity: 0, uv: _glareUv, color, holeRadius: 0 };
  }

  _glareToSrc.copy(_glareSourceWorld).sub(camera.position).normalize();
  const facing = _glareCamFwd.dot(_glareToSrc);
  const viewFade = THREE.MathUtils.smoothstep(facing, 0.58, 0.99);
  if (viewFade <= 0.005) {
    return { intensity: 0, uv: _glareUv, color, holeRadius: 0 };
  }

  // Smoothly dim star glare if a planet sits directly in front of the star along the camera ray
  let occlusion = 1.0;
  if (isK218 && k218System) {
    for (const body of k218System.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(Math.sqrt(perpSq) / body.radius, 0.65, 1.0));
      }
    }
  } else if (isGJ667C && gj667cSystem) {
    for (const body of gj667cSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(Math.sqrt(perpSq) / body.radius, 0.65, 1.0));
      }
    }
  } else if (isLHS1140 && lhs1140System) {
    for (const body of lhs1140System.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(Math.sqrt(perpSq) / body.radius, 0.65, 1.0));
      }
    }
  } else if (isRoss128 && ross128System) {
    for (const body of ross128System.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(Math.sqrt(perpSq) / body.radius, 0.65, 1.0));
        }
      }
    }
  } else if (isL9859 && l9859System) {
    for (const body of l9859System.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(Math.sqrt(perpSq) / body.radius, 0.65, 1.0));
        }
      }
    }
  } else if (isTeegarden && teegardenSystem) {
    for (const body of teegardenSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isAlphaCen && alphaCenSystem) {
    for (const body of alphaCenSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isKepler90 && kepler90System) {
    for (const body of kepler90System.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isTrappist && trappistSystem) {
    for (const body of trappistSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isTauCeti && tauCetiSystem) {
    for (const body of tauCetiSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isEpsilon && epsilonSystem) {
    for (const body of epsilonSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isBarnard && barnardSystem) {
    for (const body of barnardSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (isProxima && proximaSystem) {
    for (const body of proximaSystem.getOcclusionBodies()) {
      _glareOcclVec.copy(body.worldPos).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        if (perpSq < body.radius * body.radius) {
          const edge = Math.sqrt(perpSq) / body.radius;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  } else if (solarSystemGroup.visible) {
    for (const entry of bodyEntries) {
      if (entry.key === "sun" || entry.key === "moon") continue;
      entry.root.getWorldPosition(_glarePlanetWorld);
      _glareOcclVec.copy(_glarePlanetWorld).sub(camera.position);
      const proj = _glareOcclVec.dot(_glareToSrc);
      if (proj > 0 && proj < maxDist) {
        const perpSq = Math.max(0, _glareOcclVec.lengthSq() - proj * proj);
        const r = entry.displayRadius * 1.15;
        if (perpSq < r * r) {
          const edge = Math.sqrt(perpSq) / r;
          occlusion = Math.min(occlusion, THREE.MathUtils.smoothstep(edge, 0.65, 1.0));
        }
      }
    }
  }

  _glareProj.copy(_glareSourceWorld).project(camera);
  _glareUv.set(_glareProj.x * 0.5 + 0.5, _glareProj.y * 0.5 + 0.5);
  const edgeX = 1.0 - THREE.MathUtils.smoothstep(Math.abs(_glareProj.x), 0.85, 1.32);
  const edgeY = 1.0 - THREE.MathUtils.smoothstep(Math.abs(_glareProj.y), 0.85, 1.32);
  const intensity = distFade * viewFade * occlusion * edgeX * edgeY;

  return { intensity, uv: _glareUv, color, holeRadius };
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
      const isFocusedMoon = appViewMode === "planet" && focusedPlanetKey === "earth" && entry.key === "moon";
      const speedFactor = isFocusedMoon || (appViewMode === "planet" && focusedPlanetKey === entry.key) ? 0.35 : 1.0;
      entry.orbitAngle += delta * entry.orbitSpeed * speedFactor;
    }

    if (entry.key === "moon" && earthEntry) {
      const a = entry.orbitAngle;
      entry.root.position.set(
        earthEntry.root.position.x + Math.cos(a) * entry.orbitRadius,
        earthEntry.root.position.y + Math.sin(a) * entry.orbitRadius * Math.sin(entry.inclination),
        earthEntry.root.position.z + Math.sin(a) * entry.orbitRadius
      );
      // Tidally locked to Earth while riding with Earth around the Sun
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
  const anchors: LabelAnchor[] = [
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
  if (proximaSystem) {
    anchors.push({
      key: "proxima",
      text: "PROXIMA CENTAURI",
      subtext: "(4.24 LY)",
      worldPos: proximaSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -42,
      stemDy: -34,
      dotColor: "#ff7448",
      interactive: true
    });
  }
  if (barnardSystem) {
    anchors.push({
      key: "barnard",
      text: "BARNARD'S STAR",
      subtext: "(5.96 LY)",
      worldPos: barnardSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: 36,
      stemDy: -52,
      dotColor: "#ff9b52",
      interactive: true
    });
  }
  if (epsilonSystem) {
    anchors.push({
      key: "epsilon",
      text: "EPSILON ERIDANI",
      subtext: "(10.5 LY)",
      worldPos: epsilonSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -38,
      stemDy: 30,
      dotColor: "#ffc468",
      interactive: true
    });
  }
  if (tauCetiSystem) {
    anchors.push({
      key: "tauCeti",
      text: "TAU CETI",
      subtext: "(11.9 LY)",
      worldPos: tauCetiSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: 42,
      stemDy: 36,
      dotColor: "#ffe69c",
      interactive: true
    });
  }
  if (trappistSystem) {
    anchors.push({
      key: "trappist",
      text: "TRAPPIST-1",
      subtext: "(40.6 LY)",
      worldPos: trappistSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: 44,
      stemDy: -18,
      dotColor: "#ff4f38",
      interactive: true
    });
  }
  if (kepler90System) {
    anchors.push({
      key: "kepler90",
      text: "KEPLER-90",
      subtext: "(2,840 LY)",
      worldPos: kepler90System.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: 0,
      stemDy: -44,
      dotColor: "#fff2c2",
      interactive: true
    });
  }
  if (alphaCenSystem) {
    anchors.push({
      key: "alphaCen",
      text: "ALPHA CEN A/B",
      subtext: "(4.37 LY)",
      worldPos: alphaCenSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -46,
      stemDy: -68,
      dotColor: "#ffe09a",
      interactive: true
    });
  }
  if (teegardenSystem) {
    anchors.push({
      key: "teegarden",
      text: "TEEGARDEN'S STAR",
      subtext: "(12.5 LY)",
      worldPos: teegardenSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -48,
      stemDy: 4,
      dotColor: "#ff6b44",
      interactive: true
    });
  }
  if (ross128System) {
    anchors.push({
      key: "ross128",
      text: "ROSS 128",
      subtext: "(11.0 LY)",
      worldPos: ross128System.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -42,
      stemDy: -22,
      dotColor: "#ff925c",
      interactive: true
    });
  }
  if (l9859System) {
    anchors.push({
      key: "l9859",
      text: "L 98-59",
      subtext: "(34.6 LY)",
      worldPos: l9859System.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -44,
      stemDy: 24,
      dotColor: "#ff7a3e",
      interactive: true
    });
  }
  if (gj667cSystem) {
    anchors.push({
      key: "gj667c",
      text: "GJ 667 C",
      subtext: "(23.6 LY)",
      worldPos: gj667cSystem.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: 40,
      stemDy: -38,
      dotColor: "#ff7e42",
      interactive: true
    });
  }
  if (lhs1140System) {
    anchors.push({
      key: "lhs1140",
      text: "LHS 1140",
      subtext: "(48.9 LY)",
      worldPos: lhs1140System.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -48,
      stemDy: 42,
      dotColor: "#88c8ff",
      interactive: true
    });
  }
  if (k218System) {
    anchors.push({
      key: "k218",
      text: "K2-18",
      subtext: "(124 LY)",
      worldPos: k218System.beaconPosition.clone(),
      style: "system-beacon",
      stemDx: -44,
      stemDy: -52,
      dotColor: "#78d2dc",
      interactive: true
    });
  }
  return anchors;
}

function updateSceneLabels(transitionProgress = 0): void {
  if (!sceneLabels) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const anchors: LabelAnchor[] = [];

  // Show all star system beacons both in Galaxy View (key 2) AND whenever zoomed out into the Milky Way
  const showGalaxyLabels =
    appViewMode === "galaxy" ||
    ((appViewMode === "sol" || appViewMode === "planet") && transitionProgress >= 0.55);
  if (showGalaxyLabels) {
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

  const isM31Any = appViewMode === "andromeda" || appViewMode === "m31Core";
  const isProxima = appViewMode === "proxima";
  const isBarnard = appViewMode === "barnard";
  const isEpsilon = appViewMode === "epsilon";
  const isTauCeti = appViewMode === "tauCeti";
  const isTrappist = appViewMode === "trappist";
  const isKepler90 = appViewMode === "kepler90";
  const isAlphaCen = appViewMode === "alphaCen";
  const isTeegarden = appViewMode === "teegarden";
  const isRoss128 = appViewMode === "ross128";
  const isL9859 = appViewMode === "l9859";
  const isGJ667C = appViewMode === "gj667c";
  const isLHS1140 = appViewMode === "lhs1140";
  const isK218 = appViewMode === "k218";
  const isExoAny = isProxima || isBarnard || isEpsilon || isTauCeti || isTrappist || isKepler90 || isAlphaCen || isTeegarden || isRoss128 || isL9859 || isGJ667C || isLHS1140 || isK218;
  btnSol?.classList.toggle("active", appViewMode === "sol" || appViewMode === "planet");
  btnGalaxy?.classList.toggle("active", appViewMode === "galaxy" || isM31Any || isExoAny);
  btnSgrA?.classList.toggle("active", appViewMode === "sgrA");

  if (sectorText) {
    sectorText.textContent =
      isK218 ? "K2-18"
      : isGJ667C ? "GJ 667 C"
      : isLHS1140 ? "LHS 1140"
      : isRoss128 ? "ROSS 128"
      : isL9859 ? "L 98-59"
      : isTeegarden ? "TEEGARDEN'S STAR"
      : isAlphaCen ? "ALPHA CEN A/B"
      : isKepler90 ? "KEPLER-90"
      : isTrappist ? "TRAPPIST-1"
      : isTauCeti ? "TAU CETI"
      : isEpsilon ? "EPSILON ERIDANI"
      : isBarnard ? "BARNARD SYSTEM"
      : isProxima ? "PROXIMA SYSTEM"
      : appViewMode === "m31Core" ? "M31* CORE"
      : appViewMode === "andromeda" ? "ANDROMEDA (M31)"
      : appViewMode === "galaxy" ? "GALAXY VIEW"
      : appViewMode === "sgrA" ? "SAGITTARIUS A*"
      : "SOL SYSTEM";
  }

  if (scaleText) {
    if (isK218) {
      scaleText.textContent = "SCALE: K2-18 SYSTEM | 124 LY FROM EARTH";
    } else if (isGJ667C) {
      scaleText.textContent = "SCALE: GJ 667 SYSTEM | 23.6 LY FROM EARTH";
    } else if (isLHS1140) {
      scaleText.textContent = "SCALE: LHS 1140 SYSTEM | 48.9 LY FROM EARTH";
    } else if (isRoss128) {
      scaleText.textContent = "SCALE: ROSS 128 SYSTEM | 11.0 LY FROM EARTH";
    } else if (isL9859) {
      scaleText.textContent = "SCALE: L 98-59 SYSTEM | 34.6 LY FROM EARTH";
    } else if (isTeegarden) {
      scaleText.textContent = "SCALE: TEEGARDEN SYSTEM | 12.5 LY FROM EARTH";
    } else if (isAlphaCen) {
      scaleText.textContent = "SCALE: ALPHA CENTAURI A/B | 4.37 LY FROM EARTH";
    } else if (isKepler90) {
      scaleText.textContent = "SCALE: KEPLER-90 SYSTEM | 2,840 LY FROM EARTH";
    } else if (isTrappist) {
      scaleText.textContent = "SCALE: TRAPPIST-1 SYSTEM | 40.6 LY FROM EARTH";
    } else if (isTauCeti) {
      scaleText.textContent = "SCALE: TAU CETI SYSTEM | 11.9 LY FROM EARTH";
    } else if (isEpsilon) {
      scaleText.textContent = "SCALE: EPSILON ERIDANI | 10.5 LY FROM EARTH";
    } else if (isBarnard) {
      scaleText.textContent = "SCALE: BARNARD'S STAR | 5.96 LY FROM EARTH";
    } else if (isProxima) {
      scaleText.textContent = "SCALE: PROXIMA SYSTEM | 4.24 LY FROM EARTH";
    } else if (appViewMode === "m31Core") {
      scaleText.textContent = "SCALE: ANDROMEDA CORE | 2.54M LY FROM SOL";
    } else if (appViewMode === "andromeda") {
      scaleText.textContent = "SCALE: ANDROMEDA M31 (220K LY) | 2.54M LY FROM SOL";
    } else if (appViewMode === "galaxy") {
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

  // Hide left inspector on full galaxy overviews & exoplanet systems (no side-panel edits)
  if (targetInspector) {
    targetInspector.setVisible(appViewMode !== "galaxy" && !isM31Any && !isExoAny);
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
  const deepTarget = !entry ? deepSpaceObjects?.targets.get(key) : undefined;
  if ((!entry && !deepTarget) || !scaleController) return;

  selectedBodyKey = key;
  focusedPlanetKey = key;
  appViewMode = "planet";

  if (targetInspector) targetInspector.setTarget(key);
  if (previewRenderer) previewRenderer.setTarget(key);

  const wp = new THREE.Vector3();
  const focusRoot = entry ? entry.root : deepTarget!.root;
  const focusRadius = entry ? entry.displayRadius : deepTarget!.displayRadius;
  const focusName = entry ? entry.metadata.name : (CELESTIAL_DATABASE[key]?.title ?? key);
  focusRoot.getWorldPosition(wp);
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

  const camDist = key === "saturn" ? focusRadius * 5.2
    : key === "earth" ? focusRadius * 3.4
    : key === "jupiter" ? focusRadius * 4.4
    : key === "voyager1" ? focusRadius * 3.6
    : key === "jwst" ? focusRadius * 3.8
    : key === "haumea" ? focusRadius * 4.8
    : focusRadius * 4.0;

  const camOffset = outward.clone().multiplyScalar(camDist * (key === "voyager1" || key === "jwst" ? -0.62 : 0.88))
    .addScaledVector(tangent, camDist * (key === "voyager1" || key === "jwst" ? 0.72 : 0.42))
    .addScaledVector(up, camDist * (key === "voyager1" || key === "jwst" ? 0.30 : 0.24));
  const camPos = wp.clone().add(camOffset);

  // Shift target left in screen space so the hero planet stays clear of the left Inspector card
  const viewDir = wp.clone().sub(camPos).normalize();
  const screenRight = new THREE.Vector3().crossVectors(viewDir, up).normalize();
  const targetPos = wp.clone().addScaledVector(screenRight, -focusRadius * (key === "earth" ? 0.32 : 0.42));

  if (key === "earth" && entry) {
    const moon = getBodyEntry("moon");
    if (moon) {
      // Frame the Moon nicely beside Earth on arrival without freezing its orbit
      moon.orbitAngle = Math.atan2(screenRight.z, screenRight.x);
    }
  }

  scaleController.flyTo(
    `planet-${key}`,
    {
      name: `${focusName} Close-Up`,
      cameraPosition: camPos,
      targetPosition: targetPos,
      description: `${focusName} close-up view`
    },
    1.6
  );

  updateHUDReadouts();
}

function triggerAndromedaView(): void {
  if (!andromedaGalaxy || !scaleController) return;
  appViewMode = "andromeda";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(false);
  scaleController.flyTo(
    "andromeda",
    {
      name: "Andromeda Galaxy (M31)",
      cameraPosition: andromedaGalaxy.cameraPosition.clone(),
      targetPosition: andromedaGalaxy.targetPosition.clone(),
      description: "Full 3D barred spiral Andromeda Galaxy (M31) with M32, M110 & distant Milky Way."
    },
    2.1
  );
  updateHUDReadouts();
}

function triggerM31CoreView(): void {
  if (!andromedaGalaxy || !scaleController) return;
  appViewMode = "m31Core";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(false);
  scaleController.flyTo(
    "m31Core",
    {
      name: "M31* Double Nucleus Core",
      cameraPosition: andromedaGalaxy.coreCameraPosition.clone(),
      targetPosition: andromedaGalaxy.coreTargetPosition.clone(),
      description: "Raymarched M31* black hole flanked by its eccentric P1/P2 double nucleus."
    },
    1.9
  );
  updateHUDReadouts();
}

function triggerProximaView(): void {
  if (!proximaSystem || !scaleController) return;
  appViewMode = "proxima";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "proxima",
    {
      name: "Proxima Centauri System",
      cameraPosition: proximaSystem.cameraPosition.clone(),
      targetPosition: proximaSystem.targetPosition.clone(),
      description: "M5.5Ve red dwarf star with Proxima d, b (habitable zone), c, and Alpha Centauri A/B."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerBarnardView(): void {
  if (!barnardSystem || !scaleController) return;
  appViewMode = "barnard";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "barnard",
    {
      name: "Barnard's Star System",
      cameraPosition: barnardSystem.cameraPosition.clone(),
      targetPosition: barnardSystem.targetPosition.clone(),
      description: "Ancient M4V red dwarf hosting 4 confirmed sub-Earth rocky worlds (d, b, c, e)."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerEpsilonView(): void {
  if (!epsilonSystem || !scaleController) return;
  appViewMode = "epsilon";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "epsilon",
    {
      name: "Epsilon Eridani System",
      cameraPosition: epsilonSystem.cameraPosition.clone(),
      targetPosition: epsilonSystem.targetPosition.clone(),
      description: "Young K2V star with 3 debris belts and gas giant AEgir (Epsilon Eridani b)."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerTauCetiView(): void {
  if (!tauCetiSystem || !scaleController) return;
  appViewMode = "tauCeti";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "tauCeti",
    {
      name: "Tau Ceti System",
      cameraPosition: tauCetiSystem.cameraPosition.clone(),
      targetPosition: tauCetiSystem.targetPosition.clone(),
      description: "Sun-like G8.5V star surrounded by 4 candidate worlds and a massive 10x Kuiper debris disc."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerTrappistView(): void {
  if (!trappistSystem || !scaleController) return;
  appViewMode = "trappist";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "trappist",
    {
      name: "TRAPPIST-1 System",
      cameraPosition: trappistSystem.cameraPosition.clone(),
      targetPosition: trappistSystem.targetPosition.clone(),
      description: "Ultra-cool M8V red dwarf hosting 7 confirmed Earth-sized worlds (b–h)."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerKepler90View(): void {
  if (!kepler90System || !scaleController) return;
  appViewMode = "kepler90";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "kepler90",
    {
      name: "Kepler-90 System",
      cameraPosition: kepler90System.cameraPosition.clone(),
      targetPosition: kepler90System.targetPosition.clone(),
      description: "F9V star hosting 8 confirmed planets (tied with our Solar System)."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerAlphaCenView(): void {
  if (!alphaCenSystem || !scaleController) return;
  appViewMode = "alphaCen";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "alphaCen",
    {
      name: "Alpha Centauri A & B",
      cameraPosition: alphaCenSystem.cameraPosition.clone(),
      targetPosition: alphaCenSystem.targetPosition.clone(),
      description: "G2V + K1V binary pair with ringed candidate gas giant Ab and dual-well gravity net."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerTeegardenView(): void {
  if (!teegardenSystem || !scaleController) return;
  appViewMode = "teegarden";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo(
    "teegarden",
    {
      name: "Teegarden's Star System",
      cameraPosition: teegardenSystem.cameraPosition.clone(),
      targetPosition: teegardenSystem.targetPosition.clone(),
      description: "Ultra-cool M7V red dwarf hosting 3 confirmed Earth-mass worlds (b, c, d)."
    },
    1.8
  );
  updateHUDReadouts();
}

function triggerRoss128View(): void {
  if (!ross128System || !scaleController) return;
  appViewMode = "ross128";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo("ross128", {
    name: "Ross 128 System",
    cameraPosition: ross128System.cameraPosition.clone(),
    targetPosition: ross128System.targetPosition.clone(),
    description: "Quiet M4V red dwarf hosting temperate world Ross 128 b."
  }, 1.8);
  updateHUDReadouts();
}

function triggerL9859View(): void {
  if (!l9859System || !scaleController) return;
  appViewMode = "l9859";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo("l9859", {
    name: "L 98-59 System",
    cameraPosition: l9859System.cameraPosition.clone(),
    targetPosition: l9859System.targetPosition.clone(),
    description: "Compact M3V red dwarf hosting 4 rocky worlds (b, c, d, e)."
  }, 1.8);
  updateHUDReadouts();
}

function triggerGJ667CView(): void {
  if (!gj667cSystem || !scaleController) return;
  appViewMode = "gj667c";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo("gj667c", { name: "GJ 667 C System", cameraPosition: gj667cSystem.cameraPosition.clone(), targetPosition: gj667cSystem.targetPosition.clone(), description: "Triple-star habitable system with GJ 667 Cc, Cf, Ce." }, 1.8);
  updateHUDReadouts();
}

function triggerLHS1140View(): void {
  if (!lhs1140System || !scaleController) return;
  appViewMode = "lhs1140";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo("lhs1140", { name: "LHS 1140 System", cameraPosition: lhs1140System.cameraPosition.clone(), targetPosition: lhs1140System.targetPosition.clone(), description: "Tidally locked eyeball-ocean super-Earth LHS 1140 b." }, 1.8);
  updateHUDReadouts();
}

function triggerK218View(): void {
  if (!k218System || !scaleController) return;
  appViewMode = "k218";
  focusedPlanetKey = null;
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);
  scaleController.flyTo("k218", { name: "K2-18 System", cameraPosition: k218System.cameraPosition.clone(), targetPosition: k218System.targetPosition.clone(), description: "Hycean sub-Neptune candidate K2-18 b (JWST CH4 & CO2)." }, 1.8);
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
  if (deepSky) deepSky.setAndromedaSpriteVisible(true);

  if (overrideSelectKey) {
    selectedBodyKey = overrideSelectKey;
  } else if (targetKey === "sgrA") {
    selectedBodyKey = "sgrA";
  } else if (targetKey === "sol" && selectedBodyKey === "sgrA") {
    selectedBodyKey = "earth";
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
  if (coreNebula) coreNebula.setSpectralMode(mode);
  if (dustLanes) dustLanes.setSpectralMode(mode);
  if (fermiBubbles) fermiBubbles.setSpectralMode(mode);
  if (deepSky) deepSky.setSpectralMode(mode);
  if (haloExtras) haloExtras.setSpectralMode(mode);
  if (andromedaGalaxy) andromedaGalaxy.setSpectralMode(mode);
  if (deepSpaceObjects) deepSpaceObjects.setSpectralMode(mode);
  if (proximaSystem) proximaSystem.setSpectralMode(mode);
  if (barnardSystem) barnardSystem.setSpectralMode(mode);
  if (epsilonSystem) epsilonSystem.setSpectralMode(mode);
  if (tauCetiSystem) tauCetiSystem.setSpectralMode(mode);
  if (trappistSystem) trappistSystem.setSpectralMode(mode);
  if (kepler90System) kepler90System.setSpectralMode(mode);
  if (alphaCenSystem) alphaCenSystem.setSpectralMode(mode);
  if (teegardenSystem) teegardenSystem.setSpectralMode(mode);
  if (ross128System) ross128System.setSpectralMode(mode);
  if (l9859System) l9859System.setSpectralMode(mode);
  if (gj667cSystem) gj667cSystem.setSpectralMode(mode);
  if (lhs1140System) lhs1140System.setSpectralMode(mode);
  if (k218System) k218System.setSpectralMode(mode);

  if (galaxyBackdropGroup && galaxyTextures) {
    const map = mode === 1 ? galaxyTextures.infrared : mode === 2 ? galaxyTextures.radio : galaxyTextures.visible;
    const band = galaxyBackdropGroup.getObjectByName("bandMesh") as THREE.Mesh | undefined;
    if (band) (band.material as THREE.MeshBasicMaterial).map = map;
  }
  if (horizonSgrAMat) horizonSgrAMat.uniforms.uSpectralMode.value = mode;
  if (previewRenderer) previewRenderer.setSpectralMode(mode);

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

    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    // Clicking or double-clicking any star-system beacon dot in Galaxy View flies straight to that system
    const hitGalaxyBeacon = (clientX: number, clientY: number): string | null => {
      const anchors = getGalaxyOverviewAnchors();
      const proj = new THREE.Vector3();
      let bestKey: string | null = null;
      let bestDist = 24;
      for (const a of anchors) {
        proj.copy(a.worldPos).project(camera);
        if (proj.z < -1 || proj.z > 1) continue;
        const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
        const d = Math.hypot(clientX - sx, clientY - sy);
        if (d < bestDist) {
          bestDist = d;
          bestKey = a.key;
        }
      }
      return bestKey;
    };

    const activateGalaxyAnchor = (key: string): void => {
      if (key === "core" && appViewMode !== "sgrA") triggerViewTransition("sgrA");
      else if (key === "sol-spur" && appViewMode !== "sol") triggerViewTransition("sol");
      else if (key === "proxima" && appViewMode !== "proxima") triggerProximaView();
      else if (key === "barnard" && appViewMode !== "barnard") triggerBarnardView();
      else if (key === "epsilon" && appViewMode !== "epsilon") triggerEpsilonView();
      else if (key === "tauCeti" && appViewMode !== "tauCeti") triggerTauCetiView();
      else if (key === "trappist" && appViewMode !== "trappist") triggerTrappistView();
      else if (key === "kepler90" && appViewMode !== "kepler90") triggerKepler90View();
      else if (key === "alphaCen" && appViewMode !== "alphaCen") triggerAlphaCenView();
      else if (key === "teegarden" && appViewMode !== "teegarden") triggerTeegardenView();
      else if (key === "ross128" && appViewMode !== "ross128") triggerRoss128View();
      else if (key === "l9859" && appViewMode !== "l9859") triggerL9859View();
      else if (key === "gj667c" && appViewMode !== "gj667c") triggerGJ667CView();
      else if (key === "lhs1140" && appViewMode !== "lhs1140") triggerLHS1140View();
      else if (key === "k218" && appViewMode !== "k218") triggerK218View();
    };

    if (appViewMode === "galaxy" || ((appViewMode === "sol" || appViewMode === "planet") && lastTransitionProgress >= 0.55)) {
      const beaconKey = hitGalaxyBeacon(e.clientX, e.clientY);
      if (beaconKey) {
        activateGalaxyAnchor(beaconKey);
        return;
      }
    }

    // Clicking Andromeda M31 in the background from Milky Way flies straight to 3D Andromeda!
    if (deepSky && appViewMode !== "andromeda" && appViewMode !== "m31Core") {
      const m31Hits = raycaster.intersectObject(deepSky.andromedaHitTarget, false);
      if (m31Hits.length > 0 && appViewMode === "galaxy") {
        triggerAndromedaView();
        return;
      }
    }

    // Clicking the bright center of Andromeda flies straight into M31* double-nucleus core!
    if (andromedaGalaxy && appViewMode === "andromeda") {
      const coreHits = raycaster.intersectObject(andromedaGalaxy.coreHitTarget, false);
      if (coreHits.length > 0) {
        triggerM31CoreView();
        return;
      }
    }

    if (appViewMode === "galaxy" || appViewMode === "andromeda" || appViewMode === "m31Core" || appViewMode === "proxima" || appViewMode === "barnard" || appViewMode === "epsilon" || appViewMode === "tauCeti" || appViewMode === "trappist" || appViewMode === "kepler90" || appViewMode === "alphaCen" || appViewMode === "teegarden" || appViewMode === "ross128" || appViewMode === "l9859" || appViewMode === "gj667c" || appViewMode === "lhs1140" || appViewMode === "k218") return;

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

    // Priority 1.5: Dwarf planets (Ceres, Haumea, Eris) & Voyager 1 probe
    // Single click opens Inspector card; second click (or clicking portrait) flies close-up
    if (deepSpaceObjects) {
      const deepHits = raycaster.intersectObjects(deepSpaceObjects.hitTargets, false);
      if (deepHits.length > 0) {
        const key = deepHits[0].object.userData.bodyKey as string | undefined;
        if (key) {
          if (selectedBodyKey === key && appViewMode === "sol") {
            focusPlanetCloseUp(key);
          } else {
            selectBody(key);
          }
          return;
        }
      }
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
          return;
        }
      }
    }

    // Distant background fallback: clicking Andromeda M31 in the Sol sky flies straight to 3D Andromeda!
    if (deepSky) {
      const m31Hits = raycaster.intersectObject(deepSky.andromedaHitTarget, false);
      if (m31Hits.length > 0) {
        triggerAndromedaView();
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
    if (e.key === "4") triggerAndromedaView();
    if (e.key === "5") triggerM31CoreView();
    if (e.key === "6") triggerProximaView();
    if (e.key === "7") triggerBarnardView();
    if (e.key === "8") triggerEpsilonView();
    if (e.key === "9") triggerTauCetiView();
    if (e.key === "t" || e.key === "T") triggerTrappistView();
    if (e.key === "k" || e.key === "K") triggerKepler90View();
    if (e.key === "a" || e.key === "A") triggerAlphaCenView();
    if (e.key === "g" || e.key === "G") triggerTeegardenView();
    if (e.key === "o" || e.key === "O") triggerRoss128View();
    if (e.key === "l" || e.key === "L") triggerL9859View();
    if (e.key === "j" || e.key === "J") triggerGJ667CView();
    if (e.key === "h" || e.key === "H") triggerLHS1140View();
    if (e.key === "b" || e.key === "B") triggerK218View();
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

  // Macroscopic Milky Way 3D galaxy + dust + Sgr A* + Fermi bubbles + deep-sky dome
  const perfConfig = perfManager.getConfig();
  deepSky = createDeepSkyBackdrop();
  deepSky.setTier(perfManager.getTier());
  scene.add(deepSky.group);

  milkyWay = createMilkyWayStars({
    starCount: perfConfig.starCount,
    scaleFactor: GALAXY_SCALE,
    textures: galaxyTextures
  });
  scene.add(milkyWay.group);

  andromedaGalaxy = createAndromedaGalaxy(GALAXY_SCALE);
  andromedaGalaxy.setTier(perfManager.getTier());
  andromedaGalaxy.group.visible = false;
  scene.add(andromedaGalaxy.group);

  haloExtras = createGalacticHaloExtras(GALAXY_SCALE, galaxyTextures.starSprite);
  scene.add(haloExtras.group);

  perfManager.onTierChange = (tier, config) => {
    const dpr = Math.min(window.devicePixelRatio || 1, config.maxPixelRatio);
    if (milkyWay) milkyWay.setDrawCount(config.starCount);
    if (andromedaGalaxy) andromedaGalaxy.setTier(tier);
    if (deepSky) deepSky.setTier(tier);
    if (coreNebula) coreNebula.setTier(tier);
    if (deepSpaceObjects) deepSpaceObjects.setTier(tier);
    bloomPass.enabled = config.bloomQuality > 0;
    renderer.setPixelRatio(dpr);
    composer.setPixelRatio(dpr);
  };

  solarAnchor = createSolarAnchor(GALAXY_SCALE);
  scene.add(solarAnchor.group);

  sagittariusA = createSagittariusACore({ radius: 13.5, diskInnerRadius: 31.5, diskOuterRadius: 118.0 });
  scene.add(sagittariusA.group);

  coreNebula = createGalacticCoreNebula({
    scaleFactor: GALAXY_SCALE,
    horizonRadius: 13.5,
    iscoRadius: 31.5,
    outerDiskRadius: 118.0
  });
  coreNebula.setTier(perfManager.getTier());
  scene.add(coreNebula.group);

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

  deepSpaceObjects = createDeepSpaceObjects();
  deepSpaceObjects.setTier(perfManager.getTier());
  solarSystemGroup.add(deepSpaceObjects.group);

  proximaSystem = createProximaCentauriSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  proximaSystem.group.visible = false;
  scene.add(proximaSystem.group);

  barnardSystem = createBarnardStarSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  barnardSystem.group.visible = false;
  scene.add(barnardSystem.group);

  epsilonSystem = createEpsilonEridaniSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  epsilonSystem.group.visible = false;
  scene.add(epsilonSystem.group);

  tauCetiSystem = createTauCetiSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite,
    galaxyTextures.visible
  );
  tauCetiSystem.group.visible = false;
  scene.add(tauCetiSystem.group);

  trappistSystem = createTrappistSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  trappistSystem.group.visible = false;
  scene.add(trappistSystem.group);

  kepler90System = createKepler90System(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite,
    galaxyTextures.visible
  );
  kepler90System.group.visible = false;
  scene.add(kepler90System.group);

  alphaCenSystem = createAlphaCentauriSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  alphaCenSystem.group.visible = false;
  scene.add(alphaCenSystem.group);

  teegardenSystem = createTeegardenSystem(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  teegardenSystem.group.visible = false;
  scene.add(teegardenSystem.group);

  ross128System = createRoss128System(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  ross128System.group.visible = false;
  scene.add(ross128System.group);

  l9859System = createL9859System(
    solarGalacticPos,
    galaxyTextures.starSprite,
    galaxyTextures.coronaSprite
  );
  l9859System.group.visible = false;
  scene.add(l9859System.group);

  gj667cSystem = createGJ667CSystem(solarGalacticPos, galaxyTextures.starSprite, galaxyTextures.coronaSprite);
  gj667cSystem.group.visible = false;
  scene.add(gj667cSystem.group);

  lhs1140System = createLHS1140System(solarGalacticPos, galaxyTextures.starSprite, galaxyTextures.coronaSprite);
  lhs1140System.group.visible = false;
  scene.add(lhs1140System.group);

  k218System = createK218System(solarGalacticPos, galaxyTextures.starSprite, galaxyTextures.coronaSprite);
  k218System.group.visible = false;
  scene.add(k218System.group);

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
        else if (key === "proxima") triggerProximaView();
        else if (key === "barnard") triggerBarnardView();
        else if (key === "epsilon") triggerEpsilonView();
        else if (key === "tauCeti") triggerTauCetiView();
        else if (key === "trappist") triggerTrappistView();
        else if (key === "kepler90") triggerKepler90View();
        else if (key === "alphaCen") triggerAlphaCenView();
        else if (key === "teegarden") triggerTeegardenView();
        else if (key === "ross128") triggerRoss128View();
        else if (key === "l9859") triggerL9859View();
        else if (key === "gj667c") triggerGJ667CView();
        else if (key === "lhs1140") triggerLHS1140View();
        else if (key === "k218") triggerK218View();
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
    lastTransitionProgress = transitionProgress;

    // Smooth non-overlapping handoff far past Neptune & Outer Kuiper Belt (1150 -> 2400)
    controls.update();
    updateViewFrustum();

    // Scale + camera-frustum visibility culling: only render/update objects inside view cone & scale
    const isK218 = appViewMode === "k218";
    const isLHS1140 = appViewMode === "lhs1140";
    const isGJ667C = appViewMode === "gj667c";
    const isL9859 = appViewMode === "l9859";
    const isRoss128 = appViewMode === "ross128";
    const isTeegarden = appViewMode === "teegarden";
    const isAlphaCen = appViewMode === "alphaCen";
    const isKepler90 = appViewMode === "kepler90";
    const isTrappist = appViewMode === "trappist";
    const isTauCeti = appViewMode === "tauCeti";
    const isEpsilon = appViewMode === "epsilon";
    const isBarnard = appViewMode === "barnard";
    const isProxima = appViewMode === "proxima";
    const isExoAny = isProxima || isBarnard || isEpsilon || isTauCeti || isTrappist || isKepler90 || isAlphaCen || isTeegarden || isRoss128 || isL9859 || isGJ667C || isLHS1140 || isK218;
    const isAndromeda = appViewMode === "andromeda" || appViewMode === "m31Core";
    const isGalaxyMacro = appViewMode === "galaxy" || (!isAndromeda && !isExoAny && transitionProgress > 0.90);
    const showMacroLayers = !isAndromeda && !isExoAny && (isGalaxyMacro || appViewMode === "sgrA" || transitionProgress >= 0.48);
    solarSystemGroup.visible = !isAndromeda && !isExoAny && !isGalaxyMacro && appViewMode !== "sgrA" && transitionProgress < 0.46;

    if (proximaSystem) {
      proximaSystem.group.visible = isProxima;
      if (isProxima) proximaSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (barnardSystem) {
      barnardSystem.group.visible = isBarnard;
      if (isBarnard) barnardSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (epsilonSystem) {
      epsilonSystem.group.visible = isEpsilon;
      if (isEpsilon) epsilonSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (tauCetiSystem) {
      tauCetiSystem.group.visible = isTauCeti;
      if (isTauCeti) tauCetiSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (trappistSystem) {
      trappistSystem.group.visible = isTrappist;
      if (isTrappist) trappistSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (kepler90System) {
      kepler90System.group.visible = isKepler90;
      if (isKepler90) kepler90System.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (alphaCenSystem) {
      alphaCenSystem.group.visible = isAlphaCen;
      if (isAlphaCen) alphaCenSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (teegardenSystem) {
      teegardenSystem.group.visible = isTeegarden;
      if (isTeegarden) teegardenSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (ross128System) {
      ross128System.group.visible = isRoss128;
      if (isRoss128) ross128System.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (l9859System) {
      l9859System.group.visible = isL9859;
      if (isL9859) l9859System.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (gj667cSystem) {
      gj667cSystem.group.visible = isGJ667C;
      if (isGJ667C) gj667cSystem.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (lhs1140System) {
      lhs1140System.group.visible = isLHS1140;
      if (isLHS1140) lhs1140System.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }
    if (k218System) {
      k218System.group.visible = isK218;
      if (isK218) k218System.update(delta, elapsed, orbitalPaused, bloomPass.enabled);
    }

    if (isAndromeda && camera.far < 78000) {
      camera.far = 78000;
      camera.updateProjectionMatrix();
      updateViewFrustum();
    }
    if (isExoAny && camera.near > 0.35) {
      camera.near = 0.25;
      camera.updateProjectionMatrix();
      updateViewFrustum();
    }

    const macroFadeIn = isGalaxyMacro || appViewMode === "sgrA"
      ? 1.0
      : THREE.MathUtils.clamp((transitionProgress - 0.48) / 0.36, 0, 1);

    const mwInView = (showMacroLayers || isAndromeda) && isSphereInView(_cullPos.set(0, 0, 0), 5800);
    const sgrAInView = showMacroLayers && isSphereInView(_cullPos.set(0, 0, 0), 235);
    const nebulaInView = showMacroLayers && isSphereInView(_cullPos.set(0, 0, 0), 1950);
    const m31InView = isAndromeda && !!andromedaGalaxy && isSphereInView(andromedaGalaxy.worldPosition, 5900);
    const m31CoreInView = m31InView && !!andromedaGalaxy && isSphereInView(andromedaGalaxy.worldPosition, 260);

    if (andromedaGalaxy) {
      andromedaGalaxy.group.visible = m31InView;
      if (m31InView) andromedaGalaxy.update(elapsed, camera.position, true, m31CoreInView);
    }
    if (milkyWay) {
      milkyWay.group.visible = mwInView;
      if (mwInView) {
        const mFade = isAndromeda ? (appViewMode === "m31Core" ? 0.32 : 0.90) : macroFadeIn;
        milkyWay.setDiscIntensity((appViewMode === "galaxy" ? 0.96 : isAndromeda ? 0.88 : 0.72) * mFade);
        milkyWay.setOpacity(0.92 * mFade);
        milkyWay.update(elapsed);
      }
    }
    if (dustLanes) {
      dustLanes.group.visible = mwInView && showMacroLayers;
      if (dustLanes.group.visible) dustLanes.update(elapsed);
    }
    if (deepSky) {
      deepSky.update(camera.position, elapsed);
    }
    if (haloExtras) {
      haloExtras.setVisible(mwInView && showMacroLayers);
      if (haloExtras.group.visible) haloExtras.update(elapsed, macroFadeIn);
    }
    if (fermiBubbles) {
      fermiBubbles.group.visible = showMacroLayers && (currentSpectralMode === 2 || appViewMode === "galaxy") && isSphereInView(_cullPos.set(0, 0, 0), 3200);
      if (fermiBubbles.group.visible) fermiBubbles.update(elapsed, camera.position);
    }
    if (sagittariusA) {
      sagittariusA.group.visible = sgrAInView;
      if (sgrAInView) sagittariusA.update(elapsed, camera.position);
    }
    if (coreNebula) {
      coreNebula.group.visible = nebulaInView;
      if (nebulaInView) coreNebula.update(elapsed, camera.position);
    }

    if (galaxyBackdropGroup) {
      const backdropFade = THREE.MathUtils.clamp(1.0 - transitionProgress / 0.45, 0, 1);
      galaxyBackdropGroup.visible = solarSystemGroup.visible && !showMacroLayers && backdropFade > 0.01;
      const horizonSgrA = galaxyBackdropGroup.getObjectByName("horizonSgrA");
      if (horizonSgrA) {
        let horizonVisible = false;
        if (galaxyBackdropGroup.visible && appViewMode === "sol" && backdropFade > 0.25) {
          horizonSgrA.getWorldPosition(_cullPos);
          horizonVisible = isSphereInView(_cullPos, 150);
        }
        horizonSgrA.visible = horizonVisible;
        if (horizonSgrAMat && horizonVisible) {
          horizonSgrAMat.uniforms.uTime.value = elapsed;
          horizonSgrAMat.uniforms.uOpacity.value =
            THREE.MathUtils.clamp((backdropFade - 0.25) / 0.45, 0, 1) * 0.96;
        }
      }
      const bandMesh = galaxyBackdropGroup.getObjectByName("bandMesh") as THREE.Mesh | undefined;
      if (bandMesh && galaxyBackdropGroup.visible) {
        (bandMesh.material as THREE.MeshBasicMaterial).opacity =
          (appViewMode === "planet" ? 0.52 : 0.78) * backdropFade;
      }
    }

    const isInnerPlanetCloseUp =
      appViewMode === "planet" &&
      (focusedPlanetKey === "mercury" ||
        focusedPlanetKey === "venus" ||
        focusedPlanetKey === "earth" ||
        focusedPlanetKey === "mars");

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
      asteroidBelt.group.visible = solarSystemGroup.visible;
      // Hide dense rocky meshes only during very tight inner-planet close-up (dust ring stays subtly visible)
      asteroidBelt.rocks.visible = !isInnerPlanetCloseUp || focusedPlanetKey === "mars";
      if (!orbitalPaused && asteroidBelt.group.visible) asteroidBelt.update(delta);
    }
    if (kuiperBelt) {
      // Kuiper Belt is 30-50 AU out — cull completely during inner-planet close-ups
      kuiperBelt.group.visible = solarSystemGroup.visible && !isInnerPlanetCloseUp;
      if (!orbitalPaused && kuiperBelt.group.visible) kuiperBelt.update(delta);
    }
    if (solarSystemGroup.visible) {
      if (!orbitalPaused && cometsSystem) {
        const sunE = getBodyEntry("sun");
        cometsSystem.update(delta, sunE ? sunE.root.position : new THREE.Vector3(), elapsed);
      }
    }
    if (cometsSystem) {
      cometsSystem.group.visible = solarSystemGroup.visible;
    }
    if (deepSpaceObjects) {
      deepSpaceObjects.group.visible = solarSystemGroup.visible;
      if (solarSystemGroup.visible) {
        const sunE = getBodyEntry("sun");
        const earthE = getBodyEntry("earth");
        const sunW = new THREE.Vector3();
        if (sunE) sunE.root.getWorldPosition(sunW);
        else sunW.copy(solarSystemGroup.position);
        const camDistToSun = camera.position.distanceTo(solarSystemGroup.position);
        deepSpaceObjects.update(delta, elapsed, sunW, orbitalPaused, earthE?.root.position, camDistToSun);
      }
    }

    // Keep Rust/WASM simulation stepping faithfully
    if (!orbitalPaused) {
      simulation.update(delta, 0.2);
    }

    if (solarSystemGroup.visible) {
      updateSolarPositions(delta, elapsed);
      // Frustum + distance cull individual planets & 288+ moon swarms every frame
      for (const entry of bodyEntries) {
        entry.root.getWorldPosition(_cullPos);
        const dist = camera.position.distanceTo(_cullPos);
        const cullRadius = entry.key === "saturn" ? entry.displayRadius * 3.8 : entry.displayRadius * 3.2;
        const bodyVisible = isSphereInView(_cullPos, Math.max(4.5, cullRadius));
        entry.root.visible = bodyVisible;
        if (entry.moonSystem) {
          const moonMaxDist = appViewMode === "planet" ? 210 : 520;
          const moonsVisible = bodyVisible && dist < moonMaxDist && isSphereInView(_cullPos, 24);
          entry.moonSystem.group.visible = moonsVisible;
          if (!orbitalPaused && moonsVisible) {
            entry.moonSystem.update(delta);
          }
        }
      }
      // Keep camera smoothly locked onto focused planet, dwarf planet, or Voyager 1 while orbiting
      if (appViewMode === "planet" && focusedPlanetKey && scaleController && !scaleController.isTransitioning) {
        const entry = getBodyEntry(focusedPlanetKey);
        const deepTarget = !entry ? deepSpaceObjects?.targets.get(focusedPlanetKey) : undefined;
        const focusRoot = entry ? entry.root : deepTarget?.root;
        const focusRadius = entry ? entry.displayRadius : (deepTarget?.displayRadius ?? 1);
        if (focusRoot) {
          const wp = new THREE.Vector3();
          focusRoot.getWorldPosition(wp);
          const viewDir = wp.clone().sub(camera.position).normalize();
          const screenRight = new THREE.Vector3().crossVectors(viewDir, new THREE.Vector3(0, 1, 0)).normalize();
          const targetOffset = screenRight.multiplyScalar(-focusRadius * (focusedPlanetKey === "earth" ? 0.32 : 0.42));
          controls.target.lerp(wp.add(targetOffset), 0.08);
        }
      }
    }

    if (solarAnchor && showMacroLayers) solarAnchor.update(elapsed);
    // Throttle secondary 2D canvas & mini-preview context updates for silky 60 FPS
    if (galacticRadar && (frameIndex % 4 === 0)) {
      galacticRadar.render(camera, controls.target, elapsed);
    }
    if (previewRenderer && appViewMode !== "galaxy" && !isAndromeda && !isExoAny && (frameIndex % 3 === 0)) {
      previewRenderer.render(elapsed, delta * 3);
    }

    updateSceneLabels(transitionProgress);
    if (bloomPass.enabled) {
      const glareTarget = computeCameraGlareTarget(showMacroLayers, isAndromeda, isProxima, isBarnard, isEpsilon, isTauCeti, isTrappist, isKepler90, isAlphaCen, isTeegarden, isRoss128, isL9859, isGJ667C, isLHS1140, isK218);
      glareController.update(
        glareTarget.intensity,
        glareTarget.uv,
        glareTarget.color,
        window.innerWidth / Math.max(1, window.innerHeight),
        glareTarget.holeRadius,
        elapsed,
        delta
      );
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
