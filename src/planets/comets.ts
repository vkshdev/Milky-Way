import * as THREE from "three";

interface CometConfig {
  name: string;
  semiMajor: number;
  eccentricity: number;
  inclination: number;
  ascNode: number;
  speed: number;
  phase: number;
  ionColor: string;
  dustColor: string;
  tailLength: number;
  seed: number;
}

interface CometState {
  config: CometConfig;
  group: THREE.Group;
  coma: THREE.Sprite;
  ionTail: THREE.Group;
  dustTail: THREE.Group;
  ionMat: THREE.ShaderMaterial;
  dustMat: THREE.ShaderMaterial;
  angle: number;
  prevPos: THREE.Vector3;
}

export interface CometsSystemInstance {
  group: THREE.Group;
  hitTargets: THREE.Object3D[];
  getCometPosition: (bodyKey: string, out: THREE.Vector3) => boolean;
  update: (delta: number, sunLocalPos: THREE.Vector3, elapsed?: number) => void;
}

const COMET_CONFIGS: CometConfig[] = [
  {
    name: "Halley",
    semiMajor: 68,
    eccentricity: 0.78,
    inclination: 0.34,
    ascNode: 0.5,
    speed: 0.14,
    phase: 1.1,
    ionColor: "#6ec6ff",
    dustColor: "#f2dfbc",
    tailLength: 8.5,
    seed: 1.3
  },
  {
    name: "Hale-Bopp",
    semiMajor: 145,
    eccentricity: 0.72,
    inclination: -0.52,
    ascNode: 2.3,
    speed: 0.085,
    phase: 3.4,
    ionColor: "#80d6ff",
    dustColor: "#ffe4b5",
    tailLength: 12,
    seed: 4.7
  },
  {
    name: "Encke",
    semiMajor: 32,
    eccentricity: 0.65,
    inclination: 0.22,
    ascNode: 4.1,
    speed: 0.22,
    phase: 5.0,
    ionColor: "#92e0ff",
    dustColor: "#eadbc2",
    tailLength: 6.2,
    seed: 7.9
  }
];

function createCometTailMaterial(
  colorHex: string,
  headColorHex: string,
  flowSpeed: number,
  swayAmp: number,
  seed: number,
  baseOpacity: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uColor: { value: new THREE.Color(colorHex) },
      uHeadColor: { value: new THREE.Color(headColorHex) },
      uFlowSpeed: { value: flowSpeed },
      uSwayAmp: { value: swayAmp },
      uSeed: { value: seed },
      uOpacity: { value: baseOpacity }
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSwayAmp;
      uniform float uSeed;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec3 p = position;
        float t = uv.x;
        // Subtle fanning outward along the tail + live solar-wind ripple sway
        p.y *= 0.28 + t * 1.45;
        p.y += sin(uTime * 2.6 - t * 6.5 + uSeed) * uSwayAmp * t * t;
        p.z += cos(uTime * 2.1 - t * 5.2 + uSeed * 1.7) * uSwayAmp * 0.55 * t * t;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif

      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uHeadColor;
      uniform float uFlowSpeed;
      uniform float uSeed;
      uniform float uOpacity;

      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * vnoise(p);
          p = p * 2.07 + vec2(7.3, 3.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        float x = vUv.x; // 0 = coma head, 1 = far tail tip
        float y = (vUv.y - 0.5) * 2.0; // -1..1 across tail width

        // Taper smoothly away from the bright head
        float lenFade = pow(max(1.0 - x, 0.0001), 1.55) * smoothstep(0.0, 0.05, x);
        // Tighter core right at head, fanning gently toward the tip
        float widthSpread = 0.34 + x * 0.66;
        float yNorm = y / widthSpread;
        float crossFade = exp(-(yNorm * yNorm) * 3.8) * (1.0 - smoothstep(0.72, 1.0, abs(yNorm)));

        // Streaming plasma filaments rushing continuously outward from the head
        float flow = uTime * uFlowSpeed + uSeed * 3.0;
        float streamA = fbm(vec2(x * 5.2 - flow, yNorm * 4.5 + uSeed));
        float streamB = fbm(vec2(x * 9.5 - flow * 1.45, yNorm * 8.2 - uSeed * 0.6));
        float filaments = mix(streamA, streamB, 0.45);
        float streaks = 0.55 + 0.95 * smoothstep(0.28, 0.78, filaments);

        // Surging solar-wind gust pulses traveling down the tail
        float gust = 0.78 + 0.34 * sin(x * 9.0 - uTime * (uFlowSpeed * 2.2) + uSeed * 2.0);

        float intensity = lenFade * crossFade * streaks * gust;
        vec3 col = mix(uHeadColor, uColor, smoothstep(0.02, 0.36, x));
        // Extra crisp bright spine down the middle of the tail
        float spine = exp(-(yNorm * yNorm) * 14.0) * pow(max(1.0 - x, 0.0001), 2.1);
        col += uHeadColor * spine * 0.65;

        float alpha = clamp(intensity * uOpacity, 0.0, 0.92);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * (0.95 + filaments * 0.55), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

function createCrossedTailMesh(len: number, halfWidth: number, mat: THREE.ShaderMaterial): THREE.Group {
  const grp = new THREE.Group();
  const geo = new THREE.PlaneGeometry(len, halfWidth * 2, 24, 1);
  geo.translate(len * 0.5, 0, 0);

  // Two crossed planes at 90 deg so tail stays volumetric from every camera angle
  const p1 = new THREE.Mesh(geo, mat);
  const p2 = new THREE.Mesh(geo, mat);
  p2.rotation.x = Math.PI * 0.5;
  grp.add(p1, p2);
  return grp;
}

function evalCometPos(cfg: CometConfig, angle: number, out: THREE.Vector3): THREE.Vector3 {
  const a = cfg.semiMajor;
  const e = cfg.eccentricity;
  const p = a * (1 - e * e);
  const r = p / (1 + e * Math.cos(angle));
  const lx = r * Math.cos(angle);
  const lz = r * Math.sin(angle);
  const ly = lz * Math.sin(cfg.inclination);
  const rz = lz * Math.cos(cfg.inclination);

  const cosN = Math.cos(cfg.ascNode);
  const sinN = Math.sin(cfg.ascNode);
  return out.set(lx * cosN - rz * sinN, ly, lx * sinN + rz * cosN);
}

/**
 * Eccentric comets with animated volumetric GLSL plasma tails:
 * - Streaming blue-cyan ion tail swaying in solar wind strictly away from the Sun
 * - Billowing pale golden dust tail lagging smoothly along the orbital path
 */
export function createCometsSystem(starSprite: THREE.Texture): CometsSystemInstance {
  const group = new THREE.Group();
  group.name = "CometsSystem";

  const nucleusGeo = new THREE.DodecahedronGeometry(0.21, 0);
  const nucleusMat = new THREE.MeshStandardMaterial({ color: "#b6bec8", roughness: 0.92, metalness: 0.05 });

  const comets: CometState[] = [];
  const hitTargets: THREE.Object3D[] = [];
  const keyLookup = new Map<string, CometState>();
  const temp = new THREE.Vector3();
  const hitSphereGeo = new THREE.SphereGeometry(2.4, 10, 10);
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });

  for (const cfg of COMET_CONFIGS) {
    // Faint eccentric elliptical orbit path
    const orbitPts: THREE.Vector3[] = [];
    const segs = 128;
    for (let i = 0; i <= segs; i += 1) {
      orbitPts.push(evalCometPos(cfg, (i / segs) * Math.PI * 2, new THREE.Vector3()));
    }
    group.add(
      new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(orbitPts),
        new THREE.LineBasicMaterial({ color: "#8cc4f0", transparent: true, opacity: 0.18, depthWrite: false })
      )
    );

    const cGroup = new THREE.Group();
    const bodyKey = `comet-${cfg.name.toLowerCase()}`;
    cGroup.name = `Comet_${cfg.name}`;

    const nucleus = new THREE.Mesh(nucleusGeo, nucleusMat);
    nucleus.userData.bodyKey = bodyKey;
    cGroup.add(nucleus);

    const hitSphere = new THREE.Mesh(hitSphereGeo, hitMat);
    hitSphere.userData.bodyKey = bodyKey;
    cGroup.add(hitSphere);
    hitTargets.push(hitSphere);

    const coma = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: starSprite,
        color: "#e6f5ff",
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    coma.scale.setScalar(2.5);
    cGroup.add(coma);

    const ionMat = createCometTailMaterial(cfg.ionColor, "#eef9ff", 2.4, 0.52, cfg.seed, 0.90);
    const ionTail = createCrossedTailMesh(cfg.tailLength, 0.80, ionMat);
    cGroup.add(ionTail);

    const dustMat = createCometTailMaterial(cfg.dustColor, "#fff6e2", 1.3, 0.40, cfg.seed + 5.2, 0.58);
    const dustTail = createCrossedTailMesh(cfg.tailLength * 0.78, 1.10, dustMat);
    cGroup.add(dustTail);

    const initPos = evalCometPos(cfg, cfg.phase, new THREE.Vector3());
    cGroup.position.copy(initPos);
    group.add(cGroup);

    const state: CometState = {
      config: cfg,
      group: cGroup,
      coma,
      ionTail,
      dustTail,
      ionMat,
      dustMat,
      angle: cfg.phase,
      prevPos: evalCometPos(cfg, cfg.phase - 0.02, new THREE.Vector3())
    };
    comets.push(state);
    keyLookup.set(bodyKey, state);
  }

  const trailDir = new THREE.Vector3();
  const behindPos = new THREE.Vector3();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const q = new THREE.Quaternion();
  let internalTime = 0;

  return {
    group,
    hitTargets,
    getCometPosition: (bodyKey: string, out: THREE.Vector3) => {
      const c = keyLookup.get(bodyKey);
      if (!c) return false;
      c.group.getWorldPosition(out);
      return true;
    },
    update: (delta: number, sunLocalPos: THREE.Vector3, elapsed?: number) => {
      internalTime = elapsed !== undefined ? elapsed : internalTime + delta;
      for (const c of comets) {
        c.prevPos.copy(c.group.position);
        const distSun = Math.max(8, c.group.position.distanceTo(sunLocalPos));
        // Real Kepler speed-up near the Sun (perihelion)
        const periBoost = THREE.MathUtils.clamp(38.0 / distSun, 0.35, 3.2);
        c.angle += delta * c.config.speed * periBoost;

        evalCometPos(c.config, c.angle, temp);
        c.group.position.copy(temp);

        // Align both glowing plasma tails cleanly BEHIND the comet's orbital trajectory
        evalCometPos(c.config, c.angle - 0.025, behindPos);
        trailDir.copy(behindPos).sub(temp);
        if (trailDir.lengthSq() > 1e-8) {
          trailDir.normalize();
          q.setFromUnitVectors(xAxis, trailDir);
          c.ionTail.quaternion.copy(q);
          c.dustTail.quaternion.copy(q);
        }

        // Real sublimation brightness/length boost + live flowing plasma shader clock
        const activity = THREE.MathUtils.clamp(40.0 / distSun, 0.68, 1.15);
        c.ionTail.scale.set(activity, 0.82 + activity * 0.22, 0.82 + activity * 0.22);
        c.dustTail.scale.set(activity * 0.92, 0.82 + activity * 0.24, 0.82 + activity * 0.24);

        c.ionMat.uniforms.uTime.value = internalTime;
        c.ionMat.uniforms.uOpacity.value = Math.min(0.92, 0.65 * activity);
        c.dustMat.uniforms.uTime.value = internalTime;
        c.dustMat.uniforms.uOpacity.value = Math.min(0.68, 0.39 * activity);

        const flicker = 1.0 + Math.sin(internalTime * 5.2 + c.config.seed) * 0.08 + Math.sin(internalTime * 11.7 + c.config.seed * 2.1) * 0.04;
        c.coma.scale.setScalar((1.65 + activity * 0.95) * flicker);
      }
    }
  };
}
