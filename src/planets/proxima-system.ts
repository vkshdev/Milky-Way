import * as THREE from "three";
import { clamp01, fbm2D, mulberry32, smoothstep } from "./noise.ts";
import { createAtmosphereMaterial } from "./planet-shaders.ts";

export interface ProximaSystemInstance {
  group: THREE.Group;
  worldPosition: THREE.Vector3;
  beaconPosition: THREE.Vector3;
  cameraPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  starRadius: number;
  getStarWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  getOcclusionBodies: () => Array<{ worldPos: THREE.Vector3; radius: number }>;
  update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => void;
  setSpectralMode: (mode: 0 | 1 | 2) => void;
}

// True Galactic direction of Proxima Centauri from Sol: l = 313.9 deg, b = -1.9 deg
function getProximaDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(313.9);
  const b = THREE.MathUtils.degToRad(-1.9);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const RED_DWARF_VS = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vObjPos;
  void main() {
    vObjPos = normalize(position);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const RED_DWARF_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform int uSpectralMode;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vObjPos;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(3.1, -1.7, 2.3);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.35);

    vec3 p = vObjPos * 4.6 + vec3(uTime * 0.055, -uTime * 0.032, uTime * 0.041);
    float gran = fbm3(p * 1.65);
    float fine = fbm3(p * 3.8 + vec3(gran * 1.4));
    float cell = clamp(gran * 0.58 + fine * 0.42, 0.0, 1.0);

    // Dark magnetic starspots clustered near lower-left equator matching reference
    float spotNoise = fbm3(vObjPos * 3.2 + vec3(1.4, -2.1, 0.8) + uTime * 0.02);
    float spotMask = smoothstep(0.62, 0.78, spotNoise) * (1.0 - limb * 0.65);

    // Blazing active flare regions
    float flareNoise = fbm3(vObjPos * 4.2 + vec3(-2.3, 1.8, 3.4) - uTime * 0.04);
    float flareMask = smoothstep(0.62, 0.82, flareNoise);

    vec3 col;
    if (uSpectralMode == 2) {
      vec3 cDark = vec3(0.08, 0.02, 0.24);
      vec3 cMid = vec3(0.45, 0.16, 0.92);
      vec3 cHot = vec3(0.28, 0.92, 1.0);
      col = mix(cDark, cMid, smoothstep(0.22, 0.68, cell));
      col = mix(col, cHot, clamp(flareMask * 0.85 + limb * 0.55, 0.0, 1.0));
    } else if (uSpectralMode == 1) {
      vec3 cDark = vec3(0.22, 0.02, 0.005);
      vec3 cMid = vec3(0.95, 0.30, 0.04);
      vec3 cHot = vec3(1.0, 0.84, 0.38);
      col = mix(cDark, cMid, smoothstep(0.20, 0.66, cell));
      col = mix(col, cHot, clamp(flareMask * 0.9 + limb * 0.45, 0.0, 1.0));
    } else {
      // M5.5Ve deep crimson-amber red dwarf with fierce golden active flares
      vec3 cDark = vec3(0.28, 0.025, 0.006);
      vec3 cCrimson = vec3(0.84, 0.14, 0.022);
      vec3 cOrange = vec3(1.0, 0.44, 0.065);
      vec3 cGold = vec3(1.0, 0.88, 0.44);
      col = mix(cCrimson, cOrange, smoothstep(0.26, 0.72, cell));
      col = mix(col, cGold, clamp(flareMask * 0.95 + smoothstep(0.68, 0.95, cell) * 0.55, 0.0, 1.0));
      col = mix(col, cDark, spotMask * 0.82);
      col += vec3(1.0, 0.38, 0.08) * limb * 0.88;
    }

    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

const PROXIMA_B_VS = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PROXIMA_B_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform sampler2D uAlbedo;
  uniform sampler2D uClouds;
  uniform sampler2D uNightIce;
  uniform vec3 uStarWorldPos;
  uniform int uSpectralMode;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uStarWorldPos - vWorldPos);
    vec3 V = normalize(cameraPosition - vWorldPos);

    float ndl = dot(N, L);
    float dayMask = smoothstep(-0.22, 0.28, ndl);
    float diff = max(ndl, 0.0);

    vec3 dayTex = texture2D(uAlbedo, vUv).rgb;
    vec3 nightTex = texture2D(uNightIce, vUv).rgb;
    vec4 cloud = texture2D(uClouds, vUv);

    // Tidally locked dayside: rust-terracotta continents warmed by crimson M-dwarf starlight
    vec3 starTint = uSpectralMode == 2
      ? vec3(0.62, 0.86, 1.0)
      : vec3(1.08, 0.72, 0.56);
    vec3 dayCol = dayTex * starTint * (0.18 + diff * 1.25);

    // Subtle twilight specular gleam on dark volcanic/oceanic patches
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0001), 28.0) * dayMask * smoothstep(0.45, 0.15, dayTex.r);
    dayCol += vec3(1.0, 0.68, 0.48) * spec * 0.32;

    // Nightside: cool slate-blue glacial ice sheets catching soft ambient starlight
    vec3 nightCol = nightTex * vec3(0.66, 0.78, 0.94) * 0.48;

    vec3 baseCol = mix(nightCol, dayCol, dayMask);

    // Swirling clouds — warm peach-cream on dayside, crisp icy slate-blue on nightside
    vec3 cloudLitCol = mix(vec3(0.28, 0.38, 0.54), vec3(1.0, 0.86, 0.76), smoothstep(-0.22, 0.42, ndl));
    baseCol = mix(baseCol, cloudLitCol * (0.36 + 0.72 * dayMask), cloud.a * 0.62);

    // Warm crimson-amber atmospheric twilight scatter right along the terminator ring
    float tTerm = ndl * 4.2;
    float terminator = exp(-(tTerm * tTerm));
    baseCol += vec3(0.95, 0.36, 0.18) * terminator * 0.18;

    // Dual-tint atmospheric Fresnel rim (crimson-amber dayside, pale ice-blue nightside)
    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.3);
    vec3 rimCol = mix(vec3(0.42, 0.68, 0.96), vec3(1.0, 0.50, 0.24), dayMask);
    baseCol += rimCol * fresnel * (0.32 + dayMask * 0.45);

    gl_FragColor = vec4(baseCol, 1.0);
  }
`;

function createHabitableZoneMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInner: { value: 16.6 },
      uOuter: { value: 26.8 },
      uColor: { value: new THREE.Color("#3a9c9e") }
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform float uInner;
      uniform float uOuter;
      uniform vec3 uColor;
      varying vec3 vLocal;
      void main() {
        float r = length(vLocal.xy);
        float t = clamp((r - uInner) / max(uOuter - uInner, 0.01), 0.0, 1.0);
        float band = 0.11;
        float edgeIn = exp(-pow(max(t / 0.032, 0.0001), 2.0)) * 0.42;
        float edgeOut = exp(-pow(max((1.0 - t) / 0.032, 0.0001), 2.0)) * 0.42;
        float midRing = exp(-pow(max((t - 0.5) / 0.018, 0.0001), 2.0)) * 0.18;

        float ang = atan(vLocal.y, vLocal.x);
        float spokePhase = abs(sin(ang * 12.0));
        float spokes = (1.0 - smoothstep(0.0, 0.045, spokePhase)) * smoothstep(0.02, 0.12, t) * (1.0 - smoothstep(0.88, 0.98, t)) * 0.16;

        float alpha = clamp(band + edgeIn + edgeOut + midRing + spokes, 0.0, 0.55);
        gl_FragColor = vec4(uColor * (0.9 + edgeIn + edgeOut), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Minimal grey spacetime gravity net matching the Solar System's exact grey tone
 * and LOW/MEDIUM/HIGH parity (`uLinearTarget`).
 */
function createProximaGravityGridMaterial(maxRadius = 56.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.36 },
      uLinearTarget: { value: 1.0 },
      uStarPos: { value: new THREE.Vector2(0, 0) },
      uDPos: { value: new THREE.Vector2(10, 4) },
      uBPos: { value: new THREE.Vector2(-8, 19) },
      uCPos: { value: new THREE.Vector2(-25, -29) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarPos;
      uniform vec2 uDPos;
      uniform vec2 uBPos;
      uniform vec2 uCPos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 center, float strength, float radiusSq) {
        vec2 d = p - center;
        return -strength / (1.0 + dot(d, d) / radiusSq);
      }

      void main() {
        vec2 xz = vec2(position.x, -position.y);
        vec2 dStar = xz - uStarPos;
        float rStarSq = dot(dStar, dStar);
        float rNorm = clamp(sqrt(rStarSq) / uMaxRadius, 0.0, 1.0);

        float starCurve = -5.8 * pow(max(1.0 - rNorm, 0.0001), 1.45);
        float starThroat = -2.4 / (1.0 + rStarSq / 28.0);

        float y =
          starCurve +
          starThroat +
          well(xz, uBPos, 1.35, 9.5) +
          well(xz, uCPos, 0.95, 11.0) +
          well(xz, uDPos, 0.55, 6.0);

        vWorldXZ = xz;
        vDepth = clamp(-y / 8.8, 0.0, 1.0);

        vec3 displaced = vec3(position.x, position.y, y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform vec3 uColor;
      uniform vec3 uWellColor;
      uniform float uMaxRadius;
      uniform float uOpacity;
      uniform float uLinearTarget;

      in vec2 vWorldXZ;
      in float vDepth;

      out vec4 fragColor;

      float gridLine(vec2 p, float cellSize, float linePx) {
        vec2 coord = p / cellSize;
        vec2 fw = max(fwidth(coord), vec2(0.0001));
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / fw;
        float dist = min(grid.x, grid.y);
        float line = 1.0 - smoothstep(0.0, linePx, dist);
        float densityFade = 1.0 - smoothstep(0.45, 0.95, max(fw.x, fw.y));
        return line * densityFade;
      }

      void main() {
        float r = length(vWorldXZ);
        if (r > uMaxRadius) discard;

        float weave = gridLine(vWorldXZ, 2.2, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.72, uMaxRadius, r);
        float innerCut = smoothstep(2.6, 5.2, r);

        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.15, 0.0, 1.0));
        float wellBoost = 0.65 + vDepth * 0.60;
        float alpha = clamp(weave * outerFade * innerCut * wellBoost * uOpacity, 0.0, 0.62);
        if (alpha < 0.005) discard;

        if (uLinearTarget > 0.5) {
          col = pow(max(col, vec3(0.0001)), vec3(2.2));
          alpha = pow(max(alpha, 0.0001), 1.65);
        }
        fragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function generateProximaBTextures(): {
  albedo: THREE.CanvasTexture;
  nightIce: THREE.CanvasTexture;
  clouds: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const cDay = document.createElement("canvas");
  cDay.width = w;
  cDay.height = h;
  const ctxDay = cDay.getContext("2d")!;
  const imgDay = ctxDay.createImageData(w, h);

  const cNight = document.createElement("canvas");
  cNight.width = w;
  cNight.height = h;
  const ctxNight = cNight.getContext("2d")!;
  const imgNight = ctxNight.createImageData(w, h);

  const cCloud = document.createElement("canvas");
  cCloud.width = w;
  cCloud.height = h;
  const ctxCloud = cCloud.getContext("2d")!;
  const imgCloud = ctxCloud.createImageData(w, h);

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2.0;
    for (let px = 0; px < w; px += 1) {
      const u = px / w;
      const lon = u * Math.PI * 2.0;
      const sx = Math.cos(lat) * Math.cos(lon) * 2.6;
      const sy = Math.sin(lat) * 2.6;
      const sz = Math.cos(lat) * Math.sin(lon) * 2.6;

      const cont = fbm2D(sx + 4.1, sz + sy * 1.4 - 1.7, 5, 613);
      const ridge = fbm2D(sx * 2.7 - 2.3, sz * 2.7 + sy * 2.1, 4, 617);
      const iceCap = smoothstep(0.66, 0.86, absLat + (cont - 0.5) * 0.28);

      const isLand = cont > 0.48;
      let dR = 0;
      let dG = 0;
      let dB = 0;
      if (isLand) {
        // Burnt-terracotta / volcanic ochre rock & dark basalt highlands
        const hgt = clamp01((cont - 0.48) / 0.34);
        const basalt = smoothstep(0.55, 0.78, ridge);
        dR = 0.48 + hgt * 0.28 - basalt * 0.26;
        dG = 0.20 + hgt * 0.14 - basalt * 0.12;
        dB = 0.12 + hgt * 0.06 - basalt * 0.05;
      } else {
        // Dark volcanic ocean / twilight basalt basin
        dR = 0.07 + ridge * 0.08;
        dG = 0.10 + ridge * 0.09;
        dB = 0.14 + ridge * 0.12;
      }
      // Subtle polar glaciers on sunlit side
      dR = dR * (1 - iceCap * 0.7) + 0.84 * iceCap * 0.7;
      dG = dG * (1 - iceCap * 0.7) + 0.86 * iceCap * 0.7;
      dB = dB * (1 - iceCap * 0.7) + 0.90 * iceCap * 0.7;

      // Night hemisphere: icy slate-blue glaciers + dark indigo frozen sea
      const frost = clamp01(smoothstep(0.32, 0.76, cont * 0.75 + ridge * 0.35));
      const nR = 0.12 + frost * 0.46 + iceCap * 0.22;
      const nG = 0.18 + frost * 0.52 + iceCap * 0.24;
      const nB = 0.28 + frost * 0.58 + iceCap * 0.24;

      // Swirling twilight clouds
      const cl = fbm2D(sx * 1.9 + cont * 0.8, sz * 1.9 + sy * 1.2 + 7.4, 4, 631);
      const clAlpha = clamp01(smoothstep(0.46, 0.78, cl) * (0.68 + absLat * 0.28));

      const i = (py * w + px) * 4;
      imgDay.data[i] = Math.round(clamp01(dR) * 255);
      imgDay.data[i + 1] = Math.round(clamp01(dG) * 255);
      imgDay.data[i + 2] = Math.round(clamp01(dB) * 255);
      imgDay.data[i + 3] = 255;

      imgNight.data[i] = Math.round(clamp01(nR) * 255);
      imgNight.data[i + 1] = Math.round(clamp01(nG) * 255);
      imgNight.data[i + 2] = Math.round(clamp01(nB) * 255);
      imgNight.data[i + 3] = 255;

      imgCloud.data[i] = 242;
      imgCloud.data[i + 1] = 236;
      imgCloud.data[i + 2] = 232;
      imgCloud.data[i + 3] = Math.round(clAlpha * 255);
    }
  }

  ctxDay.putImageData(imgDay, 0, 0);
  ctxNight.putImageData(imgNight, 0, 0);
  ctxCloud.putImageData(imgCloud, 0, 0);

  const albedo = new THREE.CanvasTexture(cDay);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const nightIce = new THREE.CanvasTexture(cNight);
  nightIce.colorSpace = THREE.SRGBColorSpace;
  nightIce.anisotropy = 8;
  const clouds = new THREE.CanvasTexture(cCloud);
  clouds.colorSpace = THREE.SRGBColorSpace;
  clouds.anisotropy = 8;
  return { albedo, nightIce, clouds };
}

function generateRockyTexture(tintHex: string, secondaryHex: string, seed: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(512, 256);
  const c1 = new THREE.Color(tintHex);
  const c2 = new THREE.Color(secondaryHex);
  const out = new THREE.Color();

  for (let py = 0; py < 256; py += 1) {
    const v = py / 256;
    const lat = (v - 0.5) * Math.PI;
    for (let px = 0; px < 512; px += 1) {
      const lon = (px / 512) * Math.PI * 2;
      const n = fbm2D(Math.cos(lon) * Math.cos(lat) * 3.8 + 1.2, Math.sin(lon) * Math.cos(lat) * 3.8 + Math.sin(lat) * 2.5, 4, seed);
      const t = clamp01(smoothstep(0.28, 0.76, n));
      out.copy(c1).lerp(c2, t);
      const i = (py * 512 + px) * 4;
      img.data[i] = Math.round(out.r * 255);
      img.data[i + 1] = Math.round(out.g * 255);
      img.data[i + 2] = Math.round(out.b * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStarBeaconTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 1, 128, 128, 118);
  g.addColorStop(0.0, "rgba(255,255,255,1.0)");
  g.addColorStop(0.08, "rgba(255,244,210,0.92)");
  g.addColorStop(0.26, "rgba(255,216,154,0.28)");
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle 4-point diffraction spikes matching reference Alpha Centauri A & B
  ctx.save();
  ctx.translate(128, 128);
  for (let s = 0; s < 2; s += 1) {
    const sg = ctx.createLinearGradient(-122, 0, 122, 0);
    sg.addColorStop(0, "rgba(255,236,195,0)");
    sg.addColorStop(0.46, "rgba(255,240,208,0.52)");
    sg.addColorStop(0.5, "rgba(255,255,245,0.92)");
    sg.addColorStop(0.54, "rgba(255,240,208,0.52)");
    sg.addColorStop(1, "rgba(255,236,195,0)");
    ctx.fillStyle = sg;
    ctx.fillRect(-122, -2, 244, 4);
    ctx.rotate(Math.PI * 0.5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOrbitLoop(radius: number, opacity: number, colorHex = "#cad4e2"): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const segs = 192;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity, depthWrite: false })
  );
}

/**
 * Complete 3D Proxima Centauri planetary system inside the Orion Spur (~4.24 LY from Sol),
 * matched to the uploaded reference image:
 * - Fierce M5.5Ve red dwarf star with magnetic starspots & coronal flare loops
 * - Proxima d (scorched inner rocky sub-Earth)
 * - Proxima b (tidally locked foreground hero: terracotta dayside, icy blue nightside)
 * - Proxima c (distant icy outer world)
 * - Muted teal habitable-zone band + minimal grey spacetime gravity net
 * - Twin golden-white Alpha Centauri A & B beacon stars in the upper-left void
 */
export function createProximaCentauriSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): ProximaSystemInstance {
  const dir = getProximaDirection();
  // Exact proportional exoplanet neighborhood scale: 4.24 LY -> 436.3 units/LY (macro beacon: 62 units/LY)
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 1850);
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 263);

  const group = new THREE.Group();
  group.name = "ProximaCentauriSystem";
  group.position.copy(worldPosition);

  const starRadius = 5.4;

  // Starlight tuned for rich crimson-warm dayside + cool blue ambient frost on night hemispheres
  const starLight = new THREE.PointLight("#ff8a52", 3.6, 220, 0.2);
  starLight.position.set(0, 0, 0);
  group.add(starLight);

  const ambient = new THREE.HemisphereLight("#4a6ea0", "#141016", 0.34);
  group.add(ambient);

  // Local crisp #000000-backed starfield sphere wrapping the Proxima system
  const sfCount = 2600;
  const rng = mulberry32(42421);
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 135 + rng() * 340;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.16 ? "#ffdcb0" : roll < 0.40 ? "#b8d6ff" : "#f2f5ff");
    const dim = 0.32 + Math.pow(rng(), 2.2) * 0.68;
    sfCol[i * 3] = tint.r * dim;
    sfCol[i * 3 + 1] = tint.g * dim;
    sfCol[i * 3 + 2] = tint.b * dim;
  }
  const sfGeo = new THREE.BufferGeometry();
  sfGeo.setAttribute("position", new THREE.BufferAttribute(sfPos, 3));
  sfGeo.setAttribute("color", new THREE.BufferAttribute(sfCol, 3));
  const sfMat = new THREE.PointsMaterial({
    map: starSprite,
    size: 1.5,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.90,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  group.add(new THREE.Points(sfGeo, sfMat));

  // Hero red dwarf star: Proxima Centauri (M5.5Ve)
  const starMat = new THREE.ShaderMaterial({
    vertexShader: RED_DWARF_VS,
    fragmentShader: RED_DWARF_FS,
    uniforms: {
      uTime: { value: 0 },
      uSpectralMode: { value: 0 }
    }
  });
  const starMesh = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starMat);
  starMesh.name = "ProximaCentauriStar";
  group.add(starMesh);

  const coronaMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ff5c22",
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const corona = new THREE.Sprite(coronaMat);
  corona.scale.set(starRadius * 4.2, starRadius * 4.2, 1);
  group.add(corona);

  // Magnetic flare prominence loops erupting off the red dwarf limb (matching reference!)
  const flareLoops = new THREE.Group();
  const flareMat = new THREE.MeshBasicMaterial({
    color: "#ff8c2c",
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const loopSpecs = [
    { az: -0.25, elev: 0.42, arch: 1.55, span: 0.56, rTube: 0.08 },
    { az: 0.35, elev: 0.58, arch: 1.85, span: 0.48, rTube: 0.09 },
    { az: 2.55, elev: 0.16, arch: 2.15, span: 0.62, rTube: 0.10 },
    { az: -2.65, elev: -0.18, arch: 1.65, span: 0.50, rTube: 0.08 },
    { az: 1.05, elev: -0.45, arch: 1.35, span: 0.46, rTube: 0.07 },
    { az: -1.15, elev: 0.65, arch: 1.40, span: 0.44, rTube: 0.07 }
  ];
  for (const sp of loopSpecs) {
    const start = new THREE.Vector3().setFromSphericalCoords(starRadius * 0.96, Math.PI * 0.5 - sp.elev - sp.span * 0.4, sp.az);
    const end = new THREE.Vector3().setFromSphericalCoords(starRadius * 0.96, Math.PI * 0.5 - sp.elev + sp.span * 0.4, sp.az + 0.14);
    const mid = start.clone().add(end).multiplyScalar(0.5).normalize().multiplyScalar(starRadius + sp.arch);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const loopMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, sp.rTube, 6, false), flareMat);
    flareLoops.add(loopMesh);
  }
  group.add(flareLoops);

  // Subtle muted teal habitable-zone band around Proxima b's orbit
  const hzMat = createHabitableZoneMaterial();
  const hzMesh = new THREE.Mesh(new THREE.RingGeometry(16.6, 26.8, 128), hzMat);
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  hzMesh.renderOrder = 0;
  group.add(hzMesh);

  // Ultra-thin orbital guides for Proxima d, b, c
  group.add(createOrbitLoop(10.8, 0.22, "#c8d0dc"));
  group.add(createOrbitLoop(21.5, 0.26, "#88cfd0"));
  group.add(createOrbitLoop(39.2, 0.22, "#cad4e2"));

  // Minimal grey spacetime gravity net matching Solar System style & color parity
  const gridMat = createProximaGravityGridMaterial(56.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(116, 116, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -2.2;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // Planet d (inner rocky sub-Earth, lower-right next to Proxima Centauri)
  const dOrbit = 10.8;
  let dAngle = 0.55;
  const dMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 36, 36),
    new THREE.MeshStandardMaterial({
      map: generateRockyTexture("#5d473d", "#9e7c66", 701),
      roughness: 0.94,
      metalness: 0.04
    })
  );
  dMesh.name = "ProximaD";
  group.add(dMesh);

  // Planet b (hero tidally locked Earth-mass world in foreground-left inside habitable zone)
  const bOrbit = 21.5;
  let bAngle = 1.98;
  const bTex = generateProximaBTextures();
  const bMat = new THREE.ShaderMaterial({
    vertexShader: PROXIMA_B_VS,
    fragmentShader: PROXIMA_B_FS,
    uniforms: {
      uAlbedo: { value: bTex.albedo },
      uClouds: { value: bTex.clouds },
      uNightIce: { value: bTex.nightIce },
      uStarWorldPos: { value: worldPosition.clone() },
      uSpectralMode: { value: 0 }
    }
  });
  const bRoot = new THREE.Group();
  bRoot.name = "ProximaB";
  const bMesh = new THREE.Mesh(new THREE.SphereGeometry(3.05, 64, 64), bMat);
  bRoot.add(bMesh);
  const bAtmo = new THREE.Mesh(
    new THREE.SphereGeometry(3.16, 40, 40),
    createAtmosphereMaterial("#88b8d8", 0.30, 3.6)
  );
  bRoot.add(bAtmo);
  group.add(bRoot);

  // Planet c (outer icy candidate world, upper-left on wide orbit)
  const cOrbit = 39.2;
  let cAngle = -2.26;
  const cRoot = new THREE.Group();
  cRoot.name = "ProximaC";
  const cMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.48, 36, 36),
    new THREE.MeshStandardMaterial({
      map: generateRockyTexture("#6a849e", "#c4d8ea", 733),
      roughness: 0.80,
      metalness: 0.05
    })
  );
  cRoot.add(cMesh);
  cRoot.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(1.56, 28, 28),
      createAtmosphereMaterial("#99c8ee", 0.36, 3.2)
    )
  );
  group.add(cRoot);

  // Twin golden-white background beacon stars: Alpha Centauri A & B (upper-left void matching reference!)
  const beaconTex = createStarBeaconTexture();
  const alphaA = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: beaconTex, color: "#fff5d8", transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  alphaA.position.set(-23.5, 13.5, -42.0);
  alphaA.scale.set(9.2, 9.2, 1);
  group.add(alphaA);

  const alphaB = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: beaconTex, color: "#ffdca8", transparent: true, opacity: 0.90, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  alphaB.position.set(-19.5, 12.2, -41.5);
  alphaB.scale.set(6.8, 6.8, 1);
  group.add(alphaB);

  const updateBodyPositions = () => {
    dMesh.position.set(Math.cos(dAngle) * dOrbit, 0, Math.sin(dAngle) * dOrbit);
    bRoot.position.set(Math.cos(bAngle) * bOrbit, 0, Math.sin(bAngle) * bOrbit);
    cRoot.position.set(Math.cos(cAngle) * cOrbit, 0, Math.sin(cAngle) * cOrbit);
    // Tidally lock Proxima b so its terracotta dayside always faces Proxima Centauri
    bMesh.rotation.y = -bAngle + Math.PI;
    gridMat.uniforms.uDPos.value.set(dMesh.position.x, dMesh.position.z);
    gridMat.uniforms.uBPos.value.set(bRoot.position.x, bRoot.position.z);
    gridMat.uniforms.uCPos.value.set(cRoot.position.x, cRoot.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image:
  // Proxima Centauri center-right, Proxima b foreground-left, d lower-right, c upper-left, Alpha Cen A/B upper-left void
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(-4.5, 14.5, 45.5));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(-3.8, -0.8, 2.5));

  const tmpPos = new THREE.Vector3();
  const occBodies = [
    { worldPos: new THREE.Vector3(), radius: 0.95 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 3.05 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 1.48 * 1.15 }
  ];

  return {
    group,
    worldPosition,
    beaconPosition,
    cameraPosition,
    targetPosition,
    starRadius,
    getStarWorldPosition: (out: THREE.Vector3) => out.copy(worldPosition),
    getOcclusionBodies: () => {
      dMesh.getWorldPosition(occBodies[0].worldPos);
      bRoot.getWorldPosition(occBodies[1].worldPos);
      cRoot.getWorldPosition(occBodies[2].worldPos);
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        dAngle += delta * 0.22;
        bAngle += delta * 0.085;
        cAngle += delta * 0.032;
        dMesh.rotation.y += delta * 0.35;
        cMesh.rotation.y += delta * 0.24;
        flareLoops.rotation.y += delta * 0.04;
        updateBodyPositions();
      }

      starMat.uniforms.uTime.value = elapsed;
      const pulse = 1.0 + Math.sin(elapsed * 2.1) * 0.03;
      corona.scale.set(starRadius * 4.2 * pulse, starRadius * 4.2 * pulse, 1);

      bRoot.getWorldPosition(tmpPos);
      bMat.uniforms.uStarWorldPos.value.copy(worldPosition);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starMat.uniforms.uSpectralMode.value = mode;
      bMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaMat.color.set("#ff7428");
        flareMat.color.set("#ffb848");
        hzMat.uniforms.uColor.value.set("#529086");
        starLight.color.set("#ff9848");
      } else if (mode === 2) {
        coronaMat.color.set("#6a7eff");
        flareMat.color.set("#44e8ff");
        hzMat.uniforms.uColor.value.set("#6a58e8");
        starLight.color.set("#6ec8ff");
      } else {
        coronaMat.color.set("#ff5c22");
        flareMat.color.set("#ff8c2c");
        hzMat.uniforms.uColor.value.set("#3a9c9e");
        starLight.color.set("#ff8a52");
      }
    }
  };
}
