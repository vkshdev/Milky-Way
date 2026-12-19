import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "../planets/noise.ts";

export interface GalaxyTextureSet {
  visible: THREE.CanvasTexture;
  infrared: THREE.CanvasTexture;
  radio: THREE.CanvasTexture;
  radarCanvas: HTMLCanvasElement;
  dustPuff: THREE.CanvasTexture;
  hiiPuff: THREE.CanvasTexture;
  starSprite: THREE.CanvasTexture;
  coronaSprite: THREE.CanvasTexture;
}

const ARM_CONFIG = [
  // Primary 2 major arms + 2 secondary arms — tighter widths for crisp Hubble-like dust separation
  { phase: 0.25, tightness: 3.15, width: 0.29, strength: 1.0, rMax: 0.92 },   // Perseus
  { phase: Math.PI + 0.25, tightness: 3.15, width: 0.29, strength: 1.0, rMax: 0.92 }, // Scutum-Centaurus
  { phase: Math.PI * 0.5 + 0.25, tightness: 3.25, width: 0.25, strength: 0.72, rMax: 0.88 }, // Sagittarius
  { phase: Math.PI * 1.5 + 0.25, tightness: 3.25, width: 0.25, strength: 0.70, rMax: 0.90 }  // Outer / Norma
];

function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return { canvas, ctx };
}

function generateGalaxySpiralCanvas(size: number, mode: 0 | 1 | 2): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;
  const barAngle = 0.42;
  const cosB = Math.cos(barAngle);
  const sinB = Math.sin(barAngle);

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.sqrt(nx * nx + ny * ny);
      if (r >= 1.0) continue;

      const theta = Math.atan2(ny, nx);

      // Barred central bulge coordinates
      const bx = nx * cosB + ny * sinB;
      const by = -nx * sinB + ny * cosB;
      const barDist = Math.sqrt((bx / 0.24) ** 2 + (by / 0.088) ** 2);
      const bulgeCore = Math.exp(-r * r * 36.0);
      const bulgeMid = Math.exp(-r * r * 8.5);
      const barGlow = Math.exp(-barDist * barDist * 1.45) * 0.85;

      // Multi-octave domain-warped noise for filamentary realism
      const warpX = fbm2D(nx * 3.8 + 4.1, ny * 3.8 + 1.7, 3, 101) - 0.5;
      const warpY = fbm2D(nx * 3.8 + 9.2, ny * 3.8 + 7.3, 3, 211) - 0.5;
      const wnx = nx + warpX * 0.12;
      const wny = ny + warpY * 0.12;
      const fine = fbm2D(wnx * 11.0, wny * 11.0, 4, 307);
      const clumps = fbm2D(wnx * 22.0 + 3.0, wny * 22.0 - 5.0, 3, 409);

      // Evaluate logarithmic spiral arms
      let armGlow = 0;
      let dustLane = 0;
      let hiiKnot = 0;

      if (r > 0.05) {
        const logR = Math.log(r + 0.065);
        for (let a = 0; a < ARM_CONFIG.length; a += 1) {
          const arm = ARM_CONFIG[a];
          const expectedTheta = arm.phase + arm.tightness * logR;
          let dTheta = theta - expectedTheta;
          // Wrap to [-PI, PI]
          dTheta -= Math.round(dTheta / (Math.PI * 2)) * (Math.PI * 2);

          // Slightly wider arms outward
          const w = arm.width * (0.68 + r * 0.95);
          const ridge = Math.exp(-(dTheta * dTheta) / (2 * w * w * 0.18));
          const radFade = smoothstep(0.06, 0.22, r) * (1.0 - smoothstep(arm.rMax * 0.62, arm.rMax, r));
          armGlow += ridge * radFade * arm.strength * (0.58 + fine * 0.65);

          // Dust rift runs slightly along inner edge of each spiral arm
          const dustDelta = dTheta + w * 0.34;
          const dustRidge = Math.exp(-(dustDelta * dustDelta) / (2 * w * w * 0.075));
          dustLane += dustRidge * radFade * arm.strength * (0.4 + fine * 0.85);

          // Star-forming H-II pink knots nestled in dense spiral pockets
          const knotMask = ridge * radFade * smoothstep(0.56, 0.80, clumps) * smoothstep(0.18, 0.35, r) * (1.0 - smoothstep(0.68, 0.88, r));
          hiiKnot += knotMask * arm.strength;
        }

        // Local Orion Spur mini-bridge around Sol position (approx 0, +0.49 in radar coords)
        const spX = nx - 0.02;
        const spY = ny - 0.44;
        const spDist = Math.sqrt((spX / 0.26) ** 2 + (spY / 0.085) ** 2);
        armGlow += Math.exp(-spDist * spDist * 1.6) * 0.32 * (0.6 + fine * 0.6);
      }

      const discBase = Math.exp(-r * 3.1) * (0.35 + fine * 0.25) * (1.0 - smoothstep(0.75, 1.0, r));
      const outerFade = 1.0 - smoothstep(0.72, 0.99, r);

      // Subtle spiral dust streaks
      const dustAtten = mode === 1 ? 0.08 : mode === 2 ? 0.22 : 0.72;
      const dustFactor = 1.0 - clamp01(dustLane * 0.82 * (0.5 + fine * 0.65)) * dustAtten;

      let R = 0;
      let G = 0;
      let B = 0;

      if (mode === 0) {
        // VISIBLE: Rich golden-cream core, ice-blue spiral star clouds, warm amber inner arms, dark sepia dust, dusty-rose H-II
        const coreStrength = bulgeCore * 1.55 + barGlow * 0.78 + bulgeMid * 0.55;
        R += coreStrength * 1.0;
        G += coreStrength * 0.82;
        B += coreStrength * 0.50;

        // Inner warm amber arms fading into young sapphire-white outer arms
        const blueShift = smoothstep(0.20, 0.68, r);
        const armR = (1.0 - blueShift) * 0.96 + blueShift * 0.52;
        const armG = (1.0 - blueShift) * 0.76 + blueShift * 0.68;
        const armB = (1.0 - blueShift) * 0.52 + blueShift * 1.05;

        const armLight = armGlow * 0.95 + discBase * 0.48;
        R += armLight * armR;
        G += armLight * armG;
        B += armLight * armB;

        // Delicate dusty-rose H-II regions
        R += hiiKnot * 1.15;
        G += hiiKnot * 0.36;
        B += hiiKnot * 0.62;

        // Apply rich dust absorption with slight warm reddening along edges
        const dustWarm = clamp01(dustLane * 0.5) * 0.16;
        R = R * dustFactor + dustWarm * discBase * 0.65;
        G = G * dustFactor + dustWarm * discBase * 0.28;
        B = B * dustFactor;

        // Pure white hot galactic nucleus center
        const nucleus = Math.exp(-r * r * 140.0);
        R += nucleus * 0.95;
        G += nucleus * 0.90;
        B += nucleus * 0.72;
      } else if (mode === 1) {
        // INFRARED: Dust glows warm fiery copper/amber, piercing the core
        const heat = bulgeCore * 1.65 + barGlow * 0.95 + bulgeMid * 0.65 + armGlow * 0.92 + discBase * 0.55 + dustLane * 0.52;
        R = heat * 1.15;
        G = heat * 0.62 + bulgeCore * 0.42;
        B = heat * 0.18 + bulgeCore * 0.25;
      } else {
        // RADIO: Synchrotron electric cyan-blue outer arms + bright magenta/violet core
        const radioCore = bulgeCore * 1.5 + barGlow * 0.8 + bulgeMid * 0.5;
        R = radioCore * 0.95 + hiiKnot * 1.2 + armGlow * 0.24;
        G = radioCore * 0.28 + armGlow * 0.78 + discBase * 0.34;
        B = radioCore * 1.15 + armGlow * 1.18 + discBase * 0.58;
      }

      const lum = Math.max(R, G, B);
      const alpha = clamp01((lum * 1.15 + bulgeCore * 0.6) * outerFade);

      // Soft photographic roll-off
      const tone = (v: number) => Math.min(255, Math.max(0, Math.round(Math.pow(clamp01(v / (1.0 + v * 0.35)), 0.92) * 255)));

      const idx = (py * size + px) * 4;
      data[idx] = tone(R);
      data[idx + 1] = tone(G);
      data[idx + 2] = tone(B);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Sprinkle crisp high-contrast pinpoint spark stars directly onto the disc texture for photographic texture
  const rng = mulberry32(mode === 0 ? 777 : mode === 1 ? 888 : 999);
  const starTotal = Math.round(size * 6.5);
  for (let i = 0; i < starTotal; i += 1) {
    const arm = ARM_CONFIG[Math.floor(rng() * ARM_CONFIG.length)];
    const t = Math.pow(rng(), 0.78);
    const r = 0.04 + t * 0.86;
    const jitter = (rng() + rng() - 1.0) * (0.28 + t * 0.32);
    const theta = rng() < 0.72
      ? arm.phase + arm.tightness * Math.log(r + 0.065) + jitter
      : rng() * Math.PI * 2;
    const sx = half + r * half * Math.cos(theta);
    const sy = half + r * half * Math.sin(theta);
    const rad = rng() < 0.04 ? 1.5 + rng() * 1.4 : 0.45 + rng() * 0.95;

    let color = "255,244,220";
    if (mode === 0) {
      const cRoll = rng();
      color = r < 0.28 || cRoll < 0.35
        ? "255,222,168"
        : cRoll < 0.78
          ? "198,224,255"
          : cRoll < 0.92
            ? "255,255,255"
            : "255,152,190";
    } else if (mode === 1) {
      color = rng() < 0.5 ? "255,190,120" : "255,235,190";
    } else {
      color = rng() < 0.6 ? "100,225,255" : "225,110,255";
    }

    ctx.fillStyle = `rgba(${color}, ${0.35 + rng() * 0.65})`;
    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas;
}

function createSoftCloudSprite(size: number, innerRgba: string, midRgba: string, seed: number): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(size, size);
  const half = size * 0.5;
  const rng = mulberry32(seed);

  for (let i = 0; i < 18; i += 1) {
    const ox = half + (rng() - 0.5) * size * 0.36;
    const oy = half + (rng() - 0.5) * size * 0.36;
    const rad = size * (0.16 + rng() * 0.26);
    const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.5, midRgba);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ox, oy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarSpriteTexture(): THREE.CanvasTexture {
  const size = 64;
  const { canvas, ctx } = createCanvas(size, size);
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  g.addColorStop(0.10, "rgba(255, 252, 245, 0.95)");
  g.addColorStop(0.24, "rgba(210, 226, 255, 0.16)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCoronaSpriteTexture(): THREE.CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvas(size, size);
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, half * 0.10, half, half, half);
  g.addColorStop(0.0, "rgba(255, 248, 224, 1.0)");
  g.addColorStop(0.16, "rgba(255, 214, 128, 0.85)");
  g.addColorStop(0.34, "rgba(255, 166, 62, 0.34)");
  g.addColorStop(0.62, "rgba(255, 118, 28, 0.09)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Subtle radial streamer rays matching Reference Image 4
  const rng = mulberry32(404);
  ctx.save();
  ctx.translate(half, half);
  for (let i = 0; i < 64; i += 1) {
    const a = (i / 64) * Math.PI * 2 + (rng() - 0.5) * 0.06;
    const len = half * (0.58 + rng() * 0.38);
    ctx.rotate(a);
    const rg = ctx.createLinearGradient(0, 0, len, 0);
    rg.addColorStop(0, "rgba(255, 232, 168, 0.06)");
    rg.addColorStop(0.5, "rgba(255, 180, 90, 0.025)");
    rg.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(-a);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function generateGalaxyTextureSet(): GalaxyTextureSet {
  // High-definition 1024px spiral disc so zoomed Milky Way & horizon bands stay tack-sharp
  const visCanvas = generateGalaxySpiralCanvas(1024, 0);
  const irCanvas = generateGalaxySpiralCanvas(512, 1);
  const radioCanvas = generateGalaxySpiralCanvas(512, 2);

  const visible = new THREE.CanvasTexture(visCanvas);
  visible.colorSpace = THREE.SRGBColorSpace;
  visible.anisotropy = 16;
  visible.minFilter = THREE.LinearMipmapLinearFilter;

  const infrared = new THREE.CanvasTexture(irCanvas);
  infrared.colorSpace = THREE.SRGBColorSpace;
  infrared.anisotropy = 16;
  infrared.minFilter = THREE.LinearMipmapLinearFilter;

  const radio = new THREE.CanvasTexture(radioCanvas);
  radio.colorSpace = THREE.SRGBColorSpace;
  radio.anisotropy = 16;
  radio.minFilter = THREE.LinearMipmapLinearFilter;

  // Radar canvas copy cropped tightly around the lush spiral galaxy
  const { canvas: radarCanvas, ctx: rCtx } = createCanvas(340, 340);
  rCtx.fillStyle = "#03060e";
  rCtx.fillRect(0, 0, 340, 340);
  rCtx.drawImage(visCanvas, -14, -14, 368, 368);

  const dustPuff = createSoftCloudSprite(256, "rgba(18, 11, 14, 0.16)", "rgba(12, 8, 16, 0.06)", 1301);
  const hiiPuff = createSoftCloudSprite(192, "rgba(235, 112, 152, 0.14)", "rgba(180, 68, 118, 0.04)", 1701);

  return {
    visible,
    infrared,
    radio,
    radarCanvas,
    dustPuff,
    hiiPuff,
    starSprite: createStarSpriteTexture(),
    coronaSprite: createCoronaSpriteTexture()
  };
}
