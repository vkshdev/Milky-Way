import * as THREE from "three";
import { clamp01, fbmSphere, mix, mixRgb, mulberry32, ridgedSphere, smoothstep } from "./noise.ts";

export interface EarthTextureBundle {
  albedo: THREE.CanvasTexture;
  clouds: THREE.CanvasTexture;
  nightLights: THREE.CanvasTexture;
  specular: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

export interface PlanetTextureBundle {
  albedo: THREE.CanvasTexture;
  bump?: THREE.CanvasTexture;
}

// Accurate simplified world continent polygons in [lon, lat] degrees so Earth closely matches Reference Image 3
const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [[-168, 65], [-162, 71], [-140, 70], [-125, 70], [-108, 68], [-94, 62], [-80, 62], [-64, 58], [-55, 50], [-65, 44], [-74, 40], [-76, 34], [-81, 25], [-84, 29], [-90, 29], [-96, 28], [-97, 22], [-91, 18], [-87, 21], [-83, 15], [-80, 9], [-83, 8], [-87, 13], [-95, 16], [-105, 19], [-110, 24], [-115, 31], [-121, 35], [-125, 42], [-125, 50], [-134, 56], [-142, 60], [-154, 58], [-162, 56], [-166, 61]],
  // Greenland
  [[-52, 60], [-42, 61], [-30, 68], [-20, 75], [-24, 82], [-44, 83], [-60, 80], [-70, 76], [-56, 70]],
  // Cuba & Caribbean
  [[-84, 22], [-79, 23], [-74, 20], [-78, 20], [-83, 21]],
  // South America
  [[-80, 9], [-76, 11], [-68, 11], [-61, 9], [-51, 3], [-46, -1], [-39, -3], [-35, -6], [-37, -12], [-40, -19], [-44, -23], [-49, -27], [-54, -34], [-59, -39], [-64, -42], [-66, -48], [-68, -55], [-74, -53], [-74, -42], [-71, -32], [-71, -20], [-76, -14], [-81, -6], [-80, 1]],
  // Europe
  [[-9, 37], [-9, 43], [-2, 44], [-4, 48], [2, 51], [8, 54], [10, 57], [5, 61], [12, 65], [20, 70], [32, 70], [42, 66], [42, 46], [30, 46], [24, 42], [22, 37], [16, 40], [12, 44], [6, 43], [1, 41], [-5, 36]],
  // UK & Ireland
  [[-6, 50], [-5, 55], [-3, 58], [0, 58], [2, 53], [1, 51]],
  // Africa
  [[-17, 15], [-16, 22], [-10, 30], [-5, 35], [5, 37], [11, 36], [15, 32], [24, 32], [32, 31], [35, 25], [40, 16], [44, 12], [51, 11], [47, 3], [41, -3], [40, -12], [35, -20], [33, -27], [28, -33], [18, -34], [15, -26], [12, -16], [11, -7], [8, 4], [2, 6], [-7, 5], [-13, 9]],
  // Madagascar
  [[44, -25], [48, -24], [50, -14], [48, -13], [44, -18]],
  // Asia + Middle East + India
  [[32, 31], [36, 36], [28, 40], [42, 46], [42, 66], [60, 70], [88, 73], [118, 73], [146, 71], [176, 66], [166, 58], [152, 56], [141, 50], [132, 42], [126, 36], [121, 38], [122, 31], [118, 24], [110, 20], [104, 10], [101, 2], [99, 10], [93, 21], [86, 21], [80, 12], [77, 8], [72, 16], [68, 24], [60, 25], [56, 26], [59, 22], [50, 15], [44, 12], [39, 20]],
  // Japan
  [[130, 31], [135, 34], [140, 36], [143, 41], [145, 44], [141, 45], [138, 39], [134, 35]],
  // Indonesia / Borneo / New Guinea
  [[96, 5], [106, -6], [115, -8], [112, -5], [102, 1]],
  [[109, 1], [116, 6], [119, 1], [115, -4], [110, -2]],
  [[132, -2], [142, -3], [150, -10], [140, -9], [133, -5]],
  // Australia
  [[114, -22], [122, -16], [132, -12], [142, -12], [148, -18], [153, -27], [150, -37], [141, -38], [132, -32], [122, -34], [115, -34], [114, -28]],
  // Antarctica
  [[-180, -72], [-140, -73], [-100, -72], [-62, -64], [-40, -72], [0, -70], [40, -68], [80, -67], [120, -66], [160, -70], [180, -72], [180, -90], [-180, -90]]
];

// Real major city-light hubs [lon, lat, intensity, spreadDeg] for night-side Earth glow
const CITY_HUBS: Array<[number, number, number, number]> = [
  // North America
  [-74.0, 40.7, 1.0, 4.5], [-71.0, 42.3, 0.8, 3.0], [-77.0, 38.9, 0.9, 3.5],
  [-87.6, 41.9, 0.95, 4.2], [-83.0, 42.3, 0.8, 3.2], [-84.4, 33.8, 0.8, 3.2],
  [-80.2, 25.8, 0.85, 2.8], [-95.4, 29.8, 0.9, 3.8], [-96.8, 32.8, 0.9, 3.8],
  [-118.2, 34.0, 1.0, 4.0], [-122.4, 37.8, 0.85, 3.0], [-122.3, 47.6, 0.7, 2.6],
  [-112.1, 33.4, 0.75, 2.8], [-104.9, 39.7, 0.7, 2.6], [-79.4, 43.7, 0.8, 3.2],
  [-99.1, 19.4, 0.95, 3.5], [-75.6, 45.4, 0.65, 2.6],
  // South America
  [-46.6, -23.5, 0.95, 3.8], [-43.2, -22.9, 0.85, 3.0], [-58.4, -34.6, 0.9, 3.5],
  [-70.6, -33.4, 0.7, 2.6], [-77.0, -12.0, 0.7, 2.4], [-74.1, 4.6, 0.72, 2.5],
  [-66.9, 10.5, 0.7, 2.4], [-38.5, -3.7, 0.72, 2.5], [-47.9, -15.8, 0.65, 2.4],
  [-34.9, -8.1, 0.68, 2.5], [-51.2, -30.0, 0.65, 2.6], [-60.0, -3.1, 0.45, 2.0],
  // Europe
  [-0.1, 51.5, 1.0, 3.8], [2.3, 48.9, 1.0, 4.2], [4.9, 52.4, 0.9, 3.2],
  [8.7, 50.1, 0.95, 4.0], [13.4, 52.5, 0.9, 3.5], [12.5, 41.9, 0.92, 3.5],
  [9.2, 45.5, 0.9, 3.5], [-3.7, 40.4, 0.88, 3.2], [-9.1, 38.7, 0.72, 2.4],
  [37.6, 55.8, 0.95, 4.2], [29.0, 41.0, 0.85, 3.0], [23.7, 38.0, 0.72, 2.4],
  // Africa & Middle East
  [31.2, 30.0, 1.0, 3.5], [3.4, 6.5, 0.8, 2.6], [28.0, -26.2, 0.78, 2.8],
  [46.7, 24.7, 0.8, 3.0], [55.3, 25.2, 0.85, 2.8], [35.9, 31.9, 0.72, 2.4],
  // India & East Asia
  [72.9, 19.1, 1.0, 4.2], [77.2, 28.6, 1.0, 4.6], [88.4, 22.6, 0.92, 3.8],
  [80.2, 13.1, 0.85, 3.2], [116.4, 39.9, 1.0, 4.8], [121.5, 31.2, 1.0, 4.8],
  [114.2, 22.3, 1.0, 4.0], [139.7, 35.7, 1.0, 3.8], [127.0, 37.6, 0.95, 3.0],
  [106.8, -6.2, 0.85, 3.2], [103.8, 1.35, 0.8, 2.4], [100.5, 13.7, 0.82, 2.8],
  // Australia
  [151.2, -33.9, 0.82, 2.8], [145.0, -37.8, 0.78, 2.6], [115.9, -31.9, 0.6, 2.0]
];

function pointInPolygon(lon: number, lat: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-10) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return { canvas, ctx };
}

function lonLatToUnit(u: number, v: number): [number, number, number] {
  const phi = u * Math.PI * 2.0 - Math.PI;
  const theta = v * Math.PI;
  const sinT = Math.sin(theta);
  return [sinT * Math.cos(phi), Math.cos(theta), sinT * Math.sin(phi)];
}

export function generateEarthTextures(): EarthTextureBundle {
  const W = 1024;
  const H = 512;

  const { canvas: albedoC, ctx: albedoCtx } = createCanvas(W, H);
  const { canvas: specC, ctx: specCtx } = createCanvas(W, H);
  const { canvas: bumpC, ctx: bumpCtx } = createCanvas(W, H);
  const { canvas: nightC, ctx: nightCtx } = createCanvas(W, H);
  const { canvas: cloudC, ctx: cloudCtx } = createCanvas(W, H);

  // Rasterize world mask quickly via Canvas2D polygon fill + soften coastlines
  const { canvas: maskC, ctx: maskCtx } = createCanvas(W, H);
  maskCtx.fillStyle = "#000000";
  maskCtx.fillRect(0, 0, W, H);
  maskCtx.fillStyle = "#ffffff";
  for (const poly of CONTINENT_POLYGONS) {
    maskCtx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const px = ((lon + 180) / 360) * W;
      const py = ((90 - lat) / 180) * H;
      if (idx === 0) maskCtx.moveTo(px, py);
      else maskCtx.lineTo(px, py);
    });
    maskCtx.closePath();
    maskCtx.fill();
  }
  // Blur mask slightly for organic continental shelves + FBM fractal coastline carving
  const { canvas: blurMaskC, ctx: blurMaskCtx } = createCanvas(W, H);
  blurMaskCtx.filter = "blur(6px)";
  blurMaskCtx.drawImage(maskC, 0, 0);
  blurMaskCtx.filter = "none";
  const maskPixels = blurMaskCtx.getImageData(0, 0, W, H).data;

  const albedoImg = albedoCtx.createImageData(W, H);
  const specImg = specCtx.createImageData(W, H);
  const bumpImg = bumpCtx.createImageData(W, H);
  const cloudImg = cloudCtx.createImageData(W, H);

  for (let y = 0; y < H; y += 1) {
    const v = y / (H - 1);
    const lat = 90 - v * 180;
    const absLat = Math.abs(lat);
    for (let x = 0; x < W; x += 1) {
      const u = x / W;
      const lon = u * 360 - 180;
      const [nx, ny, nz] = lonLatToUnit(u, v);

      const idx = (y * W + x) * 4;
      const baseMask = maskPixels[idx] / 255;

      const coastNoise = fbmSphere(nx, ny, nz, 8.5, 3, 107) - 0.5;
      const detail = fbmSphere(nx, ny, nz, 16.0, 2, 223);
      const ridge = ridgedSphere(nx, ny, nz, 11.0, 2, 331);
      const landVal = baseMask + coastNoise * 0.42;
      const isLand = landVal > 0.48;

      let rgb: [number, number, number];
      let specVal = 0;
      let bumpVal = 128;

      if (!isLand) {
        // Bathymetric ocean with glowing shallow coastal turquoise shelves
        const shelf = smoothstep(0.24, 0.48, landVal);
        const deepOcean: [number, number, number] = [6, 26, 68];
        const midOcean: [number, number, number] = [14, 52, 114];
        const shallowShelf: [number, number, number] = [26, 102, 146];
        const oceanVar = fbmSphere(nx, ny, nz, 5.5, 3, 419);
        rgb = mixRgb(deepOcean, midOcean, smoothstep(0.25, 0.78, oceanVar));
        rgb = mixRgb(rgb, shallowShelf, shelf * 0.85);
        // Sea ice near poles
        const ice = smoothstep(74, 83, absLat + coastNoise * 6);
        rgb = mixRgb(rgb, [215, 228, 240], ice * 0.88);
        specVal = Math.round(mix(215, 30, ice));
        bumpVal = 112;
      } else {
        const elev = clamp01((landVal - 0.48) * 1.9 + ridge * 0.48 + (detail - 0.5) * 0.25);
        const moisture = fbmSphere(nx, ny, nz, 4.2, 3, 557);

        // Biome selection
        const forest: [number, number, number] = [34, 88, 44];
        const lushRainforest: [number, number, number] = [24, 72, 36];
        const steppe: [number, number, number] = [108, 122, 68];
        const desert: [number, number, number] = [184, 152, 104];
        const mountain: [number, number, number] = [118, 104, 90];
        const snow: [number, number, number] = [232, 238, 246];

        // Sahara / Arabian / Outback / SW US desert belt
        const desertBelt = smoothstep(14, 24, absLat) * (1 - smoothstep(32, 42, absLat));
        const saharaBoost = lon > -15 && lon < 60 && lat > 12 && lat < 33 ? 0.55 : 0;
        const outbackBoost = lon > 116 && lon < 146 && lat < -18 && lat > -32 ? 0.48 : 0;
        const andesBoost = lon > -78 && lon < -66 && lat < 5 && lat > -50 ? 0.42 : 0;
        const arid = clamp01(desertBelt * (1 - moisture * 0.85) + saharaBoost + outbackBoost - 0.12);

        rgb = mixRgb(lushRainforest, forest, smoothstep(0.05, 0.45, absLat / 60));
        rgb = mixRgb(rgb, steppe, smoothstep(0.42, 0.72, moisture));
        rgb = mixRgb(rgb, desert, arid);

        // High mountain ridges & snow caps
        const mtnMask = smoothstep(0.56, 0.82, elev + andesBoost * 0.4);
        rgb = mixRgb(rgb, mountain, mtnMask * 0.85);
        const snowMask = clamp01(
          smoothstep(63, 74, absLat + coastNoise * 8) +
          smoothstep(0.84, 0.96, elev + andesBoost * 0.25)
        );
        rgb = mixRgb(rgb, snow, snowMask);

        specVal = Math.round(mix(20, 48, snowMask));
        bumpVal = Math.round(clamp01(0.5 + elev * 0.48) * 255);
      }

      albedoImg.data[idx] = Math.round(rgb[0]);
      albedoImg.data[idx + 1] = Math.round(rgb[1]);
      albedoImg.data[idx + 2] = Math.round(rgb[2]);
      albedoImg.data[idx + 3] = 255;

      specImg.data[idx] = specVal;
      specImg.data[idx + 1] = specVal;
      specImg.data[idx + 2] = specVal;
      specImg.data[idx + 3] = 255;

      bumpImg.data[idx] = bumpVal;
      bumpImg.data[idx + 1] = bumpVal;
      bumpImg.data[idx + 2] = bumpVal;
      bumpImg.data[idx + 3] = 255;

      // Swirling planetary clouds (domain-warped FBM with jet-stream latitude bias)
      const swx = fbmSphere(nx, ny, nz, 3.2, 2, 701) - 0.5;
      const swz = fbmSphere(nx + 4.1, ny - 2.3, nz + 1.4, 3.2, 2, 733) - 0.5;
      const c1 = fbmSphere(nx + swx * 0.58, ny * 1.38 + Math.sin(lon * 0.08) * 0.06, nz + swz * 0.58, 4.6, 3, 811);
      const c2 = fbmSphere(nx * 2.1 + swz * 0.3, ny * 2.3, nz * 2.1 - swx * 0.3, 6.2, 2, 887);
      const bandBias = 0.06 * Math.cos(lat * 0.09);
      const cloudAlpha = smoothstep(0.49, 0.78, c1 * 0.76 + c2 * 0.24 + bandBias);

      cloudImg.data[idx] = 248;
      cloudImg.data[idx + 1] = 250;
      cloudImg.data[idx + 2] = 255;
      cloudImg.data[idx + 3] = Math.round(cloudAlpha * 238);
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  specCtx.putImageData(specImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  cloudCtx.putImageData(cloudImg, 0, 0);

  // Night-side city lights painted sharply on dark background along coastlines & hubs
  nightCtx.fillStyle = "#000000";
  nightCtx.fillRect(0, 0, W, H);
  const rng = mulberry32(2026);
  for (const [lon, lat, intensity, spread] of CITY_HUBS) {
    const cx = ((lon + 180) / 360) * W;
    const cy = ((90 - lat) / 180) * H;

    // Warm city bloom halo
    const rad = spread * 4.5;
    const g = nightCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, `rgba(255, 214, 128, ${0.85 * intensity})`);
    g.addColorStop(0.35, `rgba(255, 168, 72, ${0.32 * intensity})`);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    nightCtx.fillStyle = g;
    nightCtx.beginPath();
    nightCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    nightCtx.fill();

    // Fine satellite-view glittering sparks radiating outward (only on land!)
    const sparkCount = Math.round(48 * intensity);
    for (let s = 0; s < sparkCount; s += 1) {
      const a = rng() * Math.PI * 2;
      const d = Math.pow(rng(), 1.6) * spread;
      const slon = lon + Math.cos(a) * d * 1.4;
      const slat = lat + Math.sin(a) * d;
      if (CONTINENT_POLYGONS.some((poly) => pointInPolygon(slon, slat, poly))) {
        const sx = ((slon + 180) / 360) * W;
        const sy = ((90 - slat) / 180) * H;
        nightCtx.fillStyle = `rgba(255, ${190 + Math.round(rng() * 55)}, ${95 + Math.round(rng() * 80)}, ${0.55 + rng() * 0.45})`;
        nightCtx.fillRect(sx, sy, rng() < 0.25 ? 2 : 1, rng() < 0.25 ? 2 : 1);
      }
    }
  }

  // Subtle continental highway connectors in Americas / Europe / East Asia
  const corridors: Array<[[number, number], [number, number]]> = [
    [[-74, 40.7], [-87.6, 41.9]], [[-87.6, 41.9], [-96.8, 32.8]],
    [[-96.8, 32.8], [-118.2, 34.0]], [[-118.2, 34.0], [-122.4, 37.8]],
    [[-74, 40.7], [-80.2, 25.8]], [[-46.6, -23.5], [-43.2, -22.9]],
    [[-46.6, -23.5], [-58.4, -34.6]], [[2.3, 48.9], [8.7, 50.1]],
    [[8.7, 50.1], [12.5, 41.9]], [[116.4, 39.9], [121.5, 31.2]],
    [[121.5, 31.2], [114.2, 22.3]], [[77.2, 28.6], [72.9, 19.1]],
    [[77.2, 28.6], [88.4, 22.6]]
  ];
  nightCtx.strokeStyle = "rgba(255, 192, 98, 0.35)";
  nightCtx.lineWidth = 1.0;
  for (const [[lon1, lat1], [lon2, lat2]] of corridors) {
    nightCtx.beginPath();
    nightCtx.moveTo(((lon1 + 180) / 360) * W, ((90 - lat1) / 180) * H);
    nightCtx.lineTo(((lon2 + 180) / 360) * W, ((90 - lat2) / 180) * H);
    nightCtx.stroke();
  }

  const makeTex = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 16;
    return tex;
  };

  return {
    albedo: makeTex(albedoC, true),
    clouds: makeTex(cloudC, true),
    nightLights: makeTex(nightC, true),
    specular: makeTex(specC, false),
    bump: makeTex(bumpC, false)
  };
}

function generateCrateredWorld(
  baseRgb: [number, number, number],
  darkRgb: [number, number, number],
  highRgb: [number, number, number],
  seed: number,
  options: { polarCaps?: boolean; vallesMarineris?: boolean; craterCount?: number } = {}
): PlanetTextureBundle {
  const W = 512;
  const H = 256;
  const { canvas: aC, ctx: aCtx } = createCanvas(W, H);
  const { canvas: bC, ctx: bCtx } = createCanvas(W, H);
  const aImg = aCtx.createImageData(W, H);
  const bImg = bCtx.createImageData(W, H);

  for (let y = 0; y < H; y += 1) {
    const v = y / (H - 1);
    const lat = 90 - v * 180;
    const absLat = Math.abs(lat);
    for (let x = 0; x < W; x += 1) {
      const u = x / W;
      const lon = u * 360 - 180;
      const [nx, ny, nz] = lonLatToUnit(u, v);

      const macro = fbmSphere(nx, ny, nz, 2.8, 4, seed);
      const micro = fbmSphere(nx, ny, nz, 12.0, 3, seed + 53);
      const ridge = ridgedSphere(nx, ny, nz, 6.2, 3, seed + 97);

      let rgb = mixRgb(darkRgb, baseRgb, smoothstep(0.32, 0.62, macro));
      rgb = mixRgb(rgb, highRgb, smoothstep(0.56, 0.86, ridge * 0.6 + micro * 0.5));

      let height = macro * 0.5 + micro * 0.25 + ridge * 0.25;

      if (options.vallesMarineris) {
        const canyon = Math.exp(-(((lat + 13) / 3.8) ** 2)) * smoothstep(-95, -80, lon) * (1 - smoothstep(-45, -30, lon));
        rgb = mixRgb(rgb, [68, 30, 20], canyon * 0.65);
        height -= canyon * 0.35;
      }

      if (options.polarCaps) {
        const cap = smoothstep(74, 83, absLat + (macro - 0.5) * 14);
        rgb = mixRgb(rgb, [238, 232, 226], cap * 0.92);
      }

      const idx = (y * W + x) * 4;
      aImg.data[idx] = Math.round(rgb[0]);
      aImg.data[idx + 1] = Math.round(rgb[1]);
      aImg.data[idx + 2] = Math.round(rgb[2]);
      aImg.data[idx + 3] = 255;

      const bv = Math.round(clamp01(height) * 255);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Crisp overlapping impact craters
  const rng = mulberry32(seed + 401);
  const count = options.craterCount ?? 150;
  for (let i = 0; i < count; i += 1) {
    const cx = rng() * W;
    const cy = 18 + rng() * (H - 36);
    const rad = rng() < 0.08 ? 9 + rng() * 14 : 2 + rng() * 7;

    aCtx.fillStyle = `rgba(0, 0, 0, ${0.14 + rng() * 0.2})`;
    aCtx.beginPath();
    aCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    aCtx.fill();

    aCtx.strokeStyle = `rgba(255, 250, 240, ${0.10 + rng() * 0.16})`;
    aCtx.lineWidth = Math.max(0.6, rad * 0.14);
    aCtx.beginPath();
    aCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    aCtx.stroke();

    bCtx.strokeStyle = "rgba(255,255,255,0.4)";
    bCtx.lineWidth = Math.max(0.8, rad * 0.16);
    bCtx.beginPath();
    bCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    bCtx.stroke();

    bCtx.fillStyle = "rgba(0,0,0,0.42)";
    bCtx.beginPath();
    bCtx.arc(cx, cy, rad * 0.78, 0, Math.PI * 2);
    bCtx.fill();
  }

  const albedo = new THREE.CanvasTexture(aC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.anisotropy = 8;

  const bump = new THREE.CanvasTexture(bC);
  bump.wrapS = THREE.RepeatWrapping;
  bump.anisotropy = 4;

  return { albedo, bump };
}

function generateGasGiantTexture(
  palette: Array<[number, number, number]>,
  bandFreq: number,
  turbulence: number,
  seed: number,
  options: { redSpot?: boolean; swirlStreaks?: boolean; hd?: boolean } = {}
): PlanetTextureBundle {
  const W = options.hd ? 1024 : 512;
  const H = options.hd ? 512 : 256;
  const { canvas, ctx } = createCanvas(W, H);
  const img = ctx.createImageData(W, H);

  for (let y = 0; y < H; y += 1) {
    const v = y / (H - 1);
    const lat = v * Math.PI - Math.PI * 0.5;
    for (let x = 0; x < W; x += 1) {
      const u = x / W;
      const [nx, ny, nz] = lonLatToUnit(u, v);

      const warp = fbmSphere(nx, ny * 2.2, nz, 4.2, 3, seed) - 0.5;
      const fine = fbmSphere(nx * 2.5 + warp * 0.5, ny * 8.0, nz * 2.5, 5.2, 2, seed + 83) - 0.5;

      const warpedY = ny + warp * turbulence + fine * turbulence * 0.35;
      const bandT = (Math.sin(warpedY * bandFreq * Math.PI) * 0.5 + 0.5) * 0.65 +
        (Math.cos(warpedY * bandFreq * 2.15 * Math.PI + warp * 2.2) * 0.5 + 0.5) * 0.35;

      const fIdx = clamp01(bandT) * (palette.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(palette.length - 1, i0 + 1);
      let rgb = mixRgb(palette[i0], palette[i1], fIdx - i0);

      // Subtle polar darkening
      const polar = smoothstep(0.65, 1.0, Math.abs(Math.sin(lat)));
      rgb = mixRgb(rgb, [rgb[0] * 0.62, rgb[1] * 0.64, rgb[2] * 0.68], polar * 0.62);

      // Jupiter Great Red Spot
      if (options.redSpot) {
        const dx = ((u - 0.38 + 1.5) % 1.0 - 0.5) / 0.052;
        const dy = (v - 0.63) / 0.044;
        const d2 = dx * dx + dy * dy;
        if (d2 < 2.2) {
          const spot = Math.exp(-d2 * 1.15);
          const swirlRing = Math.sin(Math.sqrt(d2) * 7.5 + fine * 3.0) * 0.5 + 0.5;
          const grsColor = mixRgb([178, 72, 42], [224, 128, 86], swirlRing);
          rgb = mixRgb(rgb, grsColor, spot * 0.92);
        }
      }

      // Neptune bright white methane cirrus streaks
      if (options.swirlStreaks) {
        const streak = smoothstep(0.68, 0.86, fbmSphere(nx * 1.2, ny * 9.5, nz * 1.2, 3.8, 3, seed + 193));
        rgb = mixRgb(rgb, [210, 232, 255], streak * 0.42);
      }

      const idx = (y * W + x) * 4;
      img.data[idx] = Math.round(clamp01(rgb[0] / 255) * 255);
      img.data[idx + 1] = Math.round(clamp01(rgb[1] / 255) * 255);
      img.data[idx + 2] = Math.round(clamp01(rgb[2] / 255) * 255);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  const albedo = new THREE.CanvasTexture(canvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.anisotropy = 8;

  return { albedo };
}

export function generateAllPlanetTextures(): {
  earth: EarthTextureBundle;
  moon: PlanetTextureBundle;
  mercury: PlanetTextureBundle;
  venus: PlanetTextureBundle;
  mars: PlanetTextureBundle;
  jupiter: PlanetTextureBundle;
  saturn: PlanetTextureBundle;
  uranus: PlanetTextureBundle;
  neptune: PlanetTextureBundle;
} {
  return {
    earth: generateEarthTextures(),
    moon: generateCrateredWorld([178, 180, 184], [96, 98, 104], [222, 224, 228], 31, { craterCount: 220 }),
    mercury: generateCrateredWorld([142, 134, 128], [86, 80, 76], [190, 180, 172], 19, { craterCount: 200 }),
    venus: generateGasGiantTexture(
      [[166, 118, 72], [208, 166, 114], [234, 206, 162], [186, 140, 88]],
      4.5,
      0.28,
      67
    ),
    mars: generateCrateredWorld([178, 86, 52], [108, 46, 30], [218, 136, 92], 53, {
      polarCaps: true,
      vallesMarineris: true,
      craterCount: 110
    }),
    jupiter: generateGasGiantTexture(
      [[128, 84, 58], [214, 182, 142], [188, 122, 74], [240, 226, 204], [156, 98, 66], [226, 202, 170]],
      7.2,
      0.085,
      109,
      { redSpot: true, hd: true }
    ),
    saturn: generateGasGiantTexture(
      [[172, 142, 102], [228, 204, 162], [198, 172, 130], [246, 232, 198], [184, 158, 118]],
      6.2,
      0.032,
      137,
      { hd: true }
    ),
    uranus: generateGasGiantTexture(
      [[98, 188, 212], [138, 216, 234], [174, 236, 246]],
      2.6,
      0.025,
      163
    ),
    neptune: generateGasGiantTexture(
      [[22, 54, 158], [40, 86, 208], [72, 126, 240], [32, 68, 186]],
      4.4,
      0.068,
      199,
      { swirlStreaks: true }
    )
  };
}
