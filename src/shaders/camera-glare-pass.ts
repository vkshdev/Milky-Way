import * as THREE from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

const CAMERA_GLARE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uSourceUv: { value: new THREE.Vector2(0.5, 0.5) },
    uSourceIntensity: { value: 0.0 },
    uSourceColor: { value: new THREE.Color("#ffefd2") },
    uAspect: { value: 16 / 9 },
    uHoleRadius: { value: 0.0 },
    uTime: { value: 0.0 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    uniform sampler2D tDiffuse;
    uniform vec2 uSourceUv;
    uniform float uSourceIntensity;
    uniform vec3 uSourceColor;
    uniform float uAspect;
    uniform float uHoleRadius;
    uniform float uTime;

    varying vec2 vUv;

    void main() {
      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 hdr = max(baseSample.rgb, vec3(0.0));
      float aspect = max(uAspect, 0.25);

      // 1) Micro horizontal glint exclusively on ultra-bright HDR highlights (> 1.45)
      // Keeps pure #000000 space, blue spiral arms, and dim stars 100% untouched
      vec3 specGlint = vec3(0.0);
      float w1 = 0.36;
      float w2 = 0.22;
      float w3 = 0.11;
      vec2 step1 = vec2(0.006 / aspect, 0.0);
      vec2 step2 = vec2(0.015 / aspect, 0.0);
      vec2 step3 = vec2(0.028 / aspect, 0.0);

      vec3 sA1 = max(texture2D(tDiffuse, vUv + step1).rgb, vec3(0.0));
      vec3 sB1 = max(texture2D(tDiffuse, vUv - step1).rgb, vec3(0.0));
      vec3 sA2 = max(texture2D(tDiffuse, vUv + step2).rgb, vec3(0.0));
      vec3 sB2 = max(texture2D(tDiffuse, vUv - step2).rgb, vec3(0.0));
      vec3 sA3 = max(texture2D(tDiffuse, vUv + step3).rgb, vec3(0.0));
      vec3 sB3 = max(texture2D(tDiffuse, vUv - step3).rgb, vec3(0.0));

      float thresh = 1.45;
      specGlint += max(sA1 - vec3(thresh), vec3(0.0)) * w1;
      specGlint += max(sB1 - vec3(thresh), vec3(0.0)) * w1;
      specGlint += max(sA2 - vec3(thresh), vec3(0.0)) * w2;
      specGlint += max(sB2 - vec3(thresh), vec3(0.0)) * w2;
      specGlint += max(sA3 - vec3(thresh), vec3(0.0)) * w3;
      specGlint += max(sB3 - vec3(thresh), vec3(0.0)) * w3;
      specGlint = min(specGlint * 0.065, vec3(0.42));

      hdr += specGlint;

      // 2) Subtle analytic optical lens glare when facing Sun, Sgr A*, or M31* close-up
      if (uSourceIntensity > 0.002) {
        vec2 aspectVec = vec2(aspect, 1.0);
        vec2 d = (vUv - uSourceUv) * aspectVec;
        float r = max(length(d), 0.0001);

        // Preserve pitch-black event horizon shadow contrast when emitter is a black hole
        float holeMask = uHoleRadius > 0.001
          ? smoothstep(uHoleRadius * 0.55, uHoleRadius * 1.65, r)
          : 1.0;

        // Gentle atmospheric radial veil
        float veil = (exp(-r * 7.2) * 0.22 + exp(-r * 2.8) * 0.052) * holeMask;

        // Subtle 6-point optical aperture diffraction rays
        vec2 dn = d / r;
        float ang = atan(dn.y, dn.x) + uTime * 0.015;
        float spikes = pow(max(abs(cos(ang * 3.0)), 0.0001), 28.0) * exp(-r * 9.5) * 0.095 * holeMask;

        // Refined cinematic horizontal anamorphic streak (warm core -> cool slate tips)
        float streakCore = exp(-abs(d.y) * 98.0) * exp(-abs(d.x) * 3.6) * 0.21;
        float streakHalo = exp(-abs(d.y) * 28.0) * exp(-abs(d.x) * 2.6) * 0.048;
        float tipMix = smoothstep(0.08, 0.42, abs(d.x));
        vec3 anamTint = mix(uSourceColor, vec3(0.56, 0.78, 1.0), tipMix * 0.65);

        vec3 flare = uSourceColor * (veil + spikes) + anamTint * (streakCore + streakHalo) * mix(holeMask, 1.0, 0.22);

        // Two whisper-soft opposite-axis optical lens ghosts
        vec2 axisOffset = uSourceUv - vec2(0.5);
        float centerDist = length(axisOffset);
        float ghostFade = smoothstep(0.02, 0.14, centerDist) * (1.0 - smoothstep(0.55, 0.85, centerDist));

        vec2 g1Uv = vec2(0.5) - axisOffset * 0.46;
        float g1d = length((vUv - g1Uv) * aspectVec);
        float ghost1 = exp(-((g1d / 0.046) * (g1d / 0.046))) * 0.046;

        vec2 g2Uv = vec2(0.5) - axisOffset * 0.84;
        float g2d = length((vUv - g2Uv) * aspectVec);
        float ringD = (g2d - 0.056) / 0.015;
        float ghost2 = (exp(-(ringD * ringD)) * 0.68 + exp(-((g2d / 0.068) * (g2d / 0.068))) * 0.32) * 0.036;

        flare += (uSourceColor * ghost1 + vec3(0.46, 0.76, 1.0) * ghost2) * ghostFade;

        hdr += min(flare * uSourceIntensity, vec3(1.15));
      }

      gl_FragColor = vec4(clamp(hdr, vec3(0.0), vec3(8.0)), baseSample.a);
    }
  `
};

export interface CameraGlareController {
  pass: ShaderPass;
  update: (
    intensity: number,
    screenUv: THREE.Vector2,
    colorHex: string,
    aspect: number,
    holeRadius: number,
    elapsed: number,
    delta: number
  ) => void;
}

export function createCameraGlarePass(): CameraGlareController {
  const pass = new ShaderPass(CAMERA_GLARE_SHADER);
  let smoothedIntensity = 0;
  const targetColor = new THREE.Color("#ffefd2");

  return {
    pass,
    update: (intensity, screenUv, colorHex, aspect, holeRadius, elapsed, delta) => {
      const rate = Math.min(1, Math.max(0.01, delta * 8.5));
      smoothedIntensity += (THREE.MathUtils.clamp(intensity, 0, 1) - smoothedIntensity) * rate;
      targetColor.set(colorHex);

      pass.uniforms.uSourceIntensity.value = smoothedIntensity;
      pass.uniforms.uSourceUv.value.copy(screenUv);
      pass.uniforms.uSourceColor.value.lerp(targetColor, rate);
      pass.uniforms.uAspect.value = aspect;
      pass.uniforms.uHoleRadius.value = holeRadius;
      pass.uniforms.uTime.value = elapsed;
    }
  };
}
