import * as THREE from "three";

export interface BlackHoleOptions {
  radius?: number;
  diskInnerRadius?: number;
  diskOuterRadius?: number;
  scaleFactor?: number;
}

export interface BlackHoleInstance {
  group: THREE.Group;
  update: (elapsed: number, cameraPosition: THREE.Vector3) => void;
  setSpectralMode: (mode: number) => void;
}

/**
 * Deterministic PRNG for reproducible S-cluster & tidal infall stream distributions.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BLACK_HOLE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalPosition;

  void main() {
    vLocalPosition = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BLACK_HOLE_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uTime;
  uniform vec3 uLocalCamPos;
  uniform float uCamDist;
  uniform float uHorizonRadius;
  uniform float uIscoRadius;
  uniform float uOuterRadius;
  uniform float uBoundRadius;
  uniform int uSpectralMode;

  varying vec3 vLocalPosition;

  const int MAX_STEPS = 60;
  const float B_CRIT_FACTOR = 2.5980762; // 3 * sqrt(3) / 2 exact Schwarzschild shadow factor

  // Sin-free hash & fast value noise (artifact-free on Windows ANGLE GPUs)
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm2(vec2 p) {
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.52 * vnoise(p);
    p = rot * p * 2.04 + vec2(11.3, 4.7);
    v += 0.30 * vnoise(p);
    return v / 0.82;
  }

  float fbm4(vec2 p) {
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.500 * vnoise(p);
    p = rot * p * 2.03 + vec2(11.3, 4.7);
    v += 0.250 * vnoise(p);
    p = rot * p * 2.05 + vec2(3.1, 17.9);
    v += 0.125 * vnoise(p);
    p = rot * p * 2.02 + vec2(23.4, 9.2);
    v += 0.0625 * vnoise(p);
    return v / 0.9375;
  }

  vec2 rotate2d(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  }

  // Center-shifted ray-sphere intersection to eliminate cancellation at Milky Way overview distances
  vec2 intersectSphere(vec3 ro, vec3 rd, float radius) {
    float b = dot(ro, rd);
    vec3 perp = ro - rd * b;
    float h2 = radius * radius - dot(perp, perp);
    if (h2 < 0.0) {
      return vec2(1.0, -1.0);
    }
    float h = sqrt(max(h2, 0.0));
    return vec2(-b - h, -b + h);
  }

  // Exact Schwarzschild null geodesic acceleration (Binet vector form: d^2p/dl^2 = -1.5 * rs * h^2 * p / r^5)
  vec3 gravAccel(vec3 p, float h2, float rs) {
    float minR2 = max(rs * rs * 0.25, 0.0001);
    float r2 = max(dot(p, p), minR2);
    float invR = 1.0 / sqrt(r2);
    float invR2 = invR * invR;
    float invR5 = invR2 * invR2 * invR;
    return p * (-1.5 * rs * h2 * invR5);
  }

  // Multi-spectral emission ramps matching Ref 1 fiery amber-gold/crimson palette in VIS
  vec3 spectralRamp(float heat, float cosApproach, int mode) {
    float h = clamp(heat, 0.0, 2.2);
    if (mode == 1) {
      // IR: dust-piercing deep maroon -> burnt copper -> fiery orange -> pale hot amber
      vec3 c0 = vec3(0.24, 0.028, 0.006);
      vec3 c1 = vec3(0.92, 0.24, 0.032);
      vec3 c2 = vec3(1.0, 0.56, 0.12);
      vec3 c3 = vec3(1.0, 0.90, 0.62);
      vec3 col = mix(c0, c1, smoothstep(0.0, 0.40, h));
      col = mix(col, c2, smoothstep(0.32, 0.88, h));
      col = mix(col, c3, smoothstep(0.84, 1.58, h));
      return col;
    } else if (mode == 2) {
      // RADIO: polarized synchrotron indigo/magenta (receding) -> electric cyan-white (approaching)
      float app = clamp(cosApproach * 0.5 + 0.5, 0.0, 1.0);
      vec3 cRec = mix(vec3(0.07, 0.025, 0.34), vec3(0.76, 0.14, 0.96), smoothstep(0.0, 0.88, h));
      vec3 cApp = mix(vec3(0.03, 0.40, 0.86), vec3(0.18, 0.94, 1.0), smoothstep(0.0, 0.82, h));
      vec3 col = mix(cRec, cApp, smoothstep(0.10, 0.88, app));
      col = mix(col, vec3(0.88, 0.98, 1.0), smoothstep(0.96, 1.75, h));
      return col;
    } else {
      // VIS (Ref 1): deep espresso-crimson rifts -> burnt orange -> rich solar gold -> blazing cream white-gold
      vec3 c0 = vec3(0.24, 0.032, 0.006);
      vec3 c1 = vec3(0.86, 0.25, 0.038);
      vec3 c2 = vec3(1.0, 0.56, 0.13);
      vec3 c3 = vec3(1.0, 0.83, 0.44);
      vec3 c4 = vec3(1.0, 0.96, 0.84);
      vec3 col = mix(c0, c1, smoothstep(0.0, 0.30, h));
      col = mix(col, c2, smoothstep(0.24, 0.62, h));
      col = mix(col, c3, smoothstep(0.56, 1.02, h));
      col = mix(col, c4, smoothstep(0.94, 1.56, h));
      return col;
    }
  }

  vec3 photonRingColor(float prograde, int mode) {
    if (mode == 1) {
      return mix(vec3(0.94, 0.32, 0.06), vec3(1.0, 0.78, 0.40), smoothstep(-0.85, 0.85, prograde));
    } else if (mode == 2) {
      return mix(vec3(0.76, 0.18, 0.98), vec3(0.28, 0.95, 1.0), smoothstep(-0.85, 0.75, prograde));
    }
    return mix(vec3(0.96, 0.46, 0.12), vec3(1.0, 0.95, 0.78), smoothstep(-0.78, 0.82, prograde));
  }

  // Evaluates relativistic Doppler beaming + gravitational redshift at disk point pos
  void computeRelativisticFactors(
    vec3 pos,
    vec3 rayDir,
    float r,
    out float cosApproach,
    out float doppler,
    out float beaming
  ) {
    float rs = max(uHorizonRadius, 0.001);
    float beta = clamp(sqrt(max(0.5 * rs / max(r - 0.5 * rs, rs * 0.62), 0.0)), 0.0, 0.58);
    float gGrav = sqrt(clamp(1.0 - rs / max(r, rs * 1.05), 0.14, 1.0));
    vec3 gasDir = normalize(vec3(pos.z, 0.0, -pos.x) + vec3(0.00001, 0.0, 0.0));
    vec3 safeRay = normalize(rayDir + vec3(0.0, 0.0, 0.00001));
    cosApproach = dot(gasDir, -safeRay);
    float invGamma = sqrt(max(1.0 - beta * beta, 0.01));
    doppler = clamp((gGrav * invGamma) / max(1.0 - beta * cosApproach, 0.25), 0.34, 2.38);
    beaming = clamp(pow(max(doppler, 0.0001), 2.48), 0.28, 3.85);
  }

  // High-contrast fiery fibrous spiral plasma sheet with active logarithmic radial inflow
  vec4 samplePlasmaSheet(vec3 hitPos, vec3 rayDir, float r, float rInner, float effOuter, float boost, float isArch) {
    float rs = max(uHorizonRadius, 0.001);
    float outerSafe = max(effOuter, rInner + 0.1);
    float radNorm = clamp((r - rInner) / max(outerSafe - rInner, 0.001), 0.0, 1.0);
    float rNorm = max(r / rs, 0.5);

    float innerFade = smoothstep(rInner * 0.94, rInner + max(uIscoRadius - rInner, 0.1) * 1.02 + rs * 0.14, r);
    // Feathery ragged outer spiral taper blending into surrounding core-nebula funnel
    float outerFade = 1.0 - smoothstep(0.42, 1.0, radNorm);
    float radialMask = innerFade * outerFade;
    if (radialMask < 0.002) {
      return vec4(0.0);
    }

    // Dual-phase inward logarithmic advection: glowing lanes accelerate inward perpetually without over-winding
    float cycle = 14.0;
    float p1 = fract(uTime / cycle);
    float p2 = fract(uTime / cycle + 0.5);
    float w1 = 1.0 - abs(p1 * 2.0 - 1.0);
    float w2 = 1.0 - w1;

    float logR = log(max(rNorm, 0.0001));
    float omega = clamp(2.15 * pow(max(rNorm, 0.0001), -1.35), 0.14, 2.25);
    // radialPull pushes concentric lanes & filaments straight inward; +twist drives CCW trailing rotation
    float radialPull1 = logR + p1 * 0.52;
    float radialPull2 = logR + p2 * 0.52;
    float twist1 = -5.8 * logR + uTime * 0.18 + p1 * omega * 2.8;
    float twist2 = -5.8 * logR + uTime * 0.18 + p2 * omega * 2.8;

    vec2 baseXZ = hitPos.xz / outerSafe;
    vec2 uv1 = rotate2d(baseXZ, twist1);
    vec2 uv2 = rotate2d(baseXZ, twist2);

    float n1 = fbm4(uv1 * 5.2 + vec2(0.0, radialPull1 * 1.4));
    float n2 = fbm4(uv2 * 5.2 + vec2(7.3, radialPull2 * 1.4 + 3.1));
    float macro = n1 * w1 + n2 * w2;

    float d1 = vnoise(uv1 * 11.5 + vec2(2.4, -1.7));
    float d2 = vnoise(uv2 * 11.5 + vec2(-3.6, 5.1));
    float fine = d1 * w1 + d2 * w2;

    // Dramatic concentric fiery filaments separated by dark spiral rifts (zero atan seam)
    float warp1 = (n1 - 0.5) * 1.05;
    float warp2 = (n2 - 0.5) * 1.05;
    float laneA = 0.5 + 0.5 * sin(radialPull1 * 34.0 + warp1 * 6.0 + d1 * 2.8);
    float laneB = 0.5 + 0.5 * sin(radialPull2 * 34.0 + warp2 * 6.0 + d2 * 2.8);
    float primaryLanes = laneA * w1 + laneB * w2;

    float hairA = 0.5 + 0.5 * sin(radialPull1 * 68.0 - warp1 * 4.2 + n1 * 7.2);
    float hairB = 0.5 + 0.5 * sin(radialPull2 * 68.0 - warp2 * 4.2 + n2 * 7.2);
    float fineHairs = hairA * w1 + hairB * w2;

    float rawFibers = mix(primaryLanes, fineHairs, 0.42);
    float fibers = pow(max(rawFibers, 0.0001), 1.62);
    // Dark espresso spiral gaps between glowing incandescent braids
    float riftMask = mix(0.24, 1.0, smoothstep(0.18, 0.66, macro * 0.62 + primaryLanes * 0.38));

    // Hot magnetic flare knots whipping along inner spiral arms
    float ridge = pow(max(1.0 - abs(macro * 2.0 - 1.0), 0.0001), 2.5);
    float hotSpot = ridge * (0.45 + 0.55 * fine) * (1.0 - smoothstep(0.04, 0.72, radNorm));

    // Outer ragged wisps keep dark space visible between feathery plasma arms
    float outerWisps = mix(1.0, smoothstep(0.22, 0.74, macro * 0.68 + primaryLanes * 0.32), smoothstep(0.42, 0.96, radNorm));
    float effectiveMask = radialMask * outerWisps;
    if (effectiveMask < 0.002) {
      return vec4(0.0);
    }

    float filament = clamp((fibers * 0.78 + macro * 0.28 + hotSpot * 0.52) * riftMask, 0.0, 1.55);

    // Rich temperature gradient peaking strongly along inner edge and fiery arch bands
    float tempProfile = pow(max(1.0 - radNorm, 0.0001), 1.18) * (0.82 + 0.32 * smoothstep(0.0, 0.14, radNorm));
    tempProfile = clamp(tempProfile * (0.58 + 0.68 * fibers + 0.44 * hotSpot) * mix(0.55, 1.0, riftMask), 0.0, 1.65);

    float cosApproach;
    float doppler;
    float beaming;
    computeRelativisticFactors(hitPos, rayDir, r, cosApproach, doppler, beaming);

    float heat = tempProfile * pow(max(doppler, 0.0001), 1.08) * (0.72 + 0.56 * filament);
    vec3 col = spectralRamp(heat, cosApproach, uSpectralMode);
    if (uSpectralMode == 0) {
      // Subtle extreme-Doppler incandescent ionization lift on approaching inner lip
      float hotRim = smoothstep(1.68, 2.25, doppler) * (1.0 - smoothstep(0.08, 0.42, radNorm));
      col = mix(col, vec3(1.0, 0.97, 0.90), hotRim * 0.36);
    }

    // Slight grazing thickening & extra golden veil richness on lensed upper/lower arches
    float grazing = clamp(0.48 / max(abs(rayDir.y), 0.24), 0.88, 1.62);
    float archLift = mix(1.0, 1.18, isArch);
    float luminance = (0.34 + tempProfile * 1.28) * beaming * (0.42 + 0.82 * filament) * grazing * boost * archLift;

    // Bright incandescent pinch hugging the inner plunging lip
    float rimD = (radNorm - 0.07) / 0.11;
    float innerRim = exp(-(rimD * rimD)) * 0.42;
    luminance += innerRim * beaming * (0.65 + 0.35 * macro);

    float alpha = clamp(effectiveMask * (0.28 + 0.68 * filament) * (0.72 + 0.28 * hotSpot + 0.16 * isArch), 0.0, 0.94);
    return vec4(col * luminance * effectiveMask, alpha);
  }

  // Volumetric slab plasma around y = 0 giving soft golden veil thickness to disk & lensed arches
  vec4 samplePlasmaVolume(vec3 pos, vec3 rayDir, float r, float rInner, float effOuter, float halfH, float rsEff) {
    float outerSafe = max(effOuter, rInner + 0.1);
    float radNorm = clamp((r - rInner) / max(outerSafe - rInner, 0.001), 0.0, 1.0);
    float innerFade = smoothstep(rInner * 0.90, rInner + max(uIscoRadius - rInner, 0.1) * 1.05 + rsEff * 0.22, r);
    float outerFade = 1.0 - smoothstep(0.38, 1.0, radNorm);
    float radialMask = innerFade * outerFade;
    if (radialMask < 0.003) {
      return vec4(0.0);
    }

    float yNorm = abs(pos.y) / max(halfH, 0.001);
    float vertFalloff = exp(-3.1 * yNorm * yNorm);
    if (vertFalloff < 0.01) {
      return vec4(0.0);
    }

    float rNorm = max(r / max(uHorizonRadius, 0.001), 0.5);
    float logR = log(max(rNorm, 0.0001));
    float swirl = -4.9 * logR + uTime * 0.18;
    vec2 uv = rotate2d(pos.xz / outerSafe, swirl) * 4.6 + vec2(0.0, pos.y * 0.045);
    float turb = fbm2(uv);
    float striated = 0.5 + 0.5 * sin(logR * 24.0 + turb * 4.8);
    float filament = mix(turb, striated, 0.36);

    float cosApproach;
    float doppler;
    float beaming;
    computeRelativisticFactors(pos, rayDir, r, cosApproach, doppler, beaming);

    float tempProfile = pow(max(1.0 - radNorm, 0.0001), 1.38);
    float heat = tempProfile * pow(max(doppler, 0.0001), 1.04) * (0.56 + 0.68 * filament);
    vec3 col = spectralRamp(heat, cosApproach, uSpectralMode);

    float density = radialMask * vertFalloff * (0.24 + 0.76 * filament);
    float lum = (0.28 + tempProfile * 0.80) * beaming;
    return vec4(col * lum, density);
  }

  // Subtle warm amber galactic nucleus glow used at Milky Way overview distances (~9600 units)
  // Capped low so stacking additively over milkyWay.discMesh + bulge never blows out like a Sun
  vec3 distantCoreGlow(float bNorm, int mode, float camDist) {
    float core = exp(-bNorm * bNorm * 18.0) * 0.20;
    float halo = exp(-bNorm * bNorm * 4.2) * 0.08;
    float wide = exp(-bNorm * 3.4) * 0.025;
    float edgeFade = 1.0 - smoothstep(0.92, 1.62, bNorm);
    float overviewDim = mix(1.0, 0.38, smoothstep(2200.0, 3400.0, camDist));
    float intensity = (core + halo + wide) * edgeFade * overviewDim;

    if (mode == 1) {
      return mix(vec3(0.86, 0.36, 0.10), vec3(1.0, 0.72, 0.38), smoothstep(0.05, 0.20, core)) * intensity;
    } else if (mode == 2) {
      return mix(vec3(0.20, 0.44, 0.88), vec3(0.55, 0.86, 1.0), smoothstep(0.05, 0.20, core)) * intensity;
    }
    return mix(vec3(0.86, 0.50, 0.18), vec3(1.0, 0.78, 0.44), smoothstep(0.05, 0.20, core)) * intensity;
  }

  void main() {
    float camDist = max(uCamDist, 0.001);
    vec3 ro = uLocalCamPos;
    vec3 rawDir = vLocalPosition - ro;
    float rawLen = max(length(rawDir), 0.0001);
    vec3 rd = rawDir / rawLen;

    float outerBase = max(uOuterRadius, 1.0);
    float effOuter = outerBase * 1.32;
    float boundR = max(uBoundRadius, outerBase * 1.65);
    vec2 hitBounds = intersectSphere(ro, rd, boundR);
    if (hitBounds.x > hitBounds.y || hitBounds.y < 0.0) {
      discard;
    }

    float tStart = max(hitBounds.x, 0.0);
    float farFade = smoothstep(1050.0, 2250.0, camDist);

    // Conserved asymptotic angular momentum vector & Kerr-inspired prograde/retrograde asymmetry
    vec3 hVec = cross(ro, rd);
    float h2 = dot(hVec, hVec);
    float b = sqrt(max(h2, 0.0));
    float prograde = clamp(-hVec.y / max(b, 0.001), -1.0, 1.0);
    float rs = max(uHorizonRadius, 0.001);
    float rsEff = rs * (1.0 - 0.07 * prograde);
    float rsAbsorb = rsEff * 1.03;
    float bCrit = B_CRIT_FACTOR * rsEff;
    float rInner = max(rs * 1.92, uIscoRadius * 0.80);
    float approxPixelB = max(camDist * 0.00135, 0.04);

    // Analytic far-field black hole silhouette (keeps pitch-black event horizon + crisp photon ring visible at ANY zoom-out!)
    float farShadowR = bCrit * 0.98;
    float farEdge = min(max(approxPixelB * 0.85, rsEff * 0.06), farShadowR * 0.34);
    float farShadowAlpha = 1.0 - smoothstep(farShadowR - farEdge, farShadowR + farEdge, b);
    float farRingW = max(rsEff * 0.085, approxPixelB * 1.35);
    float dFarRing = (b - bCrit) / farRingW;
    float farRingPeak = exp(-dFarRing * dFarRing);
    float farDoppler = mix(0.62, 1.42, smoothstep(-0.82, 0.82, prograde));
    vec3 farRingCol = photonRingColor(prograde, uSpectralMode) * farRingPeak * farDoppler * 0.62;
    vec3 farGlow = clamp(distantCoreGlow(b / outerBase, uSpectralMode, camDist), vec3(0.0), vec3(0.24));
    // Keep outer glow strictly outside shadow so the center stays pure #000000 black, never a bright star
    vec3 farOutsideRgb = farGlow * (1.0 - farShadowAlpha) + farRingCol;
    vec3 farRgb = clamp(mix(farOutsideRgb, vec3(0.0), farShadowAlpha * 0.98), vec3(0.0), vec3(0.76));
    float farAlpha = clamp(max(farShadowAlpha, farRingPeak * 0.86), 0.0, 1.0);

    // At far Milky Way overview distances, skip expensive raymarching while preserving the black hole silhouette
    if (farFade >= 0.999) {
      gl_FragColor = vec4(farRgb, farAlpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }

    vec3 p = ro + rd * tStart;
    vec3 v = rd;
    vec3 a = gravAccel(p, h2, rsEff);

    vec3 col = vec3(0.0);
    float transmittance = 1.0;
    float minR = length(p);
    float tAtClosest = 1.0;
    bool hitHorizon = false;
    int crossCount = 0;

    for (int i = 0; i < MAX_STEPS; i++) {
      float r = length(p);
      if (r <= rsAbsorb) {
        hitHorizon = true;
        break;
      }
      if (i > 1 && r > boundR * 1.02 && dot(p, v) > 0.0) {
        break;
      }
      if (transmittance < 0.008) {
        break;
      }

      if (r < minR) {
        minR = r;
        tAtClosest = transmittance;
      }

      // Adaptive step size keeping tight resolution near photon sphere & equatorial plane
      float vLen = max(length(v), 0.001);
      float diskDist = abs(p.y);
      float dsSphere = max(rsEff * 0.19, r * 0.12);
      float dsDisk = max(rsEff * 0.21, diskDist * 0.44);
      float ds = min(dsSphere, dsDisk);
      if (r > effOuter * 1.02) {
        ds = max(ds, (r - effOuter) * 0.46 + rsEff * 0.28);
      }
      ds = clamp(ds, rsEff * 0.18, effOuter * 0.22);
      float dt = ds / vLen;

      // Velocity Verlet symplectic step preserves curved photon orbits accurately
      vec3 pNext = p + v * dt + 0.5 * a * (dt * dt);
      vec3 aNext = gravAccel(pNext, h2, rsEff);
      vec3 vNext = v + 0.5 * (a + aNext) * dt;

      // Check segment midpoint for volumetric disk thickness & faint RADIO polar plume
      vec3 pMid = 0.5 * (p + pNext);
      float rMid = length(pMid);
      if (rMid >= rInner * 0.90 && rMid <= effOuter) {
        float radNorm = clamp((rMid - rInner) / max(effOuter - rInner, 0.001), 0.0, 1.0);
        float halfH = rsEff * (0.16 + 0.48 * pow(max(radNorm, 0.0001), 0.72)) * (1.0 - 0.34 * smoothstep(0.72, 1.0, radNorm));
        if (abs(pMid.y) < halfH * 2.2) {
          vec3 rayMid = normalize(0.5 * (v + vNext) + vec3(0.0, 0.0, 0.00001));
          vec4 vol = samplePlasmaVolume(pMid, rayMid, rMid, rInner, effOuter, halfH, rsEff);
          if (vol.a > 0.001) {
            float stepTau = vol.a * (ds / max(rsEff, 0.001)) * 0.34;
            float stepAlpha = 1.0 - exp(-stepTau);
            col += transmittance * vol.rgb * stepAlpha * 1.24;
            transmittance *= (1.0 - stepAlpha);
          }
        }
      }

      // Faint polarized synchrotron polar plume exclusively in RADIO spectral mode
      if (uSpectralMode == 2 && rMid > rsEff * 1.55 && rMid < effOuter * 1.05) {
        float polar = abs(pMid.y) / max(rMid, 0.001);
        float cone = smoothstep(0.72, 0.985, polar);
        if (cone > 0.01) {
          float plumeFade = smoothstep(rsEff * 1.55, rsEff * 3.0, rMid) * (1.0 - smoothstep(effOuter * 0.45, effOuter * 1.05, rMid));
          float plume = cone * plumeFade * (ds / max(effOuter, 1.0)) * 0.40;
          vec3 plumeCol = mix(vec3(0.55, 0.14, 0.98), vec3(0.14, 0.88, 1.0), smoothstep(0.78, 0.98, polar));
          col += transmittance * plumeCol * plume;
        }
      }

      // Exact equatorial plane-crossing detection for direct disk (n=0) & broad textured lensed arches (n>=1)
      bool crossed = (p.y > 0.0 && pNext.y <= 0.0) || (p.y < 0.0 && pNext.y >= 0.0) || (i == 0 && p.y == 0.0);
      if (crossed) {
        float denom = max(abs(p.y) + abs(pNext.y), 0.0001);
        float frac = clamp(abs(p.y) / denom, 0.0, 1.0);
        vec3 hitPos = mix(p, pNext, frac);
        float rHit = length(hitPos.xz);
        if (rHit >= rInner * 0.94 && rHit <= effOuter) {
          vec3 hitDir = normalize(mix(v, vNext, frac) + vec3(0.0, 0.0, 0.00001));
          // Flag far-side lensed crossings behind origin (z < 0) so upper/lower veils carry rich Ref 1 breadth
          float isArch = (hitPos.z < 0.0 || crossCount > 0) ? 1.0 : 0.0;
          float orderBoost = crossCount == 0 ? 1.0 : (crossCount == 1 ? 1.38 : 1.65);
          vec4 sheet = samplePlasmaSheet(hitPos, hitDir, rHit, rInner, effOuter, orderBoost, isArch);
          if (sheet.a > 0.001) {
            col += transmittance * sheet.rgb * sheet.a;
            transmittance *= (1.0 - sheet.a * 0.80);
            crossCount += 1;
          }
        }
      }

      p = pNext;
      v = vNext;
      a = aNext;
    }

    // Analytical razor-sharp primary photon ring + crisp n=1 sub-ring gleam + outer Einstein halo
    float ringW = max(rsEff * 0.034, approxPixelB * 0.92);
    float dCrit = (b - bCrit) / ringW;
    float dSub = (b - bCrit * 1.024) / max(ringW * 0.58, 0.02);
    float nearPhotonSphere = 1.0 - smoothstep(rsEff * 1.55, rsEff * 3.15, minR);
    float ringPeak = exp(-dCrit * dCrit);
    float subRing = exp(-dSub * dSub) * 0.48;
    float outsideOnly = smoothstep(-0.32, 0.14, dCrit);
    float outerHalo = exp(-max(b - bCrit, 0.0) / max(rsEff * 0.21, 0.1)) * outsideOnly * 0.38;

    // Animated azimuthal caustic scintillation along photon sphere using 3D impact direction (seam-free)
    vec3 roPerp = ro - rd * dot(ro, rd);
    vec3 perpNorm = roPerp / max(length(roPerp), 0.001);
    vec2 ringNuv = rotate2d(perpNorm.xy + vec2(perpNorm.z * 0.6, -perpNorm.z * 0.4), uTime * 0.28);
    float caustic = 0.80 + 0.24 * vnoise(ringNuv * 5.2) + 0.16 * vnoise(ringNuv * 11.4 + vec2(uTime * 0.16, -uTime * 0.12));

    float ringDoppler = mix(0.58, 1.62, smoothstep(-0.82, 0.82, prograde));
    float ringStrength = ((ringPeak * 2.55 + subRing * 1.45) + outerHalo * 1.02) * ringDoppler * caustic * nearPhotonSphere;
    vec3 ringCol = photonRingColor(prograde, uSpectralMode) * ringStrength;

    float ringAlpha = clamp(((ringPeak + subRing * 0.55) * 0.92 + outerHalo * 0.34) * nearPhotonSphere * tAtClosest, 0.0, 1.0);
    col += tAtClosest * ringCol;

    // Solid pitch-black event horizon occlusion (alpha = 1.0, zero background bleed)
    float bhAlpha = hitHorizon ? 1.0 : clamp((1.0 - transmittance) + ringAlpha * transmittance, 0.0, 1.0);

    // Smoothly attenuate HDR intensity & cap peak (hue-preserving) before stacking over milkyWay.discMesh
    float heroAtten = mix(0.30, 1.0, 1.0 - smoothstep(580.0, 1450.0, camDist));
    vec3 outRgb = max(col * heroAtten, vec3(0.0));
    float peak = max(max(outRgb.r, outRgb.g), outRgb.b);
    float cap = mix(0.32, 10.0, 1.0 - smoothstep(620.0, 1650.0, camDist));
    if (peak > cap) {
      outRgb *= cap / max(peak, 0.0001);
    }
    float outAlpha = clamp(bhAlpha, 0.0, 1.0);

    // Smooth crossfade to analytic far-field black hole silhouette (keeps shadow & photon ring visible, no bright star-only dot)
    if (farFade > 0.001) {
      outRgb = mix(outRgb, farRgb, farFade);
      outAlpha = mix(outAlpha, farAlpha, farFade);
    }

    // Premultiplied-alpha output paired with CustomBlending(ONE, ONE_MINUS_SRC_ALPHA)
    gl_FragColor = vec4(outRgb, outAlpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const S_CLUSTER_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aOrbitalData;
  attribute vec4 aStarData;

  uniform float uTime;
  uniform vec3 uLocalCamPos;
  uniform float uCamDist;
  uniform float uHorizonRadius;
  uniform float uOuterRadius;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  vec3 blackbodyColor(float kelvin) {
    float t = clamp(kelvin, 2200.0, 38000.0) / 100.0;
    vec3 color;
    if (t <= 66.0) {
      color.r = 1.0;
      color.g = clamp(99.47 * log(max(t, 0.0001)) - 161.12, 0.0, 255.0) / 255.0;
      color.b = t <= 19.0 ? 0.0 : clamp(138.52 * log(max(t - 10.0, 0.0001)) - 305.04, 0.0, 255.0) / 255.0;
    } else {
      color.r = clamp(pow(max((t - 60.0) / 100.0, 0.0001), -0.1332) * 1.29, 0.0, 1.0);
      color.g = clamp(288.12 * pow(max(t - 60.0, 0.0001), -0.0755), 0.0, 255.0) / 255.0;
      color.b = 1.0;
    }
    return clamp(color, 0.0, 1.0);
  }

  void main() {
    float semiMajor = aOrbitalData.x;
    float inc = aOrbitalData.y;
    float nodeAngle = aOrbitalData.z;
    float ecc = aOrbitalData.w;

    float phaseSeed = aStarData.x;
    float baseSize = aStarData.y;
    float tempKelvin = aStarData.z;
    float orbitSpeed = aStarData.w;

    float theta = phaseSeed * 6.2831853 + uTime * orbitSpeed;
    // Clamp periapsis outside the event horizon shadow silhouette
    float minPeri = uHorizonRadius * 3.05;
    float rOrb = max(minPeri, semiMajor * (1.0 - ecc * ecc) / max(1.0 + ecc * cos(theta), 0.15));

    // Rotate inclined ellipse cleanly into local disk space
    vec3 orb = vec3(rOrb * cos(theta), 0.0, rOrb * sin(theta));
    float ci = cos(inc);
    float si = sin(inc);
    vec3 tilted = vec3(orb.x, orb.z * si, orb.z * ci);
    float cn = cos(nodeAngle);
    float sn = sin(nodeAngle);
    vec3 localPos = vec3(cn * tilted.x - sn * tilted.z, tilted.y, sn * tilted.x + cn * tilted.z);

    vec4 mvPosition = modelViewMatrix * vec4(localPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Exact shadow occlusion: hide S-stars passing behind the black hole shadow disc
    vec3 toStar = localPos - uLocalCamPos;
    float distToStar = max(length(toStar), 0.001);
    vec3 rayDir = toStar / distToStar;
    float projBH = dot(-uLocalCamPos, rayDir);
    float shadowOcclusion = 1.0;
    if (projBH > 0.0 && projBH < distToStar) {
      vec3 closest = uLocalCamPos + rayDir * projBH;
      float impact = length(closest);
      shadowOcclusion = smoothstep(uHorizonRadius * 2.48, uHorizonRadius * 2.74, impact);
    }

    float overviewFade = 1.0 - smoothstep(820.0, 1780.0, uCamDist);
    float proximity = 1.0 - clamp((rOrb - minPeri) / max(uOuterRadius * 2.1, 1.0), 0.0, 1.0);
    vec3 col = blackbodyColor(mix(tempKelvin, 28000.0, proximity * 0.22));

    float vTheta = theta + 1.5707963;
    vec3 velOrb = vec3(cos(vTheta), 0.0, sin(vTheta));
    vec3 velTilted = vec3(velOrb.x, velOrb.z * si, velOrb.z * ci);
    vec3 velLocal = vec3(cn * velTilted.x - sn * velTilted.z, velTilted.y, sn * velTilted.x + cn * velTilted.z);
    float dopplerCos = dot(normalize(velLocal + vec3(0.00001, 0.0, 0.0)), -rayDir);
    float dopplerBoost = clamp(1.0 + dopplerCos * 0.24 * proximity, 0.72, 1.32);

    vColor = col * (0.95 + proximity * 0.50) * dopplerBoost;
    vAlpha = (0.45 + 0.55 * (0.35 + proximity * 0.65)) * shadowOcclusion * overviewFade;

    float viewDist = max(1.0, -mvPosition.z);
    float ptSize = (baseSize * uPixelRatio * 140.0) / viewDist;
    gl_PointSize = clamp(ptSize, 1.0, 4.8) * (shadowOcclusion > 0.01 && overviewFade > 0.005 ? 1.0 : 0.0);
  }
`;

const S_CLUSTER_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform int uSpectralMode;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) {
      discard;
    }

    vec2 coord = gl_PointCoord - vec2(0.5);
    float distSq = dot(coord, coord);
    if (distSq > 0.25) {
      discard;
    }

    float core = exp(-42.0 * distSq);
    float halo = exp(-11.0 * sqrt(max(distSq, 0.0)));
    float intensity = core * 0.92 + halo * 0.24;

    vec3 finalColor = vColor;
    if (uSpectralMode == 1) {
      float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
      finalColor = mix(vec3(0.95, 0.42, 0.10), vec3(1.0, 0.88, 0.60), core) * (0.75 + lum * 0.65);
    } else if (uSpectralMode == 2) {
      float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
      finalColor = mix(vec3(0.18, 0.68, 1.0), vec3(0.84, 0.96, 1.0), core) * (0.65 + lum * 0.60);
    }

    finalColor = clamp(finalColor * intensity, vec3(0.0), vec3(4.0));
    gl_FragColor = vec4(finalColor, clamp(vAlpha * intensity, 0.0, 1.0));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Spaghettified tidal gas/dust & plasma infall stream spiraling inward into ISCO
const INFALL_STREAM_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aStreamOrb;
  attribute vec4 aStreamData;

  uniform float uTime;
  uniform vec3 uLocalCamPos;
  uniform float uCamDist;
  uniform float uHorizonRadius;
  uniform float uIscoRadius;
  uniform float uPixelRatio;
  uniform float uAspect;

  varying vec2 vVelDir;
  varying float vStretch;
  varying float vHeat;
  varying float vAlpha;

  vec3 evalInfallPos(float cycle, float rMin, float rMax, float yAmp, float nodeAngle, float swirlSeed) {
    float cSafe = clamp(cycle, 0.0005, 1.0);
    // Free-fall gravitational radius power law accelerates inward steeply as cycle -> 0
    float r = rMin + pow(max(cSafe, 0.0001), 0.68) * max(rMax - rMin, 1.0);
    // Decreasing theta orbits CCW from +Y, matching disk gasDir & bottom-left Doppler beaming
    float swirl = swirlSeed * (1.0 - pow(max(cSafe, 0.0001), 0.44));
    float theta = nodeAngle - uTime * 0.045 - swirl;
    // Gas funnel flattens smoothly into the accretion disk plane as it plunges inward
    float y = yAmp * pow(max(cSafe, 0.0001), 0.72) * (0.65 + 0.35 * sin(theta * 0.5));
    return vec3(r * cos(theta), y, r * sin(theta));
  }

  void main() {
    float rMax = aStreamOrb.x;
    float yAmp = aStreamOrb.y;
    float nodeAngle = aStreamOrb.z;
    float swirlSeed = aStreamOrb.w;

    float phaseSeed = aStreamData.x;
    float baseSize = aStreamData.y;
    float fallSpeed = aStreamData.z;
    float hueSeed = aStreamData.w;

    float rMin = max(uHorizonRadius * 2.15, uIscoRadius * 0.86);
    float cycle = fract(phaseSeed - uTime * fallSpeed);
    float cycleNext = max(cycle - 0.0045, 0.0005);

    vec3 localPos = evalInfallPos(cycle, rMin, rMax, yAmp, nodeAngle, swirlSeed);
    vec3 localNext = evalInfallPos(cycleNext, rMin, rMax, yAmp, nodeAngle, swirlSeed);

    vec4 clipCur = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
    vec4 clipNext = projectionMatrix * modelViewMatrix * vec4(localNext, 1.0);
    vec4 mvPosition = modelViewMatrix * vec4(localPos, 1.0);
    gl_Position = clipCur;

    vec2 ndcCur = clipCur.xy / max(abs(clipCur.w), 0.001);
    vec2 ndcNext = clipNext.xy / max(abs(clipNext.w), 0.001);
    vec2 sDelta = (ndcNext - ndcCur) * vec2(max(uAspect, 0.25), 1.0);
    vec2 vDir = normalize(sDelta + vec2(0.00001, 0.0));
    // Flip Y because gl_PointCoord +Y points downward
    vVelDir = vec2(vDir.x, -vDir.y);

    // Exact ray-cylinder occlusion behind the pitch-black event horizon shadow
    vec3 toPart = localPos - uLocalCamPos;
    float distToPart = max(length(toPart), 0.001);
    vec3 rayDir = toPart / distToPart;
    float projBH = dot(-uLocalCamPos, rayDir);
    float shadowOcc = 1.0;
    if (projBH > 0.0 && projBH < distToPart) {
      vec3 closest = uLocalCamPos + rayDir * projBH;
      shadowOcc = smoothstep(uHorizonRadius * 2.48, uHorizonRadius * 2.74, length(closest));
    }

    float infallHeat = 1.0 - cycle;
    // Spaghettification stretches streaks much longer as matter whips into inner spiral
    vStretch = mix(2.2, 8.8, pow(max(infallHeat, 0.0001), 1.45));
    vHeat = clamp(infallHeat * 1.15 + hueSeed * 0.22 - 0.10, 0.0, 1.25);

    // Gentle Doppler brighten when approaching camera (bottom-left side)
    vec3 tangVel = normalize(localNext - localPos + vec3(0.00001, 0.0, 0.0));
    float dopplerCos = dot(tangVel, -rayDir);
    float dopplerBoost = clamp(1.0 + dopplerCos * 0.48 * (0.35 + 0.65 * infallHeat), 0.42, 1.65);

    float lifeFade = smoothstep(0.0, 0.14, cycle) * (1.0 - smoothstep(0.84, 1.0, cycle));
    float overviewFade = 1.0 - smoothstep(760.0, 1750.0, uCamDist);
    float brightness = (0.38 + 0.72 * infallHeat) * dopplerBoost;

    vAlpha = clamp(lifeFade * shadowOcc * overviewFade * brightness, 0.0, 1.0);

    float viewDist = max(1.0, -mvPosition.z);
    float ptSize = (baseSize * (1.0 + infallHeat * 1.45) * uPixelRatio * 280.0) / viewDist;
    gl_PointSize = clamp(ptSize, 2.0, 26.0) * (shadowOcc > 0.01 && overviewFade > 0.005 ? 1.0 : 0.0);
  }
`;

const INFALL_STREAM_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform int uSpectralMode;

  varying vec2 vVelDir;
  varying float vStretch;
  varying float vHeat;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.005) {
      discard;
    }

    vec2 p = gl_PointCoord - vec2(0.5);
    vec2 fwd = normalize(vVelDir + vec2(0.00001, 0.0));
    vec2 right = vec2(-fwd.y, fwd.x);
    float along = dot(p, fwd);
    float across = dot(p, right);

    float stretchSafe = max(vStretch, 1.0);
    // Anisotropic tapered streak aligned along the inward logarithmic spiral velocity
    float streak = exp(-(across * across * 165.0 + along * along * (28.0 / stretchSafe) * 1.8));
    // Slight brighter leading head racing inward toward the black hole
    float headBias = smoothstep(-0.35, 0.25, along);
    float intensity = streak * (0.68 + 0.42 * headBias);
    if (intensity < 0.01) {
      discard;
    }

    float h = clamp(vHeat, 0.0, 1.25);
    vec3 col;
    if (uSpectralMode == 1) {
      col = mix(vec3(0.88, 0.28, 0.04), vec3(1.0, 0.84, 0.48), smoothstep(0.10, 1.05, h));
    } else if (uSpectralMode == 2) {
      col = mix(vec3(0.32, 0.16, 0.96), vec3(0.24, 0.94, 1.0), smoothstep(0.08, 0.95, h));
    } else {
      // VIS: cool dusty slate-blue/amber far out -> fiery gold -> blazing cream white-gold near ISCO
      vec3 cOuter = vec3(0.52, 0.64, 0.88);
      vec3 cMid = vec3(1.0, 0.56, 0.16);
      vec3 cInner = vec3(1.0, 0.94, 0.76);
      col = mix(cOuter, cMid, smoothstep(0.05, 0.48, h));
      col = mix(col, cInner, smoothstep(0.48, 1.05, h));
    }

    vec3 outRgb = clamp(col * intensity * (0.85 + 0.65 * h), vec3(0.0), vec3(3.8));
    gl_FragColor = vec4(outRgb, clamp(vAlpha * intensity, 0.0, 0.95));

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createSCluster(
  horizonRadius: number,
  outerRadius: number
): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const count = 620;
  const rng = mulberry32(80274);
  const orbitalData = new Float32Array(count * 4);
  const starData = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    const ecc = 0.08 + rng() * 0.52;
    const minSemiMajor = (horizonRadius * 3.18) / Math.max(1.0 - ecc, 0.25);
    const semiMajor = minSemiMajor + Math.pow(rng(), 1.55) * (outerRadius * 2.15);
    const inc = (rng() - 0.5) * (rng() < 0.35 ? 0.55 : Math.PI * 0.92);
    const node = rng() * Math.PI * 2.0;

    orbitalData[i * 4] = semiMajor;
    orbitalData[i * 4 + 1] = inc;
    orbitalData[i * 4 + 2] = node;
    orbitalData[i * 4 + 3] = ecc;

    const phase = rng();
    const size = 0.42 + Math.pow(rng(), 2.2) * 0.92;
    const temp = rng() < 0.66 ? 11000 + rng() * 21000 : 3800 + rng() * 4800;
    const speed = 0.08 + (1.0 / Math.max(semiMajor / horizonRadius, 2.0)) * 1.45;

    starData[i * 4] = phase;
    starData[i * 4 + 1] = size;
    starData[i * 4 + 2] = temp;
    starData[i * 4 + 3] = speed;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("aOrbitalData", new THREE.BufferAttribute(orbitalData, 4));
  geometry.setAttribute("aStarData", new THREE.BufferAttribute(starData, 4));

  const material = new THREE.ShaderMaterial({
    vertexShader: S_CLUSTER_VERTEX_SHADER,
    fragmentShader: S_CLUSTER_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uLocalCamPos: { value: new THREE.Vector3(0, 0, 350) },
      uCamDist: { value: 350.0 },
      uHorizonRadius: { value: horizonRadius },
      uOuterRadius: { value: outerRadius },
      uPixelRatio: { value: Math.min(typeof window !== "undefined" ? window.devicePixelRatio : 1, 2.0) },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const points = new THREE.Points(geometry, material);
  points.name = "SClusterStars";
  points.frustumCulled = false;
  points.renderOrder = 3;

  return { points, material };
}

function createInfallStreams(
  horizonRadius: number,
  iscoRadius: number,
  outerRadius: number
): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const count = 1650;
  const rng = mulberry32(419023);
  const streamOrb = new Float32Array(count * 4);
  const streamData = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    // Tidal debris spiraling in from 2.6 * outerRadius right into ISCO
    const rMax = outerRadius * (1.28 + Math.pow(rng(), 0.85) * 1.32);
    const inMainFunnel = rng() < 0.78;
    const ySpread = inMainFunnel ? outerRadius * 0.14 : outerRadius * 0.42;
    const yAmp = (rng() - 0.5) * 2.0 * ySpread;
    const node = rng() * Math.PI * 2.0;
    const swirl = 5.2 + rng() * 3.8;

    streamOrb[i * 4] = rMax;
    streamOrb[i * 4 + 1] = yAmp;
    streamOrb[i * 4 + 2] = node;
    streamOrb[i * 4 + 3] = swirl;

    const phase = rng();
    const size = 1.6 + Math.pow(rng(), 1.8) * 3.2;
    const speed = 0.032 + rng() * 0.036;
    const hueSeed = rng();

    streamData[i * 4] = phase;
    streamData[i * 4 + 1] = size;
    streamData[i * 4 + 2] = speed;
    streamData[i * 4 + 3] = hueSeed;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("aStreamOrb", new THREE.BufferAttribute(streamOrb, 4));
  geometry.setAttribute("aStreamData", new THREE.BufferAttribute(streamData, 4));

  const material = new THREE.ShaderMaterial({
    vertexShader: INFALL_STREAM_VERTEX_SHADER,
    fragmentShader: INFALL_STREAM_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uLocalCamPos: { value: new THREE.Vector3(0, 0, 350) },
      uCamDist: { value: 350.0 },
      uHorizonRadius: { value: horizonRadius },
      uIscoRadius: { value: iscoRadius },
      uPixelRatio: { value: Math.min(typeof window !== "undefined" ? window.devicePixelRatio : 1, 2.0) },
      uAspect: { value: typeof window !== "undefined" ? window.innerWidth / Math.max(1, window.innerHeight) : 16 / 9 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const points = new THREE.Points(geometry, material);
  points.name = "TidalInfallStreams";
  points.frustumCulled = false;
  points.renderOrder = 3;

  return { points, material };
}

export function createSagittariusACore(options: BlackHoleOptions = {}): BlackHoleInstance {
  const group = new THREE.Group();
  group.name = "SagittariusACore";

  const horizonRadius = options.radius ?? 3.2;
  const iscoRadius = options.diskInnerRadius ?? 7.5;
  const outerRadius = options.diskOuterRadius ?? 28.0;
  const boundRadius = outerRadius * 1.65;

  // Locked coplanar with the flat horizontal Milky Way spiral disc in XZ (zero diagonal mismatch at any zoom)
  const diskGroup = new THREE.Group();
  diskGroup.name = "SagittariusADiskFrame";
  diskGroup.rotation.set(0.0, 0.0, 0.0);
  group.add(diskGroup);

  const blackHoleGeo = new THREE.SphereGeometry(boundRadius, 48, 32);
  const blackHoleMat = new THREE.ShaderMaterial({
    vertexShader: BLACK_HOLE_VERTEX_SHADER,
    fragmentShader: BLACK_HOLE_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uLocalCamPos: { value: new THREE.Vector3(0, 0, 350) },
      uCamDist: { value: 350.0 },
      uHorizonRadius: { value: horizonRadius },
      uIscoRadius: { value: iscoRadius },
      uOuterRadius: { value: outerRadius },
      uBoundRadius: { value: boundRadius },
      uSpectralMode: { value: 0 }
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendEquationAlpha: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor
  });

  const blackHoleMesh = new THREE.Mesh(blackHoleGeo, blackHoleMat);
  blackHoleMesh.name = "SagittariusAVolumetricCore";
  blackHoleMesh.renderOrder = 2;
  diskGroup.add(blackHoleMesh);

  const sCluster = createSCluster(horizonRadius, outerRadius);
  diskGroup.add(sCluster.points);

  const infallStreams = createInfallStreams(horizonRadius, iscoRadius, outerRadius);
  diskGroup.add(infallStreams.points);

  const localCamPos = new THREE.Vector3();

  return {
    group,
    update: (elapsed: number, cameraPosition: THREE.Vector3) => {
      // Keep diskGroup strictly coplanar with the flat XZ Milky Way disc across all zoom distances
      diskGroup.updateWorldMatrix(true, false);
      localCamPos.copy(cameraPosition);
      diskGroup.worldToLocal(localCamPos);
      const camDist = localCamPos.length();
      const aspect = typeof window !== "undefined" ? window.innerWidth / Math.max(1, window.innerHeight) : 16 / 9;

      blackHoleMat.uniforms.uTime.value = elapsed;
      blackHoleMat.uniforms.uLocalCamPos.value.copy(localCamPos);
      blackHoleMat.uniforms.uCamDist.value = camDist;

      sCluster.points.visible = camDist < 1800.0;
      if (sCluster.points.visible) {
        sCluster.material.uniforms.uTime.value = elapsed;
        sCluster.material.uniforms.uLocalCamPos.value.copy(localCamPos);
        sCluster.material.uniforms.uCamDist.value = camDist;
      }

      infallStreams.points.visible = camDist < 1770.0;
      if (infallStreams.points.visible) {
        infallStreams.material.uniforms.uTime.value = elapsed;
        infallStreams.material.uniforms.uLocalCamPos.value.copy(localCamPos);
        infallStreams.material.uniforms.uCamDist.value = camDist;
        infallStreams.material.uniforms.uAspect.value = aspect;
      }
    },
    setSpectralMode: (mode: number) => {
      const clampedMode = Math.max(0, Math.min(2, Math.round(mode)));
      blackHoleMat.uniforms.uSpectralMode.value = clampedMode;
      sCluster.material.uniforms.uSpectralMode.value = clampedMode;
      infallStreams.material.uniforms.uSpectralMode.value = clampedMode;
    }
  };
}
