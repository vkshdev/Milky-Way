import * as THREE from "three";
import type { EarthTextureBundle } from "./planet-textures.ts";

const NOISE_GLSL = /* glsl */ `
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * snoise(p);
      p = p * 2.05 + vec3(13.1, 7.7, 3.3);
      a *= 0.5;
    }
    return v * 0.5 + 0.5;
  }
`;

export function createSunMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = normalize(position);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}

      void main() {
        float t = uTime * 0.14;
        vec3 p = vLocalPos * 4.2 + vec3(t, -t * 0.6, t * 0.4);
        float warp = fbm3(p * 1.15);
        float gran = fbm3(p * 2.4 + vec3(warp * 1.25));
        float fine = fbm3(vLocalPos * 12.0 - vec3(t * 1.2));

        // Magnetic solar cells & dark sunspots
        float cell = smoothstep(0.28, 0.78, gran * 0.72 + fine * 0.28);
        float spotNoise = snoise(vLocalPos * 3.1 + vec3(0.0, t * 0.08, 0.0));
        float spot = 1.0 - smoothstep(0.56, 0.72, spotNoise) * 0.62;

        vec3 darkSpot = vec3(0.72, 0.18, 0.02);
        vec3 deepOrange = vec3(1.0, 0.44, 0.06);
        vec3 brightGold = vec3(1.0, 0.80, 0.24);
        vec3 hotWhite = vec3(1.0, 0.96, 0.78);

        vec3 col = mix(darkSpot, deepOrange, smoothstep(0.0, 0.38, cell));
        col = mix(col, brightGold, smoothstep(0.32, 0.72, cell));
        col = mix(col, hotWhite, smoothstep(0.66, 0.96, cell));
        col *= spot;

        // Realistic limb brightening/warm rim for HDR bloom pop
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = clamp(dot(normalize(vNormal), viewDir), 0.0001, 1.0);
        float rim = pow(max(1.0 - ndv, 0.0001), 2.2);
        vec3 rimTint = mix(vec3(1.0, 0.48, 0.08), vec3(1.0, 0.85, 0.42), ndv);
        col = mix(col * 1.38, rimTint * 1.55, rim * 0.45);
        col += vec3(1.0, 0.88, 0.56) * pow(ndv, 1.5) * 0.22;

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createEarthMaterial(bundle: EarthTextureBundle): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedo: { value: bundle.albedo },
      uNightLights: { value: bundle.nightLights },
      uSpecular: { value: bundle.specular },
      uSunWorldPos: { value: new THREE.Vector3(0, 0, 0) },
      uHeroLightDir: { value: new THREE.Vector3(-0.75, 0.28, 0.6).normalize() },
      uUseHeroLight: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform sampler2D uAlbedo;
      uniform sampler2D uNightLights;
      uniform sampler2D uSpecular;
      uniform vec3 uSunWorldPos;
      uniform vec3 uHeroLightDir;
      uniform float uUseHeroLight;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 sunDir = normalize(mix(normalize(uSunWorldPos - vWorldPos), normalize(uHeroLightDir), uUseHeroLight));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        float ndl = dot(N, sunDir);
        float dayMask = smoothstep(-0.18, 0.24, ndl);
        float diffuse = max(ndl, 0.0);

        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        float oceanSpec = texture2D(uSpecular, vUv).r;
        vec3 night = texture2D(uNightLights, vUv).rgb;

        // Subtle ambient blue earthshine on night side so continents stay legible
        vec3 dayColor = albedo * (0.20 + diffuse * 1.18);
        vec3 nightBase = albedo * 0.055;

        // Crisp golden ocean specular reflection on sunlit side
        vec3 halfVec = normalize(sunDir + viewDir);
        float spec = pow(max(dot(N, halfVec), 0.0001), 42.0) * oceanSpec * dayMask;
        dayColor += vec3(0.95, 0.96, 1.0) * spec * 0.85;

        // Subtle warm-amber atmospheric twilight scatter right along terminator
        float tTerm = ndl * 5.0;
        float terminator = exp(-(tTerm * tTerm));
        vec3 twilight = vec3(0.95, 0.45, 0.22) * terminator * 0.14;

        // Crisp glowing night-side city lights strictly on dark hemisphere
        float cityMask = smoothstep(0.14, -0.22, ndl);
        vec3 cityGlow = night * cityMask * 1.55;

        // Atmospheric Fresnel blue limb wrap matching Reference Image 3
        float fresnel = pow(max(1.0 - max(dot(N, viewDir), 0.0), 0.0001), 3.4);
        vec3 rimColor = vec3(0.30, 0.66, 1.0) * fresnel * (0.38 + dayMask * 0.92);

        vec3 finalColor = mix(nightBase, dayColor, dayMask) + twilight + cityGlow + rimColor;
        gl_FragColor = vec4(finalColor, 1.0);
      }
    `
  });
}

export function createEarthCloudsMaterial(cloudTexture: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uClouds: { value: cloudTexture },
      uSunWorldPos: { value: new THREE.Vector3(0, 0, 0) },
      uHeroLightDir: { value: new THREE.Vector3(-0.75, 0.28, 0.6).normalize() },
      uUseHeroLight: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform sampler2D uClouds;
      uniform vec3 uSunWorldPos;
      uniform vec3 uHeroLightDir;
      uniform float uUseHeroLight;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 tex = texture2D(uClouds, vUv);
        vec3 N = normalize(vWorldNormal);
        vec3 sunDir = normalize(mix(normalize(uSunWorldPos - vWorldPos), normalize(uHeroLightDir), uUseHeroLight));
        float ndl = dot(N, sunDir);
        float lit = 0.08 + smoothstep(-0.22, 0.35, ndl) * 1.05;
        vec3 cloudCol = mix(vec3(0.45, 0.56, 0.78), vec3(1.0, 0.99, 0.98), smoothstep(-0.1, 0.45, ndl));
        gl_FragColor = vec4(cloudCol * lit, tex.a * (0.28 + smoothstep(-0.3, 0.3, ndl) * 0.62));
      }
    `,
    transparent: true,
    depthWrite: false
  });
}

export function createAtmosphereMaterial(
  colorHex: string,
  intensity = 0.95,
  power = 3.2,
  backSide = false
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uIntensity: { value: intensity },
      uPower: { value: power }
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uPower;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = ${backSide ? "pow(max(0.0001, 0.68 - dot(-vNormal, viewDir)), uPower)" : "pow(max(1.0 - max(dot(vNormal, viewDir), 0.0), 0.0001), uPower)"};
        gl_FragColor = vec4(uColor * uIntensity * 1.15, clamp(fresnel * uIntensity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: backSide ? THREE.BackSide : THREE.FrontSide
  });
}

export function createPlanetRingMaterial(
  planetRadius: number,
  innerRadius: number,
  outerRadius: number,
  isUranus = false
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPlanetWorldPos: { value: new THREE.Vector3() },
      uSunWorldPos: { value: new THREE.Vector3() },
      uPlanetRadius: { value: planetRadius },
      uInnerRadius: { value: innerRadius },
      uOuterRadius: { value: outerRadius },
      uIsUranus: { value: isUranus ? 1.0 : 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      uniform vec3 uPlanetWorldPos;
      uniform vec3 uSunWorldPos;
      uniform float uPlanetRadius;
      uniform float uInnerRadius;
      uniform float uOuterRadius;
      uniform float uIsUranus;

      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      void main() {
        float r = length(vLocalPos.xy);
        float t = clamp((r - uInnerRadius) / (uOuterRadius - uInnerRadius), 0.0, 1.0);

        float alpha = 0.0;
        vec3 col = vec3(1.0);

        if (uIsUranus > 0.5) {
          float fine = 0.5 + 0.5 * sin(t * 95.0);
          float r1 = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.88, 1.0, t));
          float bandA = smoothstep(0.28, 0.34, t) * (1.0 - smoothstep(0.36, 0.42, t));
          float bandB = smoothstep(0.68, 0.74, t) * (1.0 - smoothstep(0.76, 0.82, t));
          alpha = r1 * (0.14 + fine * 0.08 + bandA * 0.24 + bandB * 0.32);
          col = mix(vec3(0.62, 0.84, 0.94), vec3(0.85, 0.96, 1.0), fine);
        } else {
          // Authentic Saturn multi-band profile: C ring -> B ring -> Cassini Division -> A ring -> Encke Gap -> F ring
          float ripples = 0.68 + 0.16 * sin(t * 140.0) + 0.10 * sin(t * 310.0) + 0.06 * sin(t * 520.0);
          float cRing = smoothstep(0.02, 0.08, t) * (1.0 - smoothstep(0.21, 0.25, t)) * 0.30;
          float bRing = smoothstep(0.23, 0.27, t) * (1.0 - smoothstep(0.56, 0.60, t)) * 0.92;
          float cassiniGap = 1.0 - smoothstep(0.57, 0.60, t) * (1.0 - smoothstep(0.65, 0.68, t)) * 0.94;
          float aRing = smoothstep(0.66, 0.70, t) * (1.0 - smoothstep(0.90, 0.94, t)) * 0.70;
          float enckeGap = 1.0 - smoothstep(0.855, 0.865, t) * (1.0 - smoothstep(0.875, 0.885, t)) * 0.88;
          float fDist = (t - 0.965) / 0.008;
          float fRing = exp(-(fDist * fDist)) * 0.35;

          alpha = clamp((cRing + bRing + aRing) * cassiniGap * enckeGap * ripples + fRing, 0.0, 0.96);

          vec3 cCol = vec3(0.56, 0.50, 0.43);
          vec3 bCol = vec3(0.95, 0.87, 0.72);
          vec3 aCol = vec3(0.79, 0.72, 0.61);
          col = mix(cCol, bCol, smoothstep(0.18, 0.32, t));
          col = mix(col, aCol, smoothstep(0.56, 0.70, t));
          col *= (0.86 + 0.14 * sin(t * 210.0));
        }

        if (alpha < 0.01) discard;

        // Analytical sphere-shadow cast by Saturn onto its rings away from the Sun
        vec3 toSun = normalize(uSunWorldPos - vWorldPos);
        vec3 oc = vWorldPos - uPlanetWorldPos;
        float proj = dot(oc, toSun);
        float shadow = 1.0;
        if (proj < 0.0) {
          float distSq = dot(oc, oc) - proj * proj;
          float rInner = uPlanetRadius * 0.96;
          float rOuter = uPlanetRadius * 1.03;
          shadow = smoothstep(rInner * rInner, rOuter * rOuter, distSq);
          shadow = mix(0.16, 1.0, shadow);
        }

        gl_FragColor = vec4(col * shadow * 1.08, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

export function createGravityGridMaterial(maxRadius = 405.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uColor: { value: new THREE.Color("#9a9fa8") },
      uWellColor: { value: new THREE.Color("#d4d8e0") },
      uMaxRadius: { value: maxRadius },
      uOpacity: { value: 0.42 },
      uLinearTarget: { value: 1.0 },
      uSunPos: { value: new THREE.Vector2(0, 0) },
      uJupiterPos: { value: new THREE.Vector2(50, -35) },
      uSaturnPos: { value: new THREE.Vector2(109, -6) },
      uEarthPos: { value: new THREE.Vector2(-7, 9) },
      uMarsPos: { value: new THREE.Vector2(1, 17) }
    },
    vertexShader: /* glsl */ `
      uniform float uMaxRadius;
      uniform vec2 uSunPos;
      uniform vec2 uJupiterPos;
      uniform vec2 uSaturnPos;
      uniform vec2 uEarthPos;
      uniform vec2 uMarsPos;

      out vec2 vWorldXZ;
      out float vDepth;

      float well(vec2 p, vec2 center, float strength, float radiusSq) {
        vec2 d = p - center;
        return -strength / (1.0 + dot(d, d) / radiusSq);
      }

      void main() {
        // PlaneGeometry rotated -PI/2 around X -> local xy maps to world xz (y goes to -z)
        vec2 xz = vec2(position.x, -position.y);
        vec2 dSun = xz - uSunPos;
        float rSunSq = dot(dSun, dSun);
        float rSunNorm = clamp(sqrt(rSunSq) / uMaxRadius, 0.0, 1.0);

        // Continuous gentle gravitational slope from Neptune (346) inward across ALL orbits down into the Sun
        float sunWideCurve = -14.5 * pow(max(1.0 - rSunNorm, 0.0001), 1.35);
        float sunThroat = -3.8 / (1.0 + rSunSq / 55.0);

        // Clearly visible proportional gas-giant & rocky planet gravity wells sitting on the Sun's slope
        float y =
          sunWideCurve +
          sunThroat +
          well(xz, uJupiterPos, 6.2, 68.0) +
          well(xz, uSaturnPos, 4.2, 52.0) +
          well(xz, uEarthPos, 1.15, 12.0) +
          well(xz, uMarsPos, 0.75, 9.0) -
          1.4;

        vWorldXZ = xz;
        vDepth = clamp((-y - 1.4) / 18.5, 0.0, 1.0);

        vec3 displaced = vec3(position.x, position.y, y + 1.4);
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

      // Single clean anti-aliased spacetime grid line
      float gridLine(vec2 p, float cellSize, float linePx) {
        vec2 coord = p / cellSize;
        vec2 fw = max(fwidth(coord), vec2(0.0001));
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / fw;
        float dist = min(grid.x, grid.y);
        float line = 1.0 - smoothstep(0.0, linePx, dist);
        // Smoothly fade only when lines get denser than ~1 pixel to avoid harsh moire
        float densityFade = 1.0 - smoothstep(0.45, 0.95, max(fw.x, fw.y));
        return line * densityFade;
      }

      void main() {
        float r = length(vWorldXZ);
        if (r > uMaxRadius) discard;

        // Strictly ONE single thin uniform grey spacetime net layer (2.8-unit cells)
        float weave = gridLine(vWorldXZ, 2.8, 0.78);
        // Stay clearly visible through Uranus (221) and Neptune (346) before fading past 310
        float outerFade = 1.0 - smoothstep(uMaxRadius * 0.76, uMaxRadius, r);
        float innerCut = smoothstep(0.8, 2.2, r);

        // Soft uniform grey in flat space, gently brighter along the Sun & Jupiter/Saturn wells
        vec3 col = mix(uColor, uWellColor, clamp(vDepth * 1.15, 0.0, 1.0));
        float wellBoost = 0.68 + vDepth * 0.62;
        float alpha = clamp(weave * outerFade * innerCut * wellBoost * uOpacity, 0.0, 0.68);

        if (alpha < 0.005) discard;

        // Match LOW mode's subtle dark-grey faded look when MEDIUM/HIGH route through HalfFloat EffectComposer + OutputPass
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
