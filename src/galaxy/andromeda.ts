import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "../planets/noise.ts";
import type { PerformanceTier } from "../performance/performance-manager.ts";
import { createSagittariusACore } from "../shaders/black-hole-shader.ts";

export interface AndromedaInstance {
  group: THREE.Group;
  worldPosition: THREE.Vector3;
  cameraPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  coreCameraPosition: THREE.Vector3;
  coreTargetPosition: THREE.Vector3;
  coreHitTarget: THREE.Mesh;
  update: (elapsed: number, cameraPosition: THREE.Vector3, active: boolean, coreInFrustum?: boolean) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
  setTier: (tier: PerformanceTier) => void;
}

// True Galactic direction of Andromeda (M31): l = 121.2 deg, b = -21.6 deg
// Matches galaxy-math.ts where Sgr A* lies along -Z from Sol.
function getAndromedaDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(121.2);
  const b = THREE.MathUtils.degToRad(-21.6);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

/**
 * Generates high-contrast procedural Andromeda (M31) spiral disc textures:
 * - VIS (0): creamy ivory-gold elliptical core, deep chocolate-brown dust silhouettes,
 *            crisp icy sapphire-blue outer arms dotted with rose-pink H-II knots.
 * - IR  (1): JWST/Spitzer thermal copper, amber & rust concentric dust rings wrapping
 *            sharply around a cool pale slate-blue core of older hot stars.
 * - RADIO (2): polarized synchrotron indigo core with electric cyan-blue arms.
 */
function generateAndromedaDiscTexture(size: number, mode: 0 | 1 | 2): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      if (r >= 0.99) continue;

      const theta = Math.atan2(ny, nx);
      const warpX = fbm2D(nx * 4.4 + 1.8, ny * 4.4 - 2.6, 4, 551) - 0.5;
      const warpY = fbm2D(nx * 4.4 + 6.4, ny * 4.4 + 3.1, 4, 661) - 0.5;
      const wx = nx + warpX * 0.13;
      const wy = ny + warpY * 0.13;
      const fine = fbm2D(wx * 14.0, wy * 14.0, 4, 773);
      const micro = fbm2D(wx * 28.0 + 3.7, wy * 28.0 - 5.1, 3, 919);

      const core = Math.exp(-r * r * 34.0);
      const bulge = Math.exp(-r * r * 8.2) * 0.82;
      const innerDisk = Math.exp(-r * r * 3.6) * 0.44;

      // Tightly wound M31 logarithmic spiral + crisp concentric 10 kpc ring structure
      const logR = Math.log(Math.max(0.04, r) + 0.048);
      const spiralPhase = (theta - 3.95 * logR) * 2.0 + warpX * 1.9 + (fine - 0.5) * 0.55;
      const armRidge = Math.pow(Math.max(0, Math.cos(spiralPhase) * 0.5 + 0.5), 2.4);
      const secondaryArc = Math.pow(Math.max(0, Math.cos(spiralPhase + 1.65) * 0.5 + 0.5), 3.0) * 0.52;
      const ringWave = Math.sin(r * 26.0 + fine * 2.5 + warpX * 2.2) * 0.5 + 0.5;
      const armMask = smoothstep(0.07, 0.22, r) * (1.0 - smoothstep(0.62, 0.96, r));

      const arms = (armRidge * 0.62 + secondaryArc * 0.22 + ringWave * 0.34)
        * armMask
        * (0.48 + fine * 0.58 + micro * 0.24);

      // Rich chocolate-brown dust silhouettes carved along inner trailing arm edges
      const dustWave = Math.pow(Math.max(0, Math.sin(spiralPhase + 0.42)), 2.2);
      const dustFil = (0.42 + fine * 0.58) * (0.55 + micro * 0.65);
      const dustRingBand = Math.exp(-((r - 0.33) / 0.095) * ((r - 0.33) / 0.095)) * 0.55
        + Math.exp(-((r - 0.56) / 0.085) * ((r - 0.56) / 0.085)) * 0.42;
      const dustStrength = clamp01(
        (dustWave * 0.85 + dustRingBand * (0.4 + fine * 0.6))
        * dustFil
        * smoothstep(0.10, 0.26, r)
        * (1.0 - smoothstep(0.68, 0.96, r))
      );

      // Pink/magenta H-II star-forming knots perched along outer arm crests
      const h2Noise = fbm2D(wx * 22.0 - 4.2, wy * 22.0 + 7.9, 3, 1291);
      const h2Knots = smoothstep(0.64, 0.84, h2Noise)
        * smoothstep(0.32, 0.52, r)
        * (1.0 - smoothstep(0.70, 0.94, r))
        * smoothstep(0.22, 0.62, armRidge + ringWave * 0.45);

      const outerFade = 1.0 - smoothstep(0.64, 0.97, r);
      const disc = Math.exp(-r * 2.85) * (0.30 + fine * 0.24) * outerFade;

      let R = 0;
      let G = 0;
      let B = 0;
      let alpha = 0;

      if (mode === 0) {
        // VIS: creamy ivory-gold bulge + chocolate-brown dust lanes + sapphire-blue outer arms + pink H-II knots
        const cStr = core * 1.48 + bulge * 0.80 + innerDisk * 0.34;
        R = cStr * 1.02;
        G = cStr * 0.91;
        B = cStr * 0.74;

        const blueShift = smoothstep(0.28, 0.68, r);
        const aLight = arms * 0.98 + disc * 0.36;
        R += aLight * ((1 - blueShift) * 0.86 + blueShift * 0.44);
        G += aLight * ((1 - blueShift) * 0.76 + blueShift * 0.62);
        B += aLight * ((1 - blueShift) * 0.60 + blueShift * 1.04);

        // Luminous dusty-rose / magenta H-II star-forming regions
        R += h2Knots * 1.05;
        G += h2Knots * 0.30;
        B += h2Knots * 0.62;

        // Velvety dark chocolate-sepia dust absorption (works cleanly under NormalBlending!)
        const dMix = clamp01(dustStrength * 0.84);
        R = R * (1.0 - dMix) + 0.14 * dMix;
        G = G * (1.0 - dMix) + 0.08 * dMix;
        B = B * (1.0 - dMix) + 0.048 * dMix;

        const lum = Math.max(R, G, B);
        alpha = clamp01((lum * 0.96 + dMix * 0.52 + core * 0.45) * outerFade);
      } else if (mode === 1) {
        // IR (JWST / Spitzer): cool pale slate-blue core wrapped by molten copper, amber & rust thermal dust rings
        const coolCore = core * 1.25 + bulge * 0.76 + innerDisk * 0.24 * (1.0 - smoothstep(0.26, 0.52, r));
        const ring1 = Math.exp(-((r - 0.37) / 0.075) * ((r - 0.37) / 0.075));
        const ring2 = Math.exp(-((r - 0.58) / 0.095) * ((r - 0.58) / 0.095));
        const ring3 = Math.exp(-((r - 0.77) / 0.085) * ((r - 0.77) / 0.085)) * 0.65;
        const thermalRings = (ring1 * 0.78 + ring2 * 1.15 + ring3) * (0.36 + fine * 0.72 + micro * 0.34);
        const dustHeat = dustStrength * 1.08 + arms * 0.64 * smoothstep(0.24, 0.44, r) + thermalRings * 0.72;
        const knots = h2Knots * 1.15 + smoothstep(0.68, 0.88, micro) * (ring1 + ring2) * 0.65;

        // Cool icy slate-blue inner elliptical core
        R = coolCore * 0.62;
        G = coolCore * 0.76;
        B = coolCore * 0.96;

        // Fiery molten-copper, burnt-orange, rust & glowing amber dust rings wrapping the blue core
        const heatScale = clamp01(dustHeat * 0.72 + knots * 0.55);
        const ringR = dustHeat * 1.18 + knots * 1.05;
        const ringG = dustHeat * 0.44 + knots * 0.72;
        const ringB = dustHeat * 0.10 + knots * 0.24;

        // Let hot copper rings bite sharply over the outer edge of the cool blue bulge
        const ringWrap = smoothstep(0.24, 0.42, r) * clamp01(heatScale * 1.18);
        R = R * (1.0 - ringWrap * 0.72) + ringR * (0.35 + 0.65 * ringWrap);
        G = G * (1.0 - ringWrap * 0.72) + ringG * (0.35 + 0.65 * ringWrap);
        B = B * (1.0 - ringWrap * 0.78) + ringB * (0.35 + 0.65 * ringWrap);

        const lum = Math.max(R, G, B);
        alpha = clamp01((lum * 0.98 + coolCore * 0.48 + dustHeat * 0.44) * outerFade);
      } else {
        // RADIO: synchrotron cyan-blue arms & violet-magenta core
        const rCore = core * 1.15 + bulge * 0.62;
        const rArms = arms * 0.95 + disc * 0.36 + h2Knots * 0.55;
        R = rCore * 0.74 + rArms * 0.22;
        G = rCore * 0.34 + rArms * 0.80;
        B = rCore * 1.08 + rArms * 1.18;
        alpha = clamp01((Math.max(R, G, B) * 0.95 + rCore * 0.40) * outerFade);
      }

      const tone = (v: number) =>
        Math.min(255, Math.max(0, Math.round(Math.pow(clamp01(v / (1.0 + v * 0.36)), 0.90) * 255)));

      const i = (py * size + px) * 4;
      data[i] = tone(R);
      data[i + 1] = tone(G);
      data[i + 2] = tone(B);
      data[i + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/**
 * Generates the swirling dark espresso-sepia nuclear dust cavern & fiery inner tendrils
 * that cradle M31*'s black hole and its eccentric P1/P2 double nucleus (Prompt 3).
 */
function generateM31CoreDustTexture(size: number, mode: 0 | 1 | 2): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let py = 0; py < size; py += 1) {
    const ny = (py - half) / half;
    for (let px = 0; px < size; px += 1) {
      const nx = (px - half) / half;
      const r = Math.hypot(nx, ny);
      if (r >= 0.99 || r < 0.16) continue;

      const theta = Math.atan2(ny, nx);
      const wx = fbm2D(nx * 4.8 + 2.1, ny * 4.8 - 1.4, 4, 409) - 0.5;
      const wy = fbm2D(nx * 4.8 - 3.6, ny * 4.8 + 5.2, 4, 419) - 0.5;
      const turb = fbm2D((nx + wx * 0.18) * 9.5, (ny + wy * 0.18) * 9.5, 4, 431);
      const fine = fbm2D((nx + wx * 0.12) * 20.0, (ny + wy * 0.12) * 20.0, 3, 443);

      const logR = Math.log(Math.max(0.08, r));
      const swirl = Math.sin((theta - 4.4 * logR) * 2.0 + wx * 3.1 + turb * 2.0) * 0.5 + 0.5;
      const arcs = Math.pow(Math.max(0, swirl), 1.45) * (0.42 + fine * 0.58);

      const innerHole = smoothstep(0.20, 0.34, r);
      const outerFade = 1.0 - smoothstep(0.56, 0.96, r);
      const env = innerHole * outerFade;

      let R = 0;
      let G = 0;
      let B = 0;
      let alpha = 0;

      if (mode === 0) {
        // Warm sepia-bronze dust filaments lit internally by the black hole & P1/P2 lobes
        const litInner = (1.0 - smoothstep(0.24, 0.62, r)) * (0.45 + fine * 0.55);
        R = 0.24 + arcs * 0.44 + litInner * 0.38;
        G = 0.15 + arcs * 0.26 + litInner * 0.24;
        B = 0.09 + arcs * 0.14 + litInner * 0.10;
        alpha = clamp01((0.28 + arcs * 0.62) * env * 0.86);
      } else if (mode === 1) {
        // IR: glowing molten-copper swirling nuclear dust funnel
        R = 0.55 + arcs * 0.65;
        G = 0.20 + arcs * 0.32;
        B = 0.05 + arcs * 0.08;
        alpha = clamp01((0.26 + arcs * 0.62) * env * 0.82);
      } else {
        // RADIO: dusty deep indigo-cyan synchrotron ring
        R = 0.10 + arcs * 0.28;
        G = 0.24 + arcs * 0.52;
        B = 0.48 + arcs * 0.64;
        alpha = clamp01((0.24 + arcs * 0.58) * env * 0.78);
      }

      const i = (py * size + px) * 4;
      data[i] = Math.min(255, Math.max(0, Math.round(clamp01(R) * 255)));
      data[i + 1] = Math.min(255, Math.max(0, Math.round(clamp01(G) * 255)));
      data[i + 2] = Math.min(255, Math.max(0, Math.round(clamp01(B) * 255)));
      data[i + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createSoftGlowSpriteTexture(inner: string, mid: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 1, 64, 64, 62);
  g.addColorStop(0.0, inner);
  g.addColorStop(0.24, mid);
  g.addColorStop(0.62, "rgba(180, 128, 74, 0.12)");
  g.addColorStop(1.0, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const ANDROMEDA_STARS_VS = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;

  uniform float uTime;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vColor = aColor;
    vTwinkle = 0.86 + 0.14 * sin(uTime * (0.9 + aPhase * 1.8) + aPhase * 6.2831853);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float dist = max(1.0, -mvPos.z);
    gl_PointSize = clamp((aSize * uPixelRatio * 420.0) / dist, 1.0, 3.8);
  }
`;

const ANDROMEDA_STARS_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform int uSpectralMode;
  uniform float uStarOpacity;
  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d2 = dot(c, c);
    if (d2 > 0.25) discard;
    float core = exp(-62.0 * d2);
    float halo = exp(-20.0 * sqrt(max(d2, 0.0)));
    float a = (core * 0.92 + halo * 0.08) * vTwinkle;
    vec3 col = vColor;
    if (uSpectralMode == 1) {
      // IR: cool pale slate-blue bulge stars + glowing molten-copper/amber outer-ring & H-II stars
      float warmFactor = smoothstep(0.66, 0.88, vColor.g) * smoothstep(-0.02, 0.16, vColor.r - vColor.b);
      float lum = dot(vColor, vec3(0.35, 0.45, 0.20));
      vec3 copperCol = mix(vec3(0.96, 0.34, 0.08), vec3(1.0, 0.72, 0.26), lum);
      vec3 coolCoreCol = vec3(0.68, 0.82, 1.0) * (0.72 + lum * 0.42);
      col = mix(copperCol, coolCoreCol, warmFactor);
    } else if (uSpectralMode == 2) {
      col = mix(vec3(0.14, 0.85, 1.0), vec3(0.88, 0.25, 0.95), clamp(vColor.r, 0.0, 1.0));
    }
    gl_FragColor = vec4(col * 1.15 * vTwinkle, a * 0.86 * uStarOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Builds the 3D eccentric P1 / P2 double-nucleus star clusters framing M31*'s black hole.
 */
function createDoubleNucleusCluster(
  glowTex: THREE.CanvasTexture
): {
  group: THREE.Group;
  p1Sprite: THREE.Sprite;
  p2Sprite: THREE.Sprite;
  starsMat: THREE.ShaderMaterial;
} {
  const group = new THREE.Group();
  group.name = "M31DoubleNucleus";

  // Asymmetric P1 (brighter eccentric lobe, upper-left) & P2 (secondary warm lobe, lower-right)
  const p1Center = new THREE.Vector3(-108, 66, -34);
  const p2Center = new THREE.Vector3(114, -56, 36);

  const p1Sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: "#ffecd0",
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  p1Sprite.position.copy(p1Center);
  p1Sprite.scale.set(162, 142, 1);
  p1Sprite.renderOrder = 3;
  group.add(p1Sprite);

  const p2Sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: "#f2d6ab",
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  p2Sprite.position.copy(p2Center);
  p2Sprite.scale.set(138, 118, 1);
  p2Sprite.renderOrder = 3;
  group.add(p2Sprite);

  // Pinpoint golden/cream stars concentrated inside both eccentric P1/P2 lobes & tidal arc
  const count = 520;
  const rng = mulberry32(31317);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const isP1 = i < count * 0.56;
    const isBridge = i >= count * 0.88;
    const center = isP1 ? p1Center : p2Center;

    if (isBridge) {
      const a = rng() * Math.PI * 2;
      const rr = 132 + rng() * 190;
      pos[i * 3] = Math.cos(a) * rr;
      pos[i * 3 + 1] = (rng() - 0.5) * 95;
      pos[i * 3 + 2] = Math.sin(a) * rr;
    } else {
      const spread = isP1 ? 92 : 76;
      const u = Math.pow(rng(), 1.8) * spread;
      const phi = rng() * Math.PI * 2;
      const cosT = rng() * 2 - 1;
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      pos[i * 3] = center.x + sinT * Math.cos(phi) * u;
      pos[i * 3 + 1] = center.y + cosT * u * 0.82;
      pos[i * 3 + 2] = center.z + sinT * Math.sin(phi) * u;
    }

    const warm = rng();
    col[i * 3] = 1.0;
    col[i * 3 + 1] = 0.78 + warm * 0.18;
    col[i * 3 + 2] = 0.46 + warm * 0.34;
    size[i] = 1.15 + Math.pow(rng(), 2.1) * 2.2;
    phase[i] = rng();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));

  const starsMat = new THREE.ShaderMaterial({
    vertexShader: ANDROMEDA_STARS_VS,
    fragmentShader: ANDROMEDA_STARS_FS,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(typeof window !== "undefined" ? window.devicePixelRatio : 1, 1.6) },
      uSpectralMode: { value: 0 },
      uStarOpacity: { value: 1.0 }
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const pts = new THREE.Points(geo, starsMat);
  pts.renderOrder = 3;
  group.add(pts);

  return { group, p1Sprite, p2Sprite, starsMat };
}

/**
 * Full interactive 3D Andromeda Galaxy (M31) positioned far across intergalactic space
 * along M31's real galactic direction, featuring:
 * - High-contrast VIS spiral (chocolate dust lanes, sapphire outer arms, pink H-II knots)
 * - JWST/Spitzer IR copper/amber concentric dust rings wrapping a cool slate-blue core
 * - Near-edge-on arrival camera showing the Milky Way gleaming in the upper-right void
 * - Raymarched M31* central black hole flanked by its P1/P2 eccentric double nucleus
 */
export function createAndromedaGalaxy(scaleFactor = 300.0): AndromedaInstance {
  const dir = getAndromedaDirection();
  const worldPosition = dir.multiplyScalar(24000);
  const toMW = worldPosition.clone().negate().normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const refRight = new THREE.Vector3().crossVectors(toMW, worldUp).normalize();
  const refUp = new THREE.Vector3().crossVectors(refRight, toMW).normalize();

  // Position overview camera behind M31 looking back toward the Milky Way,
  // offset slightly up-right so M31 sweeps across the foreground while Milky Way gleams in upper-right void.
  const cameraPosition = worldPosition.clone()
    .addScaledVector(toMW, -10800)
    .addScaledVector(refRight, 5200)
    .addScaledVector(refUp, 2600);
  const targetPosition = worldPosition.clone()
    .addScaledVector(refRight, 950)
    .addScaledVector(refUp, 480);

  // Align Andromeda's disc cleanly to the arrival view:
  // major axis sweeping bottom-left -> top-right (~24 deg CCW), tilted ~24 deg near-edge-on
  const viewFwd = targetPosition.clone().sub(cameraPosition).normalize();
  const viewRight = new THREE.Vector3().crossVectors(viewFwd, worldUp).normalize();
  const viewUp = new THREE.Vector3().crossVectors(viewRight, viewFwd).normalize();

  const tiltAngle = THREE.MathUtils.degToRad(24.0);
  const axisX = viewRight.clone().multiplyScalar(Math.cos(tiltAngle))
    .addScaledVector(viewUp, Math.sin(tiltAngle))
    .normalize();
  const inPlaneUp = new THREE.Vector3().crossVectors(axisX, viewFwd).normalize();
  const inclAngle = THREE.MathUtils.degToRad(25.0);
  const axisY = inPlaneUp.clone().multiplyScalar(Math.cos(inclAngle))
    .addScaledVector(viewFwd, -Math.sin(inclAngle))
    .normalize();
  const axisZ = new THREE.Vector3().crossVectors(axisX, axisY).normalize();

  const group = new THREE.Group();
  group.name = "AndromedaGalaxy3D";
  group.position.copy(worldPosition);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axisX, axisY, axisZ));

  const unit = scaleFactor / 50.0;
  const discDiameter = 1120 * unit * 1.5; // ~10,080 scene units

  const visTex = generateAndromedaDiscTexture(1024, 0);
  const irTex = generateAndromedaDiscTexture(512, 1);
  const radioTex = generateAndromedaDiscTexture(512, 2);

  // NormalBlending enables velvety dark chocolate-brown dust silhouettes across bright arms & starfield
  const discMat = new THREE.MeshBasicMaterial({
    map: visTex,
    transparent: true,
    opacity: 0.94,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const discMesh = new THREE.Mesh(new THREE.PlaneGeometry(discDiameter, discDiameter), discMat);
  discMesh.rotation.x = -Math.PI * 0.5;
  discMesh.renderOrder = 0;
  group.add(discMesh);

  // 30,000 crisp pinpoint spiral stars (with subtle pink H-II knots matching Prompt 2 & 4)
  const starCount = 30000;
  const rng = mulberry32(31031);
  const pos = new Float32Array(starCount * 3);
  const col = new Float32Array(starCount * 3);
  const size = new Float32Array(starCount);
  const phase = new Float32Array(starCount);
  const maxR = discDiameter * 0.48;

  for (let i = 0; i < starCount; i += 1) {
    const inBulge = rng() < 0.25;
    let r = 0;
    let theta = 0;
    let y = 0;
    if (inBulge) {
      r = Math.pow(rng(), 2.2) * maxR * 0.28;
      theta = rng() * Math.PI * 2;
      y = (rng() - 0.5) * maxR * 0.085 * Math.exp(-r / (maxR * 0.14));
    } else {
      const armIdx = i % 2;
      r = (0.08 + Math.pow(rng(), 0.78) * 0.90) * maxR;
      const logR = Math.log(Math.max(0.04, r / maxR) + 0.048);
      theta = armIdx * Math.PI + 3.95 * logR + (rng() - 0.5) * (0.48 + r / maxR * 0.36);
      y = (rng() - 0.5) * maxR * 0.030;
    }
    pos[i * 3] = Math.cos(theta) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(theta) * r;

    const c = new THREE.Color();
    const isH2 = !inBulge && r > maxR * 0.34 && rng() < 0.065;
    if (isH2) {
      c.setRGB(1.0, 0.44 + rng() * 0.16, 0.68 + rng() * 0.18);
    } else if (inBulge || rng() < 0.26) {
      c.setRGB(1.0, 0.86 + rng() * 0.10, 0.62 + rng() * 0.18);
    } else {
      c.setRGB(0.62 + rng() * 0.24, 0.78 + rng() * 0.16, 1.0);
    }
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    size[i] = isH2 ? 2.1 + rng() * 1.4 : inBulge ? 1.2 + rng() * 1.4 : 0.95 + rng() * 1.85;
    phase[i] = rng();
  }

  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  sGeo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  sGeo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  sGeo.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: ANDROMEDA_STARS_VS,
    fragmentShader: ANDROMEDA_STARS_FS,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(typeof window !== "undefined" ? window.devicePixelRatio : 1, 1.6) },
      uSpectralMode: { value: 0 },
      uStarOpacity: { value: 1.0 }
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const stars = new THREE.Points(sGeo, starMat);
  stars.renderOrder = 0;
  group.add(stars);

  // Companion satellite dwarf ellipticals M32 (tucked near disk edge) & M110 (lower-right oval)
  const satTex = createSoftGlowSpriteTexture("rgba(255, 242, 214, 0.96)", "rgba(228, 198, 152, 0.42)");
  const m32Mat = new THREE.SpriteMaterial({
    map: satTex,
    color: "#ffffff",
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const m32 = new THREE.Sprite(m32Mat);
  m32.position.set(-maxR * 0.25, maxR * 0.05, -maxR * 0.34);
  m32.scale.setScalar(maxR * 0.14);
  group.add(m32);

  const m110Mat = new THREE.SpriteMaterial({
    map: satTex,
    color: "#fff3df",
    transparent: true,
    opacity: 0.64,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const m110 = new THREE.Sprite(m110Mat);
  m110.position.set(maxR * 0.16, -maxR * 0.06, maxR * 0.56);
  m110.scale.set(maxR * 0.28, maxR * 0.15, 1);
  group.add(m110);

  // M31* Central Supermassive Black Hole + Sepia Nuclear Dust Cavern + Eccentric P1/P2 Double Nucleus
  const m31Core = createSagittariusACore({
    radius: 13.5,
    diskInnerRadius: 31.5,
    diskOuterRadius: 118.0
  });
  m31Core.group.name = "M31StarCore";
  m31Core.group.visible = false;
  group.add(m31Core.group);

  const coreDustVis = generateM31CoreDustTexture(512, 0);
  const coreDustIr = generateM31CoreDustTexture(512, 1);
  const coreDustRadio = generateM31CoreDustTexture(512, 2);
  const coreDustMat = new THREE.MeshBasicMaterial({
    map: coreDustVis,
    transparent: true,
    opacity: 0.0,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const coreDustMesh = new THREE.Mesh(new THREE.PlaneGeometry(920, 920), coreDustMat);
  coreDustMesh.name = "M31CoreDustCavern";
  coreDustMesh.rotation.x = -Math.PI * 0.5;
  coreDustMesh.renderOrder = 1;
  coreDustMesh.visible = false;
  group.add(coreDustMesh);

  const lobeGlowTex = createSoftGlowSpriteTexture("rgba(255, 244, 214, 0.92)", "rgba(232, 178, 108, 0.36)");
  const doubleNucleus = createDoubleNucleusCluster(lobeGlowTex);
  doubleNucleus.group.visible = false;
  group.add(doubleNucleus.group);

  // Invisible raycast sphere at Andromeda's core so clicking the bright heart flies straight into M31*
  const coreHitTarget = new THREE.Mesh(
    new THREE.SphereGeometry(720, 14, 14),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
  );
  coreHitTarget.name = "M31CoreHitTarget";
  coreHitTarget.userData.bodyKey = "m31Core";
  group.add(coreHitTarget);

  // Dramatic close-up camera for M31*: positioned inside Andromeda's tilted local frame so
  // the accretion disk sweeps bottom-left -> top-right with P1 (upper-left) & P2 (lower-right) lobes!
  const coreLocalCam = new THREE.Vector3(0, 108, 372);
  const coreCameraPosition = coreLocalCam.clone().applyQuaternion(group.quaternion).add(worldPosition);
  const coreTargetPosition = worldPosition.clone();

  return {
    group,
    worldPosition,
    cameraPosition,
    targetPosition,
    coreCameraPosition,
    coreTargetPosition,
    coreHitTarget,
    update: (elapsed: number, camWorldPos: THREE.Vector3, active: boolean, coreInFrustum = true) => {
      discMesh.rotation.z = elapsed * 0.008;
      stars.rotation.y = elapsed * 0.008;
      starMat.uniforms.uTime.value = elapsed;

      if (!active) return;

      const localDist = camWorldPos.distanceTo(worldPosition);
      // Smooth crossfade from Andromeda macro disc -> M31* double-nucleus black hole close-up
      const coreMix = 1.0 - THREE.MathUtils.smoothstep(localDist, 820, 2150);
      const showCore = localDist < 2600 && coreInFrustum;

      discMat.opacity = THREE.MathUtils.lerp(0.94, 0.20, coreMix);
      starMat.uniforms.uStarOpacity.value = THREE.MathUtils.lerp(1.0, 0.32, coreMix);
      m32.visible = localDist > 1100;
      m110.visible = localDist > 1100;

      m31Core.group.visible = showCore;
      coreDustMesh.visible = showCore && coreMix > 0.01;
      doubleNucleus.group.visible = showCore && coreMix > 0.01;

      if (showCore) {
        m31Core.update(elapsed, camWorldPos);
      }
      if (coreDustMesh.visible) {
        coreDustMesh.rotation.z = elapsed * 0.016;
        coreDustMat.opacity = coreMix * 0.92;
      }
      if (doubleNucleus.group.visible) {
        const pulse = 1.0 + Math.sin(elapsed * 0.7) * 0.025;
        doubleNucleus.p1Sprite.scale.set(162 * pulse, 142 * pulse, 1);
        doubleNucleus.p2Sprite.scale.set(138 * pulse, 118 * pulse, 1);
        (doubleNucleus.p1Sprite.material as THREE.SpriteMaterial).opacity = coreMix * 0.88;
        (doubleNucleus.p2Sprite.material as THREE.SpriteMaterial).opacity = coreMix * 0.74;
        doubleNucleus.starsMat.uniforms.uTime.value = elapsed;
        doubleNucleus.starsMat.uniforms.uStarOpacity.value = coreMix;
      }
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      discMat.map = mode === 1 ? irTex : mode === 2 ? radioTex : visTex;
      coreDustMat.map = mode === 1 ? coreDustIr : mode === 2 ? coreDustRadio : coreDustVis;
      starMat.uniforms.uSpectralMode.value = mode;
      doubleNucleus.starsMat.uniforms.uSpectralMode.value = mode;
      m31Core.setSpectralMode(mode);

      if (mode === 1) {
        m32Mat.color.set("#ffbf70");
        m110Mat.color.set("#f2a458");
        (doubleNucleus.p1Sprite.material as THREE.SpriteMaterial).color.set("#ffbf6e");
        (doubleNucleus.p2Sprite.material as THREE.SpriteMaterial).color.set("#e8984c");
      } else if (mode === 2) {
        m32Mat.color.set("#8ce0ff");
        m110Mat.color.set("#9e8cff");
        (doubleNucleus.p1Sprite.material as THREE.SpriteMaterial).color.set("#7cdbff");
        (doubleNucleus.p2Sprite.material as THREE.SpriteMaterial).color.set("#c27aff");
      } else {
        m32Mat.color.set("#ffffff");
        m110Mat.color.set("#fff3df");
        (doubleNucleus.p1Sprite.material as THREE.SpriteMaterial).color.set("#ffecd0");
        (doubleNucleus.p2Sprite.material as THREE.SpriteMaterial).color.set("#f2d6ab");
      }
    },
    setTier: (tier: PerformanceTier) => {
      sGeo.setDrawRange(0, tier === "LOW" ? 9000 : tier === "MEDIUM" ? 18000 : starCount);
    }
  };
}
