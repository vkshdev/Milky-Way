import * as THREE from "three";
import type { EarthTextureBundle, PlanetTextureBundle } from "./planet-textures.ts";
import {
  createAtmosphereMaterial,
  createEarthCloudsMaterial,
  createEarthMaterial,
  createPlanetRingMaterial,
  createSunMaterial
} from "./planet-shaders.ts";
import { buildJWSTProbeMesh, buildVoyagerProbeMesh } from "./deep-space-objects.ts";

export interface PreviewTextures {
  earth: EarthTextureBundle;
  moon: PlanetTextureBundle;
  mercury: PlanetTextureBundle;
  venus: PlanetTextureBundle;
  mars: PlanetTextureBundle;
  jupiter: PlanetTextureBundle;
  saturn: PlanetTextureBundle;
  uranus: PlanetTextureBundle;
  neptune: PlanetTextureBundle;
  coronaSprite: THREE.CanvasTexture;
}

/**
 * Lightweight secondary WebGL preview renderer dedicated solely to the circular
 * close-up portrait inside the left Planet Inspector card. Renders live rotating
 * 3D Sun granulation, Earth day/night+city lights, Saturn Cassini rings, etc.
 */
export class PlanetPreviewRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private bodies: Map<string, THREE.Group> = new Map();
  private sunMat: THREE.ShaderMaterial | null = null;
  private sgrAMat: THREE.ShaderMaterial | null = null;
  private activeKey = "earth";
  private spinY = 0;

  constructor(canvas: HTMLCanvasElement, textures: PreviewTextures) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "low-power"
    });
    this.renderer.setSize(220, 220, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 0.15, 3.6);

    const keyLight = new THREE.DirectionalLight("#fff5e2", 2.8);
    keyLight.position.set(-3.8, 1.4, 3.2);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight("#7aa8ff", 0.55);
    rimLight.position.set(3.2, -0.5, -2.5);
    this.scene.add(rimLight);

    this.scene.add(new THREE.AmbientLight("#20304f", 0.35));

    this.buildBody("sun", () => {
      const g = new THREE.Group();
      this.sunMat = createSunMaterial();
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.95, 48, 48), this.sunMat);
      g.add(sphere);
      const corona = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: textures.coronaSprite,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0.92
        })
      );
      corona.scale.set(2.85, 2.85, 1);
      g.add(corona);
      return g;
    });

    this.buildBody("earth", () => {
      const g = new THREE.Group();
      const earthMat = createEarthMaterial(textures.earth);
      earthMat.uniforms.uUseHeroLight.value = 1.0;
      earthMat.uniforms.uHeroLightDir.value.set(-0.78, 0.25, 0.58).normalize();
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.0, 48, 48), earthMat);
      mesh.rotation.y = 0.58; // Showcase Americas + Europe/Atlantic city lights matching Ref 3
      g.add(mesh);

      const cloudsMat = createEarthCloudsMaterial(textures.earth.clouds);
      cloudsMat.uniforms.uUseHeroLight.value = 1.0;
      cloudsMat.uniforms.uHeroLightDir.value.set(-0.78, 0.25, 0.58).normalize();
      const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.015, 48, 48), cloudsMat);
      clouds.name = "clouds";
      g.add(clouds);

      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(1.055, 36, 36),
        createAtmosphereMaterial("#4fa8ff", 0.92, 3.0)
      );
      g.add(atmo);
      g.rotation.z = 0.16;
      return g;
    });

    const addStandard = (
      key: string,
      bundle: PlanetTextureBundle,
      roughness: number,
      atmoColor?: string,
      atmoIntensity = 0.5,
      tilt = 0.1,
      ringConfig?: { inner: number; outer: number; uranus: boolean; rotX: number }
    ) => {
      this.buildBody(key, () => {
        const g = new THREE.Group();
        const r = ringConfig ? 0.68 : 1.0;
        const mat = new THREE.MeshStandardMaterial({
          map: bundle.albedo,
          bumpMap: bundle.bump,
          bumpScale: bundle.bump ? 0.03 : 0,
          roughness,
          metalness: 0.02
        });
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 48), mat);
        sphere.name = "spin";
        g.add(sphere);

        if (atmoColor) {
          const atmo = new THREE.Mesh(
            new THREE.SphereGeometry(r * 1.045, 36, 36),
            createAtmosphereMaterial(atmoColor, atmoIntensity, 3.0)
          );
          g.add(atmo);
        }

        if (ringConfig) {
          const ringMat = createPlanetRingMaterial(r, r * ringConfig.inner, r * ringConfig.outer, ringConfig.uranus);
          ringMat.uniforms.uSunWorldPos.value.set(-8, 3, 6);
          const ring = new THREE.Mesh(new THREE.RingGeometry(r * ringConfig.inner, r * ringConfig.outer, 128), ringMat);
          ring.rotation.x = ringConfig.rotX;
          g.add(ring);
        }

        g.rotation.z = tilt;
        return g;
      });
    };

    addStandard("mercury", textures.mercury, 0.96, undefined, 0, 0.05);
    addStandard("venus", textures.venus, 0.85, "#f0c988", 0.55, 0.08);
    addStandard("mars", textures.mars, 0.92, "#e08458", 0.32, 0.25);
    addStandard("jupiter", textures.jupiter, 0.82, "#f0d3a8", 0.25, 0.08);
    addStandard("saturn", textures.saturn, 0.82, "#f2dfb5", 0.22, -0.32, {
      inner: 1.24,
      outer: 2.38,
      uranus: false,
      rotX: Math.PI * 0.42
    });
    addStandard("uranus", textures.uranus, 0.82, "#9be8fa", 0.42, -0.58, {
      inner: 1.48,
      outer: 1.98,
      uranus: true,
      rotX: Math.PI * 0.38
    });
    addStandard("neptune", textures.neptune, 0.8, "#5892ff", 0.52, 0.26);

    // Pluto portrait (warm icy beige-rose with Charon)
    this.buildBody("pluto", () => {
      const g = new THREE.Group();
      const plutoMat = new THREE.MeshStandardMaterial({ color: "#cbb29e", roughness: 0.92, metalness: 0.02 });
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.76, 36, 36), plutoMat);
      p.name = "spin";
      g.add(p);
      const charon = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 24, 24),
        new THREE.MeshStandardMaterial({ color: "#9e9894", roughness: 0.95 })
      );
      charon.position.set(1.22, 0.24, -0.35);
      g.add(charon);
      return g;
    });

    // Inner & Outer Asteroid Belt portraits
    const addBeltPreview = (key: string, tint: string, dustTint: string) => {
      this.buildBody(key, () => {
        const wrapper = new THREE.Group();
        const g = new THREE.Group();
        const count = 90;
        const pos = new Float32Array(count * 3);
        const geo = new THREE.BufferGeometry();
        for (let i = 0; i < count; i += 1) {
          const a = (i / count) * Math.PI * 2 + (i % 7) * 0.14;
          const r = 0.85 + ((i * 37) % 100) / 100 * 0.55;
          pos[i * 3] = Math.cos(a) * r;
          pos[i * 3 + 1] = (((i * 19) % 100) / 100 - 0.5) * 0.18;
          pos[i * 3 + 2] = Math.sin(a) * r;
        }
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: dustTint, size: 0.06 }));
        g.add(pts);
        const rockGeo = new THREE.DodecahedronGeometry(0.08, 0);
        const rockMat = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.92 });
        const inst = new THREE.InstancedMesh(rockGeo, rockMat, 36);
        const d = new THREE.Object3D();
        for (let i = 0; i < 36; i += 1) {
          const a = (i / 36) * Math.PI * 2;
          const r = 0.95 + ((i * 53) % 100) / 100 * 0.42;
          d.position.set(Math.cos(a) * r, (((i * 29) % 100) / 100 - 0.5) * 0.15, Math.sin(a) * r);
          d.rotation.set(i * 0.7, i * 1.1, i * 0.4);
          d.scale.setScalar(0.5 + ((i * 17) % 100) / 100 * 0.9);
          d.updateMatrix();
          inst.setMatrixAt(i, d.matrix);
        }
        g.add(inst);
        g.name = "spin";
        wrapper.rotation.x = 0.52;
        wrapper.add(g);
        return wrapper;
      });
    };
    addBeltPreview("belt-inner", "#c4ab92", "#e2ceb8");
    addBeltPreview("belt-outer", "#9ec0de", "#cbe2f6");

    // Comet portraits
    const addCometPreview = (key: string, ionHex: string) => {
      this.buildBody(key, () => {
        const g = new THREE.Group();
        const nuc = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.28, 0),
          new THREE.MeshStandardMaterial({ color: "#c2cad4", roughness: 0.85 })
        );
        nuc.position.set(-0.45, 0, 0);
        g.add(nuc);
        const coma = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: textures.coronaSprite, color: ionHex, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        coma.position.set(-0.45, 0, 0);
        coma.scale.set(1.25, 1.25, 1);
        g.add(coma);
        const tail = new THREE.Mesh(
          new THREE.PlaneGeometry(1.9, 0.52),
          new THREE.MeshBasicMaterial({ map: textures.coronaSprite, color: ionHex, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
        );
        tail.position.set(0.45, 0.08, 0);
        tail.rotation.z = 0.08;
        g.add(tail);
        g.rotation.z = -0.25;
        return g;
      });
    };
    addCometPreview("comet-halley", "#78c8ff");
    addCometPreview("comet-hale-bopp", "#9edfff");
    addCometPreview("comet-encke", "#a8e6ff");

    // Ceres portrait (cratered grey dwarf w/ Occator bright salt spot)
    this.buildBody("ceres", () => {
      const g = new THREE.Group();
      const s = new THREE.Mesh(
        new THREE.SphereGeometry(0.86, 36, 36),
        new THREE.MeshStandardMaterial({ color: "#918c86", roughness: 0.94, metalness: 0.04 })
      );
      const spot = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 12, 12),
        new THREE.MeshBasicMaterial({ color: "#edf2f8" })
      );
      spot.position.set(0.32, 0.22, 0.78);
      spot.scale.set(1.2, 0.8, 0.35);
      s.add(spot);
      s.name = "spin";
      g.add(s);
      return g;
    });

    // Haumea portrait (elongated fast-spinning egg + icy ring)
    this.buildBody("haumea", () => {
      const g = new THREE.Group();
      const h = new THREE.Mesh(
        new THREE.SphereGeometry(0.56, 36, 36),
        new THREE.MeshStandardMaterial({ color: "#dfe5ec", roughness: 0.56, metalness: 0.06 })
      );
      h.scale.set(1.48, 0.78, 1.0);
      h.name = "spin";
      g.add(h);
      const ringMat = createPlanetRingMaterial(0.66, 1.02, 1.24, true);
      ringMat.uniforms.uSunWorldPos.value.set(-8, 3, 6);
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.02, 1.24, 96), ringMat);
      ring.rotation.x = Math.PI * 0.40;
      g.add(ring);
      g.rotation.z = -0.26;
      return g;
    });

    // Eris portrait (frosty outer world + tiny Dysnomia)
    this.buildBody("eris", () => {
      const g = new THREE.Group();
      const e = new THREE.Mesh(
        new THREE.SphereGeometry(0.78, 36, 36),
        new THREE.MeshStandardMaterial({ color: "#d8dfe8", roughness: 0.62, metalness: 0.04 })
      );
      e.name = "spin";
      g.add(e);
      const d = new THREE.Mesh(
        new THREE.SphereGeometry(0.20, 20, 20),
        new THREE.MeshStandardMaterial({ color: "#8c929c", roughness: 0.94 })
      );
      d.position.set(1.18, 0.32, -0.25);
      g.add(d);
      return g;
    });

    // Voyager 1 spacecraft portrait
    this.buildBody("voyager1", () => {
      const wrapper = new THREE.Group();
      const { group: probe } = buildVoyagerProbeMesh(0.72);
      probe.name = "spin";
      probe.rotation.set(0.32, 0.48, 0);
      wrapper.add(probe);
      return wrapper;
    });

    // James Webb Space Telescope (L2) portrait
    this.buildBody("jwst", () => {
      const wrapper = new THREE.Group();
      const jwst = buildJWSTProbeMesh(0.88);
      jwst.name = "spin";
      jwst.rotation.set(0.28, -0.42, 0);
      wrapper.add(jwst);
      return wrapper;
    });

    // Sgr A* portrait — Ref 1 matched fibrous gravitationally-lensed black hole shader
    this.buildBody("sgrA", () => {
      const g = new THREE.Group();
      this.sgrAMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0.0 },
          uSpectralMode: { value: 0 }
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

          uniform float uTime;
          uniform int uSpectralMode;
          varying vec2 vUv;

          // Sin-free hash (ANGLE/D3D11 safe)
          float hash21(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * 0.1031);
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.x + p3.y) * p3.z);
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
            float v = 0.0;
            float a = 0.5;
            mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              v += a * vnoise(p);
              p = rot * p * 2.08 + vec2(3.7, 1.9);
              a *= 0.5;
            }
            return v;
          }

          float safeAtan(vec2 v) {
            vec2 s = (dot(v, v) < 0.000001) ? vec2(0.001, 0.0) : v;
            return atan(s.y, s.x);
          }

          // Multi-band fiery fibrous plasma with dark spiral gaps & inward Keplerian advection
          float diskPlasma(float rad, float phi, float t) {
            float rSafe = max(rad, 0.06);
            // Inward-rushing logarithmic spiral drift (faster near photon ring: omega ~ r^-1.5)
            float inflowA = fract(rSafe * 2.8 + t * 0.22 / pow(rSafe, 0.45));
            float inflowB = fract(inflowA + 0.5);
            float wA = 1.0 - abs(inflowA * 2.0 - 1.0);
            float wB = 1.0 - abs(inflowB * 2.0 - 1.0);

            float logR = log(max(rSafe, 0.06));
            float omega = 1.0 / pow(rSafe, 0.62);
            float swirl1 = phi + logR * 5.2 - t * 0.58 * omega;
            float swirl2 = phi + logR * 8.4 - t * 0.92 * omega;

            vec2 dir1 = vec2(cos(swirl1), sin(swirl1));
            vec2 dir2 = vec2(cos(swirl2), sin(swirl2));

            // Dual-phase radial advection avoids stretching seams while spiraling inward
            float f1a = fbm2(dir1 * (2.2 + rSafe * 4.2) + vec2(inflowA * 3.8 + rSafe * 6.5, 0.0));
            float f1b = fbm2(dir1 * (2.2 + rSafe * 4.2) + vec2(inflowB * 3.8 + rSafe * 6.5, 4.1));
            float n1 = mix(f1b, f1a, wA);

            float f2a = fbm2(dir2 * (3.6 + rSafe * 7.5) + vec2(0.0, inflowA * 5.2 + rSafe * 9.0));
            float f2b = fbm2(dir2 * (3.6 + rSafe * 7.5) + vec2(3.3, inflowB * 5.2 + rSafe * 9.0));
            float n2 = mix(f2b, f2a, wB);

            // Crisp concentric hair-like striations & dark gaps between incandescent lanes
            float bandWave = sin(rSafe * 46.0 + n1 * 5.8 + phi * 1.0 + t * 0.85);
            float fineWave = sin(rSafe * 88.0 + n2 * 4.4 - t * 1.1);
            float lanes = smoothstep(-0.35, 0.82, bandWave) * (0.62 + 0.38 * smoothstep(-0.2, 0.85, fineWave));

            // Dark spiral rifts carving high-contrast silhouettes like Ref 1
            float rift = smoothstep(0.20, 0.72, n1 * 0.60 + n2 * 0.40);
            float knots = pow(max(n2 * n1 * 2.2, 0.0001), 1.8) * 0.95;

            return clamp(rift * (0.34 + 0.86 * lanes) + knots * 0.55, 0.0, 1.55);
          }

          vec3 spectralColor(float heat, float doppler) {
            float h = clamp(heat, 0.0, 1.85);
            float shift = clamp(doppler, 0.40, 1.65);
            if (uSpectralMode == 1) {
              vec3 c0 = vec3(0.14, 0.014, 0.006);
              vec3 c1 = vec3(0.76, 0.18, 0.028);
              vec3 c2 = vec3(1.0, 0.54, 0.12);
              vec3 c3 = vec3(1.0, 0.90, 0.66);
              vec3 col = mix(c0, c1, smoothstep(0.0, 0.34, h));
              col = mix(col, c2, smoothstep(0.28, 0.80, h));
              return mix(col, c3, smoothstep(0.76, 1.38, h * (0.86 + 0.16 * shift)));
            } else if (uSpectralMode == 2) {
              vec3 c0 = vec3(0.05, 0.025, 0.22);
              vec3 c1 = vec3(0.56, 0.11, 0.78);
              vec3 c2 = vec3(0.12, 0.78, 1.0);
              vec3 c3 = vec3(0.90, 0.98, 1.0);
              vec3 col = mix(c0, c1, smoothstep(0.0, 0.36, h));
              col = mix(col, c2, smoothstep(0.28, 0.80, h));
              return mix(col, c3, smoothstep(0.76, 1.36, h * (0.85 + 0.18 * shift)));
            }
            // VIS: Ref 1 exact palette — deep crimson-ember -> burnt orange -> amber-gold -> blazing white-gold
            vec3 c0 = vec3(0.18, 0.022, 0.004);
            vec3 c1 = vec3(0.68, 0.17, 0.022);
            vec3 c2 = vec3(0.98, 0.52, 0.10);
            vec3 c3 = vec3(1.0, 0.82, 0.38);
            vec3 c4 = vec3(1.0, 0.97, 0.88);
            vec3 col = mix(c0, c1, smoothstep(0.0, 0.26, h));
            col = mix(col, c2, smoothstep(0.20, 0.56, h));
            col = mix(col, c3, smoothstep(0.48, 0.92, h));
            return mix(col, c4, smoothstep(0.86, 1.42, h * (0.84 + 0.20 * shift)));
          }

          void main() {
            vec2 p = (vUv - 0.5) * 2.0;
            float rOuter = length(p);

            // Exact Ref 1 & 2 tilt: +0.42 rad (~24 deg) sweeping bottom-left -> top-right!
            // In GLSL column-major mat2(ct,-st,st,ct), top-right (cos(0.42), sin(0.42)) maps to q=(+1,0).
            float tilt = 0.42;
            float ct = cos(tilt);
            float st = sin(tilt);
            vec2 q = mat2(ct, -st, st, ct) * p;

            // Subtle Kerr spin D-shape asymmetry (approaching bottom-left slightly flattened)
            float rS = 0.255;
            vec2 sq = vec2(q.x - 0.012 * rS, q.y);
            float rRaw = length(sq);
            float kerrFlatten = (1.0 - smoothstep(-rS, 0.0, sq.x)) * 0.028 * rS * (1.0 - smoothstep(0.0, rS * 1.15, abs(sq.y)));
            float r = rRaw + kerrFlatten;

            // Relativistic Doppler beaming: bottom-left (-q.x) blazing white-gold, top-right (+q.x) burnt orange/crimson
            float dopX = clamp(-q.x / max(rRaw, rS * 0.55), -1.0, 1.0);
            float doppler = clamp(1.0 + dopX * 0.54, 0.42, 1.62);
            float beam = pow(max(doppler, 0.0001), 2.0);

            // 1. Pitch-black central event horizon shadow
            float shadowEdge = smoothstep(rS * 0.96, rS * 1.01, r);
            float shadowOcc = 1.0 - shadowEdge;

            // 2. Razor-sharp primary photon ring + luminous inner veil lip
            float ringDist = (r - rS * 1.02) / max(rS, 0.0001);
            float photonSharp = exp(-pow(max(abs(ringDist) / 0.038, 0.0001), 1.5));
            float photonSoft = exp(-pow(max(abs(ringDist) / 0.165, 0.0001), 1.2));
            float ringPhi = safeAtan(q);
            float ehtLobes = 0.84 + 0.16 * sin(ringPhi * 3.0 - uTime * 0.65) + 0.10 * cos(ringPhi * 2.0 + uTime * 0.42);
            float photonRing = (photonSharp * 2.05 + photonSoft * 0.62) * (0.68 + 0.55 * beam * 0.65) * ehtLobes;
            photonRing *= smoothstep(rS * 0.94, rS * 1.01, r);

            // 3. Broad, richly textured upper lensed plasma veil (Ref 1 signature halo!)
            float upMask = smoothstep(-0.06 * rS, 0.22 * rS, q.y);
            vec2 upEll = vec2(q.x * 0.96, q.y * 1.08);
            float rUp = length(upEll);
            float upIn = smoothstep(rS * 0.98, rS * 1.09, rUp);
            float upOut = 1.0 - smoothstep(rS * 1.58, rS * 2.55, rUp);
            float upRadMap = clamp((rUp - rS) / max(rS * 1.52, 0.0001), 0.0, 1.0);
            float upTex = diskPlasma(0.16 + upRadMap * 0.82, safeAtan(vec2(q.x, max(q.y, 0.01))), uTime * 1.05);
            float upArch = upMask * upIn * upOut * (0.34 + 1.05 * upTex) * (0.64 + 0.52 * beam * 0.72);
            upArch *= exp(-pow(max(upRadMap * 1.28, 0.0001), 1.35)) * 1.36;

            // 4. Vivid lower secondary lensed golden-amber arch beneath the shadow
            float loMask = 1.0 - smoothstep(-0.18 * rS, 0.02 * rS, q.y);
            vec2 loEll = vec2(q.x * 0.98, q.y * 1.18);
            float rLo = length(loEll);
            float loIn = smoothstep(rS * 0.99, rS * 1.08, rLo);
            float loOut = 1.0 - smoothstep(rS * 1.30, rS * 1.88, rLo);
            float loRadMap = clamp((rLo - rS) / max(rS * 0.88, 0.0001), 0.0, 1.0);
            float loTex = diskPlasma(0.20 + loRadMap * 0.68, safeAtan(q), uTime * 1.12);
            float loArch = loMask * loIn * loOut * (0.30 + 0.92 * loTex) * (0.62 + 0.48 * beam * 0.72);
            loArch *= exp(-pow(max(loRadMap * 1.48, 0.0001), 1.38)) * 0.96;

            // 5. Tilted fibrous equatorial accretion disk (front stream slices brightly across lower shadow!)
            vec2 dCoord = vec2(q.x, q.y * 4.15);
            float dRad = length(dCoord);
            float dPhi = safeAtan(dCoord);
            float dIn = smoothstep(rS * 0.94, rS * 1.16, dRad);
            float dOut = 1.0 - smoothstep(0.58, 0.98, dRad);
            float dNorm = clamp((dRad - rS * 0.92) / max(0.96 - rS * 0.92, 0.0001), 0.0, 1.0);
            float dTurb = diskPlasma(0.11 + dNorm * 0.88, dPhi, uTime);
            float radialGlow = pow(max(1.0 - dNorm, 0.0001), 1.10);
            float frontMask = 1.0 - smoothstep(-0.02 * rS, 0.025 * rS, q.y);
            float diskOcc = mix(shadowEdge, 1.0, frontMask);
            float frontBelt = dIn * dOut * (0.32 + 1.08 * dTurb) * (0.44 + 0.95 * radialGlow) * beam * diskOcc * 1.28;

            // 6. Subtle warm dusty outer nebula wisps inside the portrait corners
            float dustN = fbm2(vec2(q.x * 2.4, q.y * 5.2) + vec2(uTime * 0.03, 0.0));
            float dustEnvelope = exp(-pow(max(length(vec2(q.x * 0.84, q.y * 2.05)) / 0.68, 0.0001), 1.45));
            float dustWisps = dustEnvelope * smoothstep(0.28, 0.82, dustN) * 0.34 * (0.6 + 0.4 * beam * 0.5) * mix(shadowEdge, 0.30 + 0.70 * shadowEdge, frontMask);

            // Composite linear HDR radiance
            float totalBack = photonRing + upArch + loArch + dustWisps;
            vec3 hdr = spectralColor(totalBack * 0.80, doppler) * totalBack * shadowEdge;
            // Blazing hot white-gold core strictly on the sharp photon ring peak
            hdr += spectralColor(1.52, doppler) * photonSharp * smoothstep(rS * 0.97, rS * 1.01, r) * 0.62;

            // Composite bright fibrous front accretion stream cleanly over lower shadow
            float beltOcc = clamp(frontBelt * 1.25, 0.0, 1.0);
            vec3 beltCol = spectralColor(frontBelt * 0.92, doppler) * frontBelt;
            hdr = mix(hdr, hdr * 0.18 + beltCol, beltOcc);

            // Clean feather so circular portrait border never clips a square quad
            float outerFade = 1.0 - smoothstep(0.84, 0.985, rOuter);
            hdr = clamp(hdr, vec3(0.0), vec3(6.0)) * outerFade;

            float peak = max(hdr.r, max(hdr.g, hdr.b));
            float alpha = max(shadowOcc * outerFade, clamp(smoothstep(0.003, 0.14, peak) * outerFade, 0.0, 1.0));
            hdr = mix(hdr, vec3(0.0), shadowOcc * (1.0 - beltOcc));

            gl_FragColor = vec4(hdr, alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        depthWrite: false
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 2.04), this.sgrAMat);
      g.add(quad);
      return g;
    });

    this.setTarget("earth");
  }

  private buildBody(key: string, builder: () => THREE.Group): void {
    const group = builder();
    group.visible = false;
    this.bodies.set(key, group);
    this.scene.add(group);
  }

  public setTarget(key: string): void {
    this.activeKey = this.bodies.has(key) ? key : "earth";
    this.bodies.forEach((group, k) => {
      group.visible = k === this.activeKey;
    });
    // Slightly tighter camera for non-ringed bodies
    if (
      this.activeKey === "saturn" ||
      this.activeKey === "haumea" ||
      this.activeKey === "voyager1" ||
      this.activeKey === "jwst" ||
      this.activeKey.startsWith("belt-") ||
      this.activeKey.startsWith("comet-")
    ) {
      this.camera.position.set(0, 0.14, 3.95);
    } else if (this.activeKey === "uranus") {
      this.camera.position.set(0, 0.12, 3.55);
    } else if (this.activeKey === "sun" || this.activeKey === "sgrA") {
      this.camera.position.set(0, 0, 3.35);
    } else {
      this.camera.position.set(0, 0.08, 3.15);
    }
  }

  public setSpectralMode(mode: 0 | 1 | 2): void {
    if (this.sgrAMat) {
      this.sgrAMat.uniforms.uSpectralMode.value = mode;
    }
  }

  public render(elapsed: number, delta: number): void {
    const active = this.bodies.get(this.activeKey);
    if (!active) return;

    if (this.activeKey === "sun" && this.sunMat) {
      this.sunMat.uniforms.uTime.value = elapsed;
    } else if (this.activeKey === "sgrA" && this.sgrAMat) {
      this.sgrAMat.uniforms.uTime.value = elapsed;
    } else if (this.activeKey === "earth") {
      const clouds = active.getObjectByName("clouds");
      if (clouds) clouds.rotation.y += delta * 0.04;
    } else {
      const spin = active.getObjectByName("spin");
      if (spin) spin.rotation.y += delta * 0.09;
    }

    this.spinY += delta * 0.05;
    this.renderer.render(this.scene, this.camera);
  }
}
