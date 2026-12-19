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
}

interface CometState {
  config: CometConfig;
  group: THREE.Group;
  coma: THREE.Sprite;
  ionTail: THREE.Mesh;
  dustTail: THREE.Mesh;
  angle: number;
  prevPos: THREE.Vector3;
}

export interface CometsSystemInstance {
  group: THREE.Group;
  hitTargets: THREE.Object3D[];
  getCometPosition: (bodyKey: string, out: THREE.Vector3) => boolean;
  update: (delta: number, sunLocalPos: THREE.Vector3) => void;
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
    ionColor: "#78c8ff",
    dustColor: "#f0e2c6",
    tailLength: 26
  },
  {
    name: "Hale-Bopp",
    semiMajor: 145,
    eccentricity: 0.72,
    inclination: -0.52,
    ascNode: 2.3,
    speed: 0.085,
    phase: 3.4,
    ionColor: "#8ed8ff",
    dustColor: "#ffe9c9",
    tailLength: 38
  },
  {
    name: "Encke",
    semiMajor: 32,
    eccentricity: 0.65,
    inclination: 0.22,
    ascNode: 4.1,
    speed: 0.22,
    phase: 5.0,
    ionColor: "#9ee2ff",
    dustColor: "#e8dec8",
    tailLength: 16
  }
];

function createTailTexture(hex: string): THREE.CanvasTexture {
  const w = 128;
  const h = 32;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const col = new THREE.Color(hex);
    const r = Math.round(col.r * 255);
    const g = Math.round(col.g * 255);
    const b = Math.round(col.b * 255);

    const gradX = ctx.createLinearGradient(0, 0, w, 0);
    gradX.addColorStop(0.0, `rgba(${r},${g},${b},0.92)`);
    gradX.addColorStop(0.18, `rgba(${r},${g},${b},0.55)`);
    gradX.addColorStop(0.60, `rgba(${r},${g},${b},0.16)`);
    gradX.addColorStop(1.0, `rgba(${r},${g},${b},0.0)`);
    ctx.fillStyle = gradX;
    ctx.fillRect(0, 0, w, h);

    // Soft vertical feathering to zero at top/bottom edges
    ctx.globalCompositeOperation = "destination-in";
    const gradY = ctx.createLinearGradient(0, 0, 0, h);
    gradY.addColorStop(0.0, "rgba(0,0,0,0)");
    gradY.addColorStop(0.5, "rgba(0,0,0,1)");
    gradY.addColorStop(1.0, "rgba(0,0,0,0)");
    ctx.fillStyle = gradY;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
 * Eccentric comets with realistic dual tails:
 * - Blue-cyan ion tail pointing strictly away from the Sun (solar wind)
 * - Pale golden dust tail lagging subtly along the orbital path
 */
export function createCometsSystem(starSprite: THREE.Texture): CometsSystemInstance {
  const group = new THREE.Group();
  group.name = "CometsSystem";

  const nucleusGeo = new THREE.DodecahedronGeometry(0.32, 0);
  const nucleusMat = new THREE.MeshStandardMaterial({ color: "#b6bec8", roughness: 0.92, metalness: 0.05 });

  // Tail geometry shifted so origin (0,0,0) anchors at the comet coma and extends along +X
  const makeTailGeo = (len: number, halfWidth: number) => {
    const g = new THREE.PlaneGeometry(len, halfWidth * 2);
    g.translate(len * 0.5, 0, 0);
    return g;
  };

  const comets: CometState[] = [];
  const hitTargets: THREE.Object3D[] = [];
  const keyLookup = new Map<string, CometState>();
  const temp = new THREE.Vector3();
  const hitSphereGeo = new THREE.SphereGeometry(2.8, 10, 10);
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
        new THREE.LineBasicMaterial({ color: "#8cc4f0", transparent: true, opacity: 0.11, depthWrite: false })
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
        color: "#dff2ff",
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    coma.scale.setScalar(3.6);
    cGroup.add(coma);

    const ionTail = new THREE.Mesh(
      makeTailGeo(cfg.tailLength, 1.35),
      new THREE.MeshBasicMaterial({
        map: createTailTexture(cfg.ionColor),
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    cGroup.add(ionTail);

    const dustTail = new THREE.Mesh(
      makeTailGeo(cfg.tailLength * 0.78, 2.2),
      new THREE.MeshBasicMaterial({
        map: createTailTexture(cfg.dustColor),
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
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
      angle: cfg.phase,
      prevPos: evalCometPos(cfg, cfg.phase - 0.02, new THREE.Vector3())
    };
    comets.push(state);
    keyLookup.set(bodyKey, state);
  }

  const awayDir = new THREE.Vector3();
  const velDir = new THREE.Vector3();
  const dustDir = new THREE.Vector3();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const q = new THREE.Quaternion();

  return {
    group,
    hitTargets,
    getCometPosition: (bodyKey: string, out: THREE.Vector3) => {
      const c = keyLookup.get(bodyKey);
      if (!c) return false;
      c.group.getWorldPosition(out);
      return true;
    },
    update: (delta: number, sunLocalPos: THREE.Vector3) => {
      for (const c of comets) {
        c.prevPos.copy(c.group.position);
        const distSun = Math.max(8, c.group.position.distanceTo(sunLocalPos));
        // Real Kepler-like speed-up near the Sun (perihelion)!
        const periBoost = THREE.MathUtils.clamp(38.0 / distSun, 0.35, 3.2);
        c.angle += delta * c.config.speed * periBoost;

        evalCometPos(c.config, c.angle, temp);
        c.group.position.copy(temp);

        // Solar-wind ion tail strictly streams away from the Sun
        awayDir.copy(temp).sub(sunLocalPos).normalize();
        q.setFromUnitVectors(xAxis, awayDir);
        c.ionTail.quaternion.copy(q);

        // Dust tail blends away-from-Sun with opposite of orbital velocity
        velDir.copy(temp).sub(c.prevPos);
        if (velDir.lengthSq() > 1e-6) {
          velDir.normalize();
          dustDir.copy(awayDir).multiplyScalar(0.76).addScaledVector(velDir, -0.34).normalize();
        } else {
          dustDir.copy(awayDir);
        }
        q.setFromUnitVectors(xAxis, dustDir);
        c.dustTail.quaternion.copy(q);

        // Real sublimation brightness/length boost when approaching the Sun
        const activity = THREE.MathUtils.clamp(42.0 / distSun, 0.38, 1.35);
        c.ionTail.scale.set(activity, 0.8 + activity * 0.25, 1);
        c.dustTail.scale.set(activity * 0.92, 0.85 + activity * 0.28, 1);
        (c.ionTail.material as THREE.MeshBasicMaterial).opacity = Math.min(0.85, 0.45 * activity);
        (c.dustTail.material as THREE.MeshBasicMaterial).opacity = Math.min(0.62, 0.32 * activity);
        c.coma.scale.setScalar(2.4 + activity * 1.4);
      }
    }
  };
}
