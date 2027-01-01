import * as THREE from "three";
import {
  GALACTIC_CONSTANTS,
  SPIRAL_ARMS,
  sampleStellarType,
  calculateGalacticOrbitalVelocity,
  generateSpiralArmPoint,
  generateBulgePoint,
  type SpiralArmConfig
} from "./galaxy-math.ts";
import type { GalaxyTextureSet } from "./galaxy-texture.ts";

export interface GalaxyOptions {
  starCount?: number;
  scaleFactor?: number;
  textures: GalaxyTextureSet;
}

export interface GalaxyStarsInstance {
  group: THREE.Group;
  mesh: THREE.Points;
  discMesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  geometry: THREE.BufferGeometry;
  scaleFactor: number;
  update: (elapsed: number) => void;
  setSpectralMode: (mode: number) => void;
  setOpacity: (opacity: number) => void;
  setDiscIntensity: (intensity: number) => void;
  setDrawCount: (count: number) => void;
}

const GALAXY_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aStellarParams;
  attribute vec2 aOrbitalParams;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSizeScale;
  uniform float uScaleFactor;

  varying vec4 vStellarParams;
  varying float vRadius;
  varying float vInfallFade;
  varying float vTwinkle;

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vStellarParams = aStellarParams;
    vRadius = aOrbitalParams.x;

    // Gentle per-star scintillation using sin-free hash (ANGLE-safe)
    float sSeed = hash13(position.xyz * 0.37);
    float sFreq = 0.8 + sSeed * 2.2;
    vTwinkle = 0.86 + 0.14 * sin(uTime * sFreq + sSeed * 6.2831853);

    float omega = aOrbitalParams.y;
    float currentAngle = omega * uTime * 0.032;

    float cosAngle = cos(currentAngle);
    float sinAngle = sin(currentAngle);

    vec3 normalRotated = vec3(
      position.x * cosAngle - position.z * sinAngle,
      position.y,
      position.x * sinAngle + position.z * cosAngle
    );

    const float R_HORIZON = 0.064;
    const float R_CAPTURE = 0.85;
    float r0 = length(position.xz);

    float infallFade = 1.0;
    vec3 finalPosKpc = normalRotated;

    if (r0 < R_CAPTURE) {
      float seed = fract(sin(dot(position.xyz, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
      float normR = clamp((r0 - R_HORIZON) / (R_CAPTURE - R_HORIZON), 0.0, 1.0);
      float cycle = fract(normR - uTime * 0.012 + seed);
      float inRadius = R_HORIZON + pow(max(cycle, 0.0001), 1.15) * (R_CAPTURE - R_HORIZON);
      float theta0 = atan(position.z, position.x);
      float infallAngle = theta0 + uTime * 0.03 + (1.0 - cycle) * 8.0;
      float tidalSquash = smoothstep(R_HORIZON, R_CAPTURE * 0.7, inRadius);
      vec3 infallingPos = vec3(inRadius * cos(infallAngle), position.y * tidalSquash, inRadius * sin(infallAngle));
      float blendWeight = 1.0 - smoothstep(R_CAPTURE * 0.2, R_CAPTURE, r0);
      finalPosKpc = mix(normalRotated, infallingPos, blendWeight);
      infallFade = mix(1.0, smoothstep(0.0, 0.08, cycle) * (1.0 - smoothstep(0.92, 1.0, cycle)), blendWeight);
    }

    vInfallFade = infallFade;

    vec3 worldPos = finalPosKpc * uScaleFactor;
    vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float viewDist = max(1.0, -mvPosition.z);
    float pointSize = (vStellarParams.z * uSizeScale * uPixelRatio * 290.0) / viewDist;
    gl_PointSize = clamp(pointSize, 1.0, 3.6);
  }
`;

const GALAXY_FRAGMENT_SHADER = /* glsl */ `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
  #else
    precision mediump float;
  #endif

  uniform float uOpacity;
  uniform int uSpectralMode;

  varying vec4 vStellarParams;
  varying float vRadius;
  varying float vInfallFade;
  varying float vTwinkle;

  vec3 blackbodyColor(float kelvin) {
    float t = clamp(kelvin, 2200.0, 42000.0) / 100.0;
    vec3 color;
    color.r = t <= 66.0 ? 1.0 : clamp(pow(max((t - 60.0) / 100.0, 0.0001), -0.1332) * 1.29, 0.0, 1.0);
    color.g = t <= 66.0
      ? clamp(99.47 * log(max(t, 0.0001)) - 161.12, 0.0, 255.0) / 255.0
      : clamp(288.12 * pow(max(t - 60.0, 0.0001), -0.0755), 0.0, 255.0) / 255.0;
    if (t >= 66.0) color.b = 1.0;
    else if (t <= 19.0) color.b = 0.0;
    else color.b = clamp(138.52 * log(max(t - 10.0, 0.0001)) - 305.04, 0.0, 255.0) / 255.0;
    return color;
  }

  void main() {
    vec2 coord = gl_PointCoord - vec2(0.5);
    float distSq = dot(coord, coord);
    if (distSq > 0.25) discard;

    float core = exp(-66.0 * distSq);
    float halo = exp(-22.0 * sqrt(max(distSq, 0.0)));
    float alpha = (core * 0.94 + halo * 0.09) * uOpacity * vInfallFade * vTwinkle;

    float temperature = vStellarParams.x;
    float luminosity = vStellarParams.y;
    vec3 starColor = blackbodyColor(temperature);
    // Subtle core-to-arm richness (warm golden bulge vs crisp sapphire-white spiral arms)
    float armFactor = smoothstep(1.8, 10.0, vRadius);
    starColor = mix(starColor * vec3(1.06, 0.96, 0.84), starColor * vec3(0.95, 1.0, 1.08), armFactor * 0.45);

    if (uSpectralMode == 1) {
      starColor = mix(vec3(1.0, 0.42, 0.10), vec3(1.0, 0.90, 0.65), smoothstep(2200.0, 9000.0, temperature));
    } else if (uSpectralMode == 2) {
      float coreProx = 1.0 - smoothstep(0.0, 6.0, vRadius);
      starColor = mix(vec3(0.08, 0.84, 1.0), vec3(0.95, 0.22, 0.85), coreProx);
    }

    float lumBoost = clamp(0.66 + log2(max(luminosity + 1.0, 1.0)) * 0.22, 0.68, 1.38);
    gl_FragColor = vec4(starColor * lumBoost * vTwinkle, alpha * 0.86);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createMilkyWayStars(options: GalaxyOptions): GalaxyStarsInstance {
  const starCount = options.starCount ?? 150000;
  const scaleFactor = options.scaleFactor ?? 50.0;
  const group = new THREE.Group();
  group.name = "MilkyWayGalaxy";

  // 1. Lush volumetric barred spiral galaxy disc texture aligned seamlessly with particle arms
  const discDiameter = GALACTIC_CONSTANTS.GALAXY_RADIUS * scaleFactor * 2.18;
  const discMat = new THREE.MeshBasicMaterial({
    map: options.textures.visible,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  const discMesh = new THREE.Mesh(new THREE.PlaneGeometry(discDiameter, discDiameter), discMat);
  discMesh.rotation.x = -Math.PI * 0.5;
  discMesh.position.y = -0.5;
  group.add(discMesh);

  // Subtle warm volumetric central bulge haze plane (toned low so core stays golden-amber, never a blinding Sun)
  const bulgeGlowMat = new THREE.MeshBasicMaterial({
    map: options.textures.coronaSprite,
    color: new THREE.Color("#e8b878"),
    transparent: true,
    opacity: 0.20,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  const bulgePlane = new THREE.Mesh(new THREE.PlaneGeometry(scaleFactor * 8.2, scaleFactor * 5.4), bulgeGlowMat);
  bulgePlane.rotation.x = -Math.PI * 0.5;
  bulgePlane.rotation.z = -0.42;
  bulgePlane.position.y = 0.6;
  group.add(bulgePlane);

  // 2. 150,000 pinpoint OBAFGKM stars in a single draw call
  const positions = new Float32Array(starCount * 3);
  const stellarParams = new Float32Array(starCount * 4);
  const orbitalParams = new Float32Array(starCount * 2);

  let index = 0;

  const bulgeCount = Math.floor(starCount * 0.28);
  for (let i = 0; i < bulgeCount; i += 1) {
    const pt = generateBulgePoint();
    positions[index * 3] = pt.x;
    positions[index * 3 + 1] = pt.y * 0.72;
    positions[index * 3 + 2] = pt.z;

    const stellar = sampleStellarType();
    stellarParams[index * 4] = 3500 + Math.random() * 2400;
    stellarParams[index * 4 + 1] = stellar.luminosity * 0.78;
    stellarParams[index * 4 + 2] = stellar.baseSize * 0.82;
    stellarParams[index * 4 + 3] = 0.0;

    orbitalParams[index * 2] = pt.radius;
    orbitalParams[index * 2 + 1] = calculateGalacticOrbitalVelocity(pt.radius);
    index += 1;
  }

  const armCount = Math.floor(starCount * 0.60);
  const totalArmWeight = SPIRAL_ARMS.reduce((sum, arm) => sum + arm.weight, 0);

  for (let i = 0; i < armCount; i += 1) {
    const roll = Math.random() * totalArmWeight;
    let accumulated = 0;
    let selectedArm: SpiralArmConfig = SPIRAL_ARMS[0];
    for (const arm of SPIRAL_ARMS) {
      accumulated += arm.weight;
      if (roll <= accumulated) {
        selectedArm = arm;
        break;
      }
    }

    const progress = Math.pow(Math.random(), 0.88);
    const pt = generateSpiralArmPoint(selectedArm, progress);

    // Match arm chirality/orientation of procedural galaxy-texture.ts
    positions[index * 3] = pt.x;
    positions[index * 3 + 1] = pt.y * 0.55;
    positions[index * 3 + 2] = pt.z;

    const stellar = sampleStellarType();
    let temp = stellar.temperature;
    if (Math.random() < 0.22 && pt.radius > 2.8) {
      temp = 10500 + Math.random() * 22000;
    }

    stellarParams[index * 4] = temp;
    stellarParams[index * 4 + 1] = stellar.luminosity;
    stellarParams[index * 4 + 2] = stellar.baseSize * (Math.random() < 0.04 ? 1.55 : 0.78);
    stellarParams[index * 4 + 3] = 1.0;

    orbitalParams[index * 2] = pt.radius;
    orbitalParams[index * 2 + 1] = calculateGalacticOrbitalVelocity(pt.radius);
    index += 1;
  }

  while (index < starCount) {
    const isHalo = Math.random() < 0.3;
    const r = isHalo
      ? 2.0 + Math.random() * (GALACTIC_CONSTANTS.GALAXY_RADIUS * 1.25)
      : 1.5 + Math.random() * GALACTIC_CONSTANTS.GALAXY_RADIUS;

    const theta = Math.random() * Math.PI * 2.0;
    const scaleHeight = isHalo ? 2.8 : GALACTIC_CONSTANTS.DISC_SCALE_HEIGHT_THICK * 0.65;
    positions[index * 3] = r * Math.cos(theta);
    positions[index * 3 + 1] = (Math.random() + Math.random() - 1.0) * scaleHeight;
    positions[index * 3 + 2] = r * Math.sin(theta);

    const stellar = sampleStellarType();
    stellarParams[index * 4] = stellar.temperature;
    stellarParams[index * 4 + 1] = stellar.luminosity * 0.62;
    stellarParams[index * 4 + 2] = stellar.baseSize * 0.7;
    stellarParams[index * 4 + 3] = isHalo ? 2.0 : 1.5;

    orbitalParams[index * 2] = r;
    orbitalParams[index * 2 + 1] = calculateGalacticOrbitalVelocity(r);
    index += 1;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aStellarParams", new THREE.BufferAttribute(stellarParams, 4));
  geometry.setAttribute("aOrbitalParams", new THREE.BufferAttribute(orbitalParams, 2));

  const material = new THREE.ShaderMaterial({
    vertexShader: GALAXY_VERTEX_SHADER,
    fragmentShader: GALAXY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2.0) },
      uSizeScale: { value: scaleFactor / 50.0 },
      uScaleFactor: { value: scaleFactor },
      uOpacity: { value: 0.92 },
      uSpectralMode: { value: 0 }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  group.add(points);

  let currentDiscOpacity = 0.82;

  return {
    group,
    mesh: points,
    discMesh,
    material,
    geometry,
    scaleFactor,
    update: (elapsed: number) => {
      material.uniforms.uTime.value = elapsed;
      discMesh.rotation.z = -elapsed * 0.0022;
      bulgePlane.rotation.z = -0.42 - elapsed * 0.001;
    },
    setSpectralMode: (mode: number) => {
      material.uniforms.uSpectralMode.value = mode;
      if (mode === 1) {
        discMat.map = options.textures.infrared;
        bulgeGlowMat.color.set("#e88432");
      } else if (mode === 2) {
        discMat.map = options.textures.radio;
        bulgeGlowMat.color.set("#6d46d8");
      } else {
        discMat.map = options.textures.visible;
        bulgeGlowMat.color.set("#e8b878");
      }
      discMat.needsUpdate = true;
    },
    setOpacity: (opacity: number) => {
      material.uniforms.uOpacity.value = opacity;
    },
    setDiscIntensity: (intensity: number) => {
      currentDiscOpacity = Math.min(intensity, 0.86);
      discMat.opacity = currentDiscOpacity;
      bulgeGlowMat.opacity = currentDiscOpacity * 0.18;
    },
    setDrawCount: (count: number) => {
      geometry.setDrawRange(0, Math.min(count, starCount));
    }
  };
}
