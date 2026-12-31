import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "../planets/noise.ts";
import type { PerformanceTier } from "../performance/performance-manager.ts";

export interface DeepSkyInstance {
  group: THREE.Group;
  update: (cameraPos: THREE.Vector3, elapsed: number) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
  setTier: (tier: PerformanceTier) => void;
}

export interface GalacticHaloExtrasInstance {
  group: THREE.Group;
  update: (elapsed: number, macroOpacity: number) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
  setVisible: (visible: boolean) => void;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable for deep-sky texture");
  return { canvas, ctx };
}

/**
 * Generates a subtle procedural distant galaxy sprite (elliptical spiral or dwarf irregular cloud)
 * with transparent black edges so empty space stays pure #000000.
 */
function createDistantGalaxyTexture(
  size: number,
  style: "andromeda" | "triangulum" | "lmc" | "smc",
  seed: number
): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      if (r >= 1.0) continue;

      let R = 0;
      let G = 0;
      let B = 0;
      let A = 0;

      if (style === "andromeda") {
        // Classic tilted M31 elongated barred spiral + subtle M32/M110 companion dots
        const ex = nx;
        const ey = ny * 3.1;
        const er = Math.hypot(ex, ey);
        const theta = Math.atan2(ey, ex);
        const warp = fbm2D(ex * 5.0 + 1.2, ey * 5.0 - 2.3, 3, seed) - 0.5;
        const fine = fbm2D(ex * 12.0 + warp * 1.4, ey * 12.0, 3, seed + 17);

        const core = Math.exp(-er * er * 18.0);
        const bulge = Math.exp(-er * er * 5.2) * 0.55;
        const logR = Math.log(Math.max(0.05, er) + 0.04);
        const s1 = Math.pow(Math.max(0, Math.cos((theta - 2.9 * logR) * 2.0)), 2.8);
        const dust = 1.0 - smoothstep(0.45, 0.85, Math.max(0, Math.sin((theta - 2.9 * logR) * 2.0))) * 0.42 * fine;
        const arm = s1 * smoothstep(0.08, 0.25, er) * (1.0 - smoothstep(0.55, 0.96, er)) * (0.55 + fine * 0.55);

        // Warm cream-gold nucleus + dusty muted slate-blue outer arms
        R = (core * 1.15 + bulge * 0.95) * 1.0 + arm * 0.58 * dust;
        G = (core * 1.02 + bulge * 0.82) * 0.94 + arm * 0.66 * dust;
        B = (core * 0.86 + bulge * 0.64) * 0.82 + arm * 0.88 * dust;

        // Tiny companion elliptical M32 (lower-left) & M110 (upper-right)
        const d32 = Math.hypot((nx + 0.24) * 11, (ny - 0.14) * 11);
        const d110 = Math.hypot((nx - 0.28) * 9, (ny + 0.22) * 12);
        const sats = Math.exp(-d32 * d32 * 1.8) * 0.48 + Math.exp(-d110 * d110 * 1.6) * 0.28;
        R += sats * 0.98;
        G += sats * 0.90;
        B += sats * 0.78;

        const env = 1.0 - smoothstep(0.68, 0.98, r);
        A = clamp01((core * 0.95 + bulge * 0.65 + arm * 0.62 + sats * 0.5) * env);
      } else if (style === "triangulum") {
        // Loose face-on bluish spiral (M33)
        const er = Math.hypot(nx, ny * 1.38);
        const theta = Math.atan2(ny * 1.38, nx);
        const n1 = fbm2D(nx * 6.5, ny * 6.5, 3, seed);
        const n2 = fbm2D(nx * 13.0 + 4.0, ny * 13.0, 2, seed + 31);
        const logR = Math.log(Math.max(0.05, er) + 0.05);
        const arms = Math.pow(Math.max(0, Math.cos((theta - 2.35 * logR) * 2.0 + n1 * 0.8)), 2.2);
        const core = Math.exp(-er * er * 14.0) * 0.85;
        const body = arms * smoothstep(0.08, 0.26, er) * (1.0 - smoothstep(0.45, 0.92, er)) * (0.45 + n2 * 0.7);
        const knot = body * smoothstep(0.62, 0.84, n2) * 0.55;

        R = core * 0.92 + body * 0.44 + knot * 0.88;
        G = core * 0.90 + body * 0.64 + knot * 0.42;
        B = core * 0.84 + body * 0.96 + knot * 0.68;
        A = clamp01((core * 0.8 + body * 0.58 + knot * 0.45) * (1.0 - smoothstep(0.65, 0.98, r)));
      } else {
        // Irregular satellite clouds (LMC / SMC)
        const sx = style === "lmc" ? 1.15 : 1.55;
        const sy = style === "lmc" ? 1.45 : 1.25;
        const wx = nx * sx + (fbm2D(nx * 3.8, ny * 3.8, 3, seed) - 0.5) * 0.28;
        const wy = ny * sy + (fbm2D(nx * 3.8 + 5.1, ny * 3.8 + 2.3, 3, seed + 7) - 0.5) * 0.28;
        const er = Math.hypot(wx, wy);
        const wispy = fbm2D(wx * 5.2, wy * 5.2, 4, seed + 29);
        const bar = Math.exp(-((wx * 1.4) ** 2 + (wy * 3.6) ** 2) * 2.4) * (style === "lmc" ? 0.65 : 0.45);
        const cloud = Math.exp(-er * er * 3.2) * wispy * 0.78 + bar;
        const env = 1.0 - smoothstep(0.58, 0.98, r);

        // Subtle Tarantula H-II knot inside LMC
        let tar = 0;
        if (style === "lmc") {
          const td = Math.hypot(nx - 0.14, ny + 0.08);
          tar = Math.exp(-td * td * 52.0) * 0.65;
        }
        R = cloud * (style === "lmc" ? 0.68 : 0.78) + tar * 1.0;
        G = cloud * (style === "lmc" ? 0.76 : 0.80) + tar * 0.45;
        B = cloud * (style === "lmc" ? 0.94 : 0.88) + tar * 0.68;
        A = clamp01((cloud * 0.55 + tar * 0.52) * env);
      }

      const i = (py * size + px) * 4;
      data[i] = Math.min(255, Math.round(clamp01(R) * 255));
      data[i + 1] = Math.min(255, Math.round(clamp01(G) * 255));
      data[i + 2] = Math.min(255, Math.round(clamp01(B) * 255));
      data[i + 3] = Math.min(255, Math.round(A * 255));
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/**
 * Generates subtle emission/reflection/planetary nebula textures on pure transparent black.
 */
function createNebulaTexture(
  size: number,
  kind: "orion" | "eagle" | "carina" | "helix" | "remnant",
  seed: number
): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      if (r >= 1.0) continue;

      const wx = nx + (fbm2D(nx * 3.4, ny * 3.4, 3, seed) - 0.5) * 0.34;
      const wy = ny + (fbm2D(nx * 3.4 + 6.3, ny * 3.4 - 1.9, 3, seed + 13) - 0.5) * 0.34;
      const n = fbm2D(wx * 4.8, wy * 4.8, 4, seed + 41);
      const env = 1.0 - smoothstep(0.45, 0.98, r);

      let R = 0;
      let G = 0;
      let B = 0;
      let A = 0;

      if (kind === "orion") {
        // M42: dusty rose-magenta wings + cool teal-white Trapezium core
        const core = Math.exp(-r * r * 15.0);
        const veil = Math.exp(-r * r * 3.4) * smoothstep(0.28, 0.85, n);
        R = veil * 0.78 + core * 0.82;
        G = veil * 0.34 + core * 0.95;
        B = veil * 0.58 + core * 1.0;
        A = clamp01((veil * 0.62 + core * 0.72) * env);
      } else if (kind === "eagle") {
        // M16: muted amber-ochre emission with three dark dust pillars rising near center
        const glow = Math.exp(-r * r * 3.6) * (0.35 + n * 0.85);
        const pillarA = Math.exp(-(((nx + 0.14) / 0.065) ** 2)) * smoothstep(-0.35, 0.25, -ny) * (1 - smoothstep(0.18, 0.28, ny));
        const pillarB = Math.exp(-(((nx - 0.02) / 0.05) ** 2)) * smoothstep(-0.30, 0.18, -ny) * (1 - smoothstep(0.05, 0.14, ny));
        const pillarC = Math.exp(-(((nx - 0.16) / 0.04) ** 2)) * smoothstep(-0.28, 0.05, -ny) * (1 - smoothstep(-0.04, 0.06, ny));
        const dust = 1.0 - clamp01((pillarA + pillarB + pillarC) * (0.72 + n * 0.35));

        R = glow * (0.86 * dust + 0.12);
        G = glow * (0.58 * dust + 0.06);
        B = glow * (0.40 * dust + 0.08);
        A = clamp01(glow * 0.58 * env * (0.45 + 0.55 * dust));
      } else if (kind === "carina") {
        // Dusty copper-amber ridge meeting cool pale blue ionization front
        const ry = (ny + (n - 0.5) * 0.45) * 2.2;
        const ridge = Math.exp(-ry * ry) * n;
        const side = smoothstep(-0.3, 0.35, ny);
        R = ridge * (side * 0.35 + (1 - side) * 0.85);
        G = ridge * (side * 0.62 + (1 - side) * 0.48);
        B = ridge * (side * 0.88 + (1 - side) * 0.34);
        A = clamp01(ridge * 0.68 * env);
      } else if (kind === "helix") {
        // Crisp compact planetary ring nebula (aqua-cyan inner eye, soft coral rim)
        const dInner = (r - 0.34) / 0.095;
        const dOuter = (r - 0.46) / 0.12;
        const innerRing = Math.exp(-dInner * dInner) * (0.65 + n * 0.5);
        const outerRing = Math.exp(-dOuter * dOuter) * (0.55 + n * 0.5);
        const eye = Math.exp(-r * r * 18.0) * 0.38;
        R = outerRing * 0.82 + innerRing * 0.22 + eye * 0.68;
        G = outerRing * 0.38 + innerRing * 0.78 + eye * 0.90;
        B = outerRing * 0.34 + innerRing * 0.86 + eye * 1.0;
        A = clamp01((innerRing * 0.58 + outerRing * 0.50 + eye * 0.45) * env);
      } else {
        // Faint filamentary supernova remnant shell for Milky Way view
        const shell = Math.exp(-(((r - 0.52) / 0.18) ** 2)) * (0.45 + n * 0.95);
        const wisps = Math.exp(-r * r * 4.5) * Math.pow(n, 1.5);
        R = shell * 0.35 + wisps * 0.88;
        G = shell * 0.78 + wisps * 0.42;
        B = shell * 0.96 + wisps * 0.72;
        A = clamp01((shell * 0.58 + wisps * 0.55) * env);
      }

      const i = (py * size + px) * 4;
      data[i] = Math.min(255, Math.round(clamp01(R) * 255));
      data[i + 1] = Math.min(255, Math.round(clamp01(G) * 255));
      data[i + 2] = Math.min(255, Math.round(clamp01(B) * 255));
      data[i + 3] = Math.min(255, Math.round(A * 255));
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

interface DeepSkyFeature {
  mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial;
  baseOpacity: number;
  baseColor: THREE.Color;
  isMinorNebula: boolean;
}

/**
 * Sky-dome locked to camera position containing subtle photorealistic distant galaxies
 * (Andromeda M31, Triangulum M33, LMC, SMC) and faint emission/planetary nebulae
 * (Orion M42, Eagle M16, Carina, Helix). Uses compact 256-512px procedural textures and
 * pure transparent black borders so empty space remains #000000.
 */
export function createDeepSkyBackdrop(): DeepSkyInstance {
  const group = new THREE.Group();
  group.name = "DeepSkyBackdrop";
  const DOME_R = 4200; // Fits safely inside both Sol (far=8000) and Galaxy (far=48000) frustums

  const features: DeepSkyFeature[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  const placeOnDome = (
    dir: [number, number, number],
    size: number,
    tex: THREE.Texture,
    opacity: number,
    rollRad: number,
    isMinorNebula: boolean,
    tintHex = "#ffffff"
  ) => {
    const pos = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize().multiplyScalar(DOME_R);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color(tintHex),
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    mesh.position.copy(pos);
    mesh.lookAt(0, 0, 0);
    mesh.rotateZ(rollRad);
    mesh.renderOrder = -10;
    group.add(mesh);

    features.push({
      mat,
      baseOpacity: opacity,
      baseColor: new THREE.Color(tintHex),
      isMinorNebula
    });
  };

  // Distant galaxies — subtle, natural photographic brightness on pure black space
  placeOnDome([0.62, 0.34, -0.71], 920, createDistantGalaxyTexture(512, "andromeda", 501), 0.42, -0.52, false, "#f7f3ec");
  placeOnDome([0.82, -0.22, -0.52], 420, createDistantGalaxyTexture(256, "triangulum", 613), 0.28, 0.42, true, "#dde8ff");
  placeOnDome([-0.66, -0.44, -0.61], 540, createDistantGalaxyTexture(256, "lmc", 727), 0.26, 0.22, false, "#dbe5f5");
  placeOnDome([-0.46, -0.56, -0.68], 300, createDistantGalaxyTexture(256, "smc", 839), 0.21, -0.35, true, "#e6e8f2");

  // Subtle deep-sky emission & planetary nebulae spread cleanly across opposite sky directions
  placeOnDome([0.24, -0.28, 0.93], 560, createNebulaTexture(256, "orion", 911), 0.24, 0.18, false, "#f5e8ef");
  placeOnDome([-0.74, 0.22, 0.63], 480, createNebulaTexture(256, "eagle", 1021), 0.20, -0.14, true, "#f2e4d2");
  placeOnDome([0.48, 0.56, 0.68], 580, createNebulaTexture(256, "carina", 1129), 0.18, 0.64, true, "#efe6e2");
  placeOnDome([-0.32, 0.52, -0.79], 220, createNebulaTexture(256, "helix", 1237), 0.26, 0.0, true, "#e0f6ff");

  let tierMult = 1.0;
  let hideMinor = false;

  const applyVisibility = () => {
    for (const f of features) {
      f.mat.opacity = hideMinor && f.isMinorNebula ? 0.0 : f.baseOpacity * tierMult;
    }
  };

  // Suppress unused variable warnings if needed
  void up;

  return {
    group,
    update: (cameraPos: THREE.Vector3, _elapsed: number) => {
      // Lock sky dome onto the active camera so galaxies/nebulae stay infinitely distant
      group.position.copy(cameraPos);
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      for (const f of features) {
        if (mode === 1) {
          // Infrared shifts faint dust/nebulae warmer amber/copper
          f.mat.color.copy(f.baseColor).multiply(new THREE.Color("#ffb878"));
        } else if (mode === 2) {
          // Radio shifts faint structures electric cyan/violet
          f.mat.color.copy(f.baseColor).multiply(new THREE.Color("#72c8ff"));
        } else {
          f.mat.color.copy(f.baseColor);
        }
      }
    },
    setTier: (tier: PerformanceTier) => {
      if (tier === "LOW") {
        tierMult = 0.65;
        hideMinor = true;
      } else if (tier === "MEDIUM") {
        tierMult = 0.85;
        hideMinor = false;
      } else {
        tierMult = 1.0;
        hideMinor = false;
      }
      applyVisibility();
    }
  };
}

/**
 * Adds authentic Milky Way halo globular star clusters (single draw-call Points)
 * and one delicate outer-arm supernova remnant visible only in Galactic macro view.
 */
export function createGalacticHaloExtras(
  scaleFactor: number,
  starSprite: THREE.Texture
): GalacticHaloExtrasInstance {
  const group = new THREE.Group();
  group.name = "GalacticHaloExtras";

  const rng = mulberry32(8080);
  const clusterCount = 38;
  const positions = new Float32Array(clusterCount * 3);
  const colors = new Float32Array(clusterCount * 3);

  for (let i = 0; i < clusterCount; i += 1) {
    // Concentrate subtly near the barred bulge and sparse out into the galactic halo
    const r = (1.6 + Math.pow(rng(), 1.35) * 14.5) * scaleFactor;
    const theta = rng() * Math.PI * 2;
    const elevation = (rng() - 0.5) * Math.PI * 0.72;
    positions[i * 3] = Math.cos(theta) * Math.cos(elevation) * r;
    positions[i * 3 + 1] = Math.sin(elevation) * r * 0.62;
    positions[i * 3 + 2] = Math.sin(theta) * Math.cos(elevation) * r;

    // Warm ancient gold-white globular cluster hues
    const tint = new THREE.Color().setHSL(0.08 + rng() * 0.04, 0.45, 0.74 + rng() * 0.16);
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const clusterMat = new THREE.PointsMaterial({
    map: starSprite,
    size: scaleFactor * 0.42,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.58,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const clusters = new THREE.Points(geo, clusterMat);
  group.add(clusters);

  // Subtle supernova remnant shell nestled along an outer spiral arm
  const remTex = createNebulaTexture(256, "remnant", 1451);
  const remMat = new THREE.SpriteMaterial({
    map: remTex,
    color: new THREE.Color("#d8f4ff"),
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const remnant = new THREE.Sprite(remMat);
  remnant.position.set(-7.4 * scaleFactor, 0.18 * scaleFactor, -5.8 * scaleFactor);
  remnant.scale.setScalar(scaleFactor * 1.45);
  group.add(remnant);

  return {
    group,
    update: (elapsed: number, macroOpacity: number) => {
      clusters.rotation.y = elapsed * 0.0025;
      clusterMat.opacity = 0.58 * macroOpacity;
      remMat.opacity = 0.34 * macroOpacity;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      if (mode === 1) {
        clusterMat.color.set("#ffbe82");
        remMat.color.set("#ff9b54");
      } else if (mode === 2) {
        clusterMat.color.set("#a2dcff");
        remMat.color.set("#52e4ff");
      } else {
        clusterMat.color.set("#ffffff");
        remMat.color.set("#d8f4ff");
      }
    },
    setVisible: (visible: boolean) => {
      group.visible = visible;
    }
  };
}
