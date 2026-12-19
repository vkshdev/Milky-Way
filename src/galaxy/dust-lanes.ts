import * as THREE from "three";
import { SPIRAL_ARMS, type SpiralArmConfig, GALACTIC_CONSTANTS } from "./galaxy-math.ts";
import type { GalaxyTextureSet } from "./galaxy-texture.ts";

export interface DustLanesOptions {
  scaleFactor?: number;
  cloudsPerArm?: number;
  textures: GalaxyTextureSet;
}

export interface DustLanesInstance {
  group: THREE.Group;
  update: (elapsed: number) => void;
  setSpectralMode: (mode: number) => void;
}

/**
 * Filamentary soft interstellar dust wisps and delicate dusty-rose H-II pockets.
 * Replaces earlier hard round magenta dots so the spiral arms read naturally.
 */
export function createInterstellarDustLanes(options: DustLanesOptions): DustLanesInstance {
  const group = new THREE.Group();
  group.name = "InterstellarDustLanes";

  const scaleFactor = options.scaleFactor ?? 300.0;
  const unit = scaleFactor / 50.0;
  const cloudsPerArm = options.cloudsPerArm ?? 36;

  const dustMaterials: THREE.MeshBasicMaterial[] = [];
  const hiiMaterials: THREE.SpriteMaterial[] = [];
  const dustGeo = new THREE.PlaneGeometry(1, 1);

  const solX = GALACTIC_CONSTANTS.SOLAR_POSITION.x * scaleFactor;
  const solZ = GALACTIC_CONSTANTS.SOLAR_POSITION.z * scaleFactor;

  SPIRAL_ARMS.forEach((arm: SpiralArmConfig) => {
    for (let i = 0; i < cloudsPerArm; i += 1) {
      const progress = i / cloudsPerArm;
      const rKpc = arm.rMin + progress * (arm.rMax - arm.rMin);
      const theta = (Math.log(rKpc / arm.rMin) / Math.tan(arm.pitchAngle)) + arm.phase - 0.14;

      const r = rKpc * scaleFactor;
      const x = r * Math.cos(theta);
      const z = r * Math.sin(theta);
      const y = (Math.random() - 0.5) * 3.8;

      if (Math.hypot(x - solX, z - solZ) < 160.0 * unit) {
        continue;
      }

      const dustMat = new THREE.MeshBasicMaterial({
        map: options.textures.dustPuff,
        transparent: true,
        opacity: 0.20,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      dustMaterials.push(dustMat);

      const card = new THREE.Mesh(dustGeo, dustMat);
      card.position.set(x, y * unit, z);
      const cardScale = (28.0 + progress * 44.0) * unit * (0.85 + Math.random() * 0.3);
      card.scale.set(cardScale * 2.1, cardScale * 1.15, 1.0);
      card.rotation.x = Math.PI * 0.5;
      card.rotation.z = theta + Math.PI * 0.5;
      group.add(card);

      if (Math.random() < 0.24 && rKpc > 3.2 && rKpc < 12.2) {
        const hiiMat = new THREE.SpriteMaterial({
          map: options.textures.hiiPuff,
          transparent: true,
          opacity: 0.12,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        hiiMaterials.push(hiiMat);

        const hiiSprite = new THREE.Sprite(hiiMat);
        const hiiX = (r + (Math.random() - 0.5) * 14.0 * unit) * Math.cos(theta + 0.12);
        const hiiZ = (r + (Math.random() - 0.5) * 14.0 * unit) * Math.sin(theta + 0.12);
        hiiSprite.position.set(hiiX, (y + (Math.random() - 0.5) * 2.2) * unit, hiiZ);
        const hiiSize = (16.0 + Math.random() * 20.0) * unit;
        hiiSprite.scale.set(hiiSize * 1.4, hiiSize, 1.0);
        group.add(hiiSprite);
      }
    }
  });

  return {
    group,
    update: (elapsed: number) => {
      group.rotation.y = elapsed * 0.0022;
    },
    setSpectralMode: (mode: number) => {
      if (mode === 1) {
        dustMaterials.forEach((mat) => { mat.opacity = 0.04; });
        hiiMaterials.forEach((mat) => { mat.opacity = 0.10; });
      } else if (mode === 2) {
        dustMaterials.forEach((mat) => { mat.opacity = 0.12; mat.color.setHex(0x163864); });
        hiiMaterials.forEach((mat) => { mat.opacity = 0.42; });
      } else {
        dustMaterials.forEach((mat) => { mat.opacity = 0.20; mat.color.setHex(0xffffff); });
        hiiMaterials.forEach((mat) => { mat.opacity = 0.12; });
      }
    }
  };
}
