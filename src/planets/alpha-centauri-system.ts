import * as THREE from "three";
import { clamp01, fbm2D, mulberry32 } from "./noise.ts";
import { createAtmosphereMaterial, createPlanetRingMaterial } from "./planet-shaders.ts";

export interface AlphaCentauriSystemInstance {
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

// True Galactic direction of Alpha Centauri A/B from Sol: l = 315.7 deg, b = -0.7 deg (4.37 LY)
function getAlphaCenDirection(): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(315.7);
  const b = THREE.MathUtils.degToRad(-0.7);
  return new THREE.Vector3(
    Math.cos(b) * Math.sin(l),
    Math.sin(b),
    -Math.cos(b) * Math.cos(l)
  ).normalize();
}

const BINARY_STAR_VS = /* glsl */ `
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

const BINARY_STAR_FS = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform float uIsB;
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
      p = p * 2.04 + vec3(2.1, -1.8, 2.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float limb = pow(max(1.0 - ndv, 0.0001), 2.35);

    vec3 p = vObjPos * 5.2 + vec3(uTime * 0.04, -uTime * 0.025, uTime * 0.032);
    float gran = fbm3(p * 1.8);
    float fine = fbm3(p * 4.2 + vec3(gran * 1.2));
    float cell = clamp(gran * 0.55 + fine * 0.45, 0.0, 1.0);

    vec3 col;
    if (uSpectralMode == 2) {
      vec3 c0 = uIsB > 0.5 ? vec3(0.24, 0.04, 0.42) : vec3(0.08, 0.06, 0.34);
      vec3 c1 = uIsB > 0.5 ? vec3(0.76, 0.24, 0.98) : vec3(0.32, 0.72, 1.0);
      col = mix(c0, c1, smoothstep(0.18, 0.76, cell));
      col += vec3(0.45, 0.95, 1.0) * limb * 0.42;
    } else if (uSpectralMode == 1) {
      col = mix(vec3(0.34, 0.05, 0.008), vec3(1.0, 0.50, 0.10), smoothstep(0.18, 0.68, cell));
      col = mix(col, vec3(1.0, 0.90, 0.56), smoothstep(0.62, 0.92, cell) * 0.85);
    } else if (uIsB > 0.5) {
      // Alpha Centauri B: vibrant warm orange-amber K1V star
      col = mix(vec3(0.84, 0.24, 0.04), vec3(1.0, 0.58, 0.14), smoothstep(0.20, 0.70, cell));
      col = mix(col, vec3(1.0, 0.90, 0.48), smoothstep(0.60, 0.92, cell) * 0.86);
      col += vec3(1.0, 0.48, 0.10) * limb * 0.65;
    } else {
      // Alpha Centauri A: radiant pale golden-yellow G2V star
      col = mix(vec3(0.95, 0.62, 0.20), vec3(1.0, 0.88, 0.54), smoothstep(0.18, 0.66, cell));
      col = mix(col, vec3(1.0, 0.99, 0.88), smoothstep(0.54, 0.92, cell) * 0.90);
      col += vec3(1.0, 0.78, 0.36) * limb * 0.45;
    }

    gl_FragColor = vec4(col * 1.24, 1.0);
  }
`;

function createHabitableBandMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInner: { value: 15.6 },
      uOuter: { value: 24.4 },
      uColor: { value: new THREE.Color("#2b868e") }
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
        float edgeIn = exp(-pow(max(t / 0.036, 0.0001), 2.0)) * 0.34;
        float edgeOut = exp(-pow(max((1.0 - t) / 0.036, 0.0001), 2.0)) * 0.34;
        float alpha = clamp(0.18 + edgeIn + edgeOut, 0.0, 0.44);
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function createDualWellGravityGridMaterial(maxRadius = 68.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.36 },
      uLinearTarget: { value: 1.0 },
      uStarAPos: { value: new THREE.Vector2(0, 0) },
      uStarBPos: { value: new THREE.Vector2(28, -21) },
      uPlanetPos: { value: new THREE.Vector2(14, 15) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uStarAPos;
      uniform vec2 uStarBPos;
      uniform vec2 uPlanetPos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 center, float strength, float radiusSq) {
        vec2 d = p - center;
        return -strength / (1.0 + dot(d, d) / radiusSq);
      }

      void main() {
        vec2 xz = vec2(position.x, -position.y);
        float y =
          well(xz, uStarAPos, 9.2, 42.0) +
          well(xz, uStarBPos, 6.8, 30.0) +
          well(xz, uPlanetPos, 2.1, 14.0);

        vWorldXZ = xz;
        vDepth = clamp(-y / 11.2, 0.0, 1.0);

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

        float weave = gridLine(vWorldXZ, 2.4, 0.78);
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.72, uMaxRadius, r);

        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.2, 0.0, 1.0));
        float wellBoost = 0.65 + vDepth * 0.68;
        float alpha = clamp(weave * outerFade * wellBoost * uOpacity, 0.0, 0.62);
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

function generateCandidateAbTexture(): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;
  const cA = document.createElement("canvas");
  cA.width = w;
  cA.height = h;
  const ctxA = cA.getContext("2d")!;
  const imgA = ctxA.createImageData(w, h);

  const cB = document.createElement("canvas");
  cB.width = w;
  cB.height = h;
  const ctxB = cB.getContext("2d")!;
  const imgB = ctxB.createImageData(w, h);

  const stops = [
    new THREE.Color("#7c6858"),
    new THREE.Color("#c8b092"),
    new THREE.Color("#ece0cc"),
    new THREE.Color("#a8764a"),
    new THREE.Color("#e6d6bc"),
    new THREE.Color("#b48358"),
    new THREE.Color("#886244"),
    new THREE.Color("#e2d4be"),
    new THREE.Color("#706054")
  ];
  const out = new THREE.Color();

  for (let py = 0; py < h; py += 1) {
    const v = py / h;
    for (let px = 0; px < w; px += 1) {
      const u = px / w;
      const lon = u * Math.PI * 2;
      const turb = fbm2D(Math.cos(lon) * 2.8 + 1.4, Math.sin(lon) * 2.8 + v * 11.0, 5, 1709);
      const fine = fbm2D(Math.cos(lon) * 6.8 - 2.1, Math.sin(lon) * 6.8 + v * 22.0, 4, 1721);
      const bv = clamp01(v + (turb - 0.5) * 0.08 + (fine - 0.5) * 0.025);
      const fIdx = bv * (stops.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(stops.length - 1, i0 + 1);
      out.copy(stops[i0]).lerp(stops[i1], fIdx - i0);

      const shade = 0.85 + fine * 0.30;
      const i = (py * w + px) * 4;
      imgA.data[i] = Math.min(255, Math.round(out.r * shade * 255));
      imgA.data[i + 1] = Math.min(255, Math.round(out.g * shade * 255));
      imgA.data[i + 2] = Math.min(255, Math.round(out.b * shade * 255));
      imgA.data[i + 3] = 255;

      const ch = Math.min(255, Math.max(0, Math.round((0.35 + turb * 0.42 + fine * 0.23) * 255)));
      imgB.data[i] = ch;
      imgB.data[i + 1] = ch;
      imgB.data[i + 2] = ch;
      imgB.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxB.putImageData(imgB, 0, 0);
  const albedo = new THREE.CanvasTexture(cA);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 8;
  const bump = new THREE.CanvasTexture(cB);
  bump.anisotropy = 8;
  return { albedo, bump };
}

function createEllipseLoop(rx: number, rz: number, cx: number, opacity: number, colorHex = "#cfd6e0"): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const segs = 192;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(cx + Math.cos(a) * rx, 0, Math.sin(a) * rz));
  }
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity, depthWrite: false })
  );
}

/**
 * Full 3D Alpha Centauri A & B binary star system (4.37 LY from Sol):
 * - Alpha Centauri A (G2V golden-yellow primary star) & Alpha Centauri B (K1V orange-amber companion)
 * - JWST MIRI candidate Saturn-class ringed gas giant Alpha Centauri Ab in A's habitable zone
 * - Dual-well minimal grey spacetime gravity net tracking both stars & Ab
 * - Faint distant crimson Proxima Centauri speck gleaming in the upper-left sky
 */
export function createAlphaCentauriSystem(
  solarGalacticPos: THREE.Vector3,
  starSprite: THREE.Texture,
  coronaSprite: THREE.Texture
): AlphaCentauriSystemInstance {
  const dir = getAlphaCenDirection();
  // Offset local sector slightly farther out so zero overlap with Proxima's local starfield sphere
  const worldPosition = solarGalacticPos.clone().addScaledVector(dir, 3650);
  // Real Galactic direction beacon (4.37 LY -> ~271 units at 62 units/LY, clean next to Proxima)
  const beaconPosition = solarGalacticPos.clone().addScaledVector(dir, 271);

  const group = new THREE.Group();
  group.name = "AlphaCentauriABSystem";
  group.position.copy(worldPosition);

  const starRadius = 6.2;
  const starALight = new THREE.PointLight("#fff0cc", 4.0, 260, 0.14);
  group.add(starALight);

  const starBLight = new THREE.PointLight("#ff8a38", 2.4, 220, 0.18);
  group.add(starBLight);
  group.add(new THREE.HemisphereLight("#283044", "#120e0b", 0.20));

  // Crisp #000000-backed local starfield
  const sfCount = 2400;
  const rng = mulberry32(43701);
  const sfPos = new Float32Array(sfCount * 3);
  const sfCol = new Float32Array(sfCount * 3);
  for (let i = 0; i < sfCount; i += 1) {
    const r = 140 + rng() * 340;
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    sfPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sfPos[i * 3 + 1] = r * Math.cos(ph);
    sfPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    const roll = rng();
    const tint = new THREE.Color(roll < 0.18 ? "#ffe6bd" : roll < 0.42 ? "#bfd8ff" : "#f4f6fc");
    const dim = 0.26 + Math.pow(rng(), 2.3) * 0.74;
    sfCol[i * 3] = tint.r * dim;
    sfCol[i * 3 + 1] = tint.g * dim;
    sfCol[i * 3 + 2] = tint.b * dim;
  }
  const sfGeo = new THREE.BufferGeometry();
  sfGeo.setAttribute("position", new THREE.BufferAttribute(sfPos, 3));
  sfGeo.setAttribute("color", new THREE.BufferAttribute(sfCol, 3));
  group.add(
    new THREE.Points(
      sfGeo,
      new THREE.PointsMaterial({
        map: starSprite,
        size: 1.4,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.88,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  );

  // Alpha Centauri A (G2V primary star, center-left)
  const starAMat = new THREE.ShaderMaterial({
    vertexShader: BINARY_STAR_VS,
    fragmentShader: BINARY_STAR_FS,
    uniforms: { uTime: { value: 0 }, uIsB: { value: 0.0 }, uSpectralMode: { value: 0 } }
  });
  const starA = new THREE.Mesh(new THREE.SphereGeometry(starRadius, 64, 64), starAMat);
  group.add(starA);

  const coronaAMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ffd984",
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const coronaA = new THREE.Sprite(coronaAMat);
  coronaA.scale.set(starRadius * 3.8, starRadius * 3.8, 1);
  group.add(coronaA);

  // Alpha Centauri B (K1V orange-amber companion star on eccentric elliptical binary track)
  const bRx = 31.0;
  const bRz = 21.5;
  const bCenterX = 8.5;
  let bAngle = -0.68;

  const starBRoot = new THREE.Group();
  const starBMat = new THREE.ShaderMaterial({
    vertexShader: BINARY_STAR_VS,
    fragmentShader: BINARY_STAR_FS,
    uniforms: { uTime: { value: 0 }, uIsB: { value: 1.0 }, uSpectralMode: { value: 0 } }
  });
  starBRoot.add(new THREE.Mesh(new THREE.SphereGeometry(4.05, 56, 56), starBMat));
  const coronaBMat = new THREE.SpriteMaterial({
    map: coronaSprite,
    color: "#ff8828",
    transparent: true,
    opacity: 0.86,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const coronaB = new THREE.Sprite(coronaBMat);
  coronaB.scale.set(4.05 * 3.9, 4.05 * 3.9, 1);
  starBRoot.add(coronaB);
  group.add(starBRoot);

  // Binary elliptical track & Alpha A habitable-zone teal band
  group.add(createEllipseLoop(bRx, bRz, bCenterX, 0.28, "#e2d6c4"));
  const hzMat = createHabitableBandMaterial();
  const hzMesh = new THREE.Mesh(new THREE.RingGeometry(15.6, 24.4, 128), hzMat);
  hzMesh.rotation.x = -Math.PI * 0.5;
  hzMesh.position.y = -0.05;
  group.add(hzMesh);

  // Faint crimson Proxima Centauri beacon speck in the distant upper-left sky (matching reference!)
  const proxSpeck = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: starSprite, color: "#ff5a38", transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  proxSpeck.position.set(-28, 22, -62);
  proxSpeck.scale.setScalar(3.4);
  group.add(proxSpeck);

  // Dual-well minimal grey spacetime gravity net matching Solar System style & color parity
  const gridMat = createDualWellGravityGridMaterial(68.0);
  const gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(138, 138, 128, 128), gridMat);
  gridMesh.rotation.x = -Math.PI * 0.5;
  gridMesh.position.y = -3.8;
  gridMesh.renderOrder = -1;
  group.add(gridMesh);

  // JWST MIRI candidate Saturn-class ringed gas giant Alpha Centauri Ab
  const pOrbit = 20.0;
  let pAngle = 0.86;
  const abTex = generateCandidateAbTexture();
  const abRoot = new THREE.Group();
  abRoot.name = "AlphaCentauriAb";
  const abMesh = new THREE.Mesh(
    new THREE.SphereGeometry(3.85, 64, 64),
    new THREE.MeshStandardMaterial({ map: abTex.albedo, bumpMap: abTex.bump, bumpScale: 0.035, roughness: 0.78 })
  );
  abRoot.add(abMesh);
  abRoot.add(new THREE.Mesh(new THREE.SphereGeometry(3.98, 36, 36), createAtmosphereMaterial("#f2d4a8", 0.22, 3.6)));

  const ringMat = createPlanetRingMaterial(3.85, 3.85 * 1.24, 3.85 * 2.22, false);
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(3.85 * 1.24, 3.85 * 2.22, 160), ringMat);
  ringMesh.rotation.x = Math.PI * 0.48;
  abRoot.add(ringMesh);
  abRoot.rotation.z = -0.22;
  group.add(abRoot);

  const tmpW = new THREE.Vector3();
  const updateBodyPositions = () => {
    starBRoot.position.set(bCenterX + Math.cos(bAngle) * bRx, 0, Math.sin(bAngle) * bRz);
    starBLight.position.copy(starBRoot.position);
    abRoot.position.set(Math.cos(pAngle) * pOrbit, 0, Math.sin(pAngle) * pOrbit);
    gridMat.uniforms.uStarBPos.value.set(starBRoot.position.x, starBRoot.position.z);
    gridMat.uniforms.uPlanetPos.value.set(abRoot.position.x, abRoot.position.z);
  };
  updateBodyPositions();

  // Arrival framing matching uploaded image: A center-left, B upper-right, ringed Ab foreground-right
  const cameraPosition = worldPosition.clone().add(new THREE.Vector3(6.0, 21.0, 56.0));
  const targetPosition = worldPosition.clone().add(new THREE.Vector3(7.5, -1.2, 2.0));

  const occBodies = [
    { worldPos: new THREE.Vector3(), radius: 4.05 * 1.15 },
    { worldPos: new THREE.Vector3(), radius: 3.85 * 1.15 }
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
      starBRoot.getWorldPosition(occBodies[0].worldPos);
      abRoot.getWorldPosition(occBodies[1].worldPos);
      return occBodies;
    },
    update: (delta: number, elapsed: number, paused: boolean, linearTarget: boolean) => {
      if (!paused) {
        bAngle += delta * 0.022;
        pAngle += delta * 0.072;
        abMesh.rotation.y += delta * 0.24;
        updateBodyPositions();
      }
      starAMat.uniforms.uTime.value = elapsed;
      starBMat.uniforms.uTime.value = elapsed;
      const pulse = 1.0 + Math.sin(elapsed * 1.6) * 0.022;
      coronaA.scale.set(starRadius * 3.8 * pulse, starRadius * 3.8 * pulse, 1);
      coronaB.scale.set(4.05 * 3.9 * pulse, 4.05 * 3.9 * pulse, 1);
      abRoot.getWorldPosition(tmpW);
      ringMat.uniforms.uPlanetWorldPos.value.copy(tmpW);
      ringMat.uniforms.uSunWorldPos.value.copy(worldPosition);
      gridMat.uniforms.uLinearTarget.value = linearTarget ? 1.0 : 0.0;
    },
    setSpectralMode: (mode: 0 | 1 | 2) => {
      starAMat.uniforms.uSpectralMode.value = mode;
      starBMat.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        coronaAMat.color.set("#ff9836");
        coronaBMat.color.set("#ff6c22");
        hzMat.uniforms.uColor.value.set("#448080");
      } else if (mode === 2) {
        coronaAMat.color.set("#5cb2ff");
        coronaBMat.color.set("#c264ff");
        hzMat.uniforms.uColor.value.set("#5e58d6");
      } else {
        coronaAMat.color.set("#ffd984");
        coronaBMat.color.set("#ff8828");
        hzMat.uniforms.uColor.value.set("#2b868e");
      }
    }
  };
}
