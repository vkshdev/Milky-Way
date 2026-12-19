import * as THREE from "three";
import { GALACTIC_CONSTANTS, type GalactocentricCoord } from "./galaxy-math.ts";

export interface SolarAnchorInstance {
  group: THREE.Group;
  worldPosition: THREE.Vector3;
  kpcPosition: GalactocentricCoord;
  update: (elapsed: number) => void;
  setVisible: (visible: boolean) => void;
}

export interface GalacticViewPreset {
  name: string;
  cameraPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  description: string;
}

export interface GalacticViewPresetsCollection {
  galaxyOverview: GalacticViewPreset;
  solSystem: GalacticViewPreset;
  sagittariusA: GalacticViewPreset;
}

export function createSolarAnchor(scaleFactor = 50.0): SolarAnchorInstance {
  const group = new THREE.Group();

  const solKpc = GALACTIC_CONSTANTS.SOLAR_POSITION;
  const solWorldPos = new THREE.Vector3(
    solKpc.x * scaleFactor,
    solKpc.y * scaleFactor,
    solKpc.z * scaleFactor
  );

  group.position.copy(solWorldPos);

  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    gradient.addColorStop(0.20, "rgba(255, 224, 152, 0.85)");
    gradient.addColorStop(0.55, "rgba(235, 178, 86, 0.25)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }

  const beaconTexture = new THREE.CanvasTexture(canvas);
  beaconTexture.colorSpace = THREE.SRGBColorSpace;

  const unit = scaleFactor / 50.0;
  const beaconSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: beaconTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  beaconSprite.scale.set(22 * unit, 22 * unit, 1);
  beaconSprite.userData.baseOpacity = 1.0;
  group.add(beaconSprite);

  // Crisp tiny golden locator ring inside the vast Orion Spur arm (proportional to galaxy!)
  const reticleRing = new THREE.Mesh(
    new THREE.RingGeometry(11 * unit, 12.6 * unit, 64),
    new THREE.MeshBasicMaterial({
      color: "#ffd080",
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  reticleRing.rotation.x = Math.PI / 2;
  reticleRing.userData.baseOpacity = 0.92;
  group.add(reticleRing);

  const outerRing = new THREE.Mesh(
    new THREE.RingGeometry(18 * unit, 19 * unit, 64),
    new THREE.MeshBasicMaterial({
      color: "#ffcf7d",
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  outerRing.rotation.x = Math.PI / 2;
  outerRing.userData.baseOpacity = 0.42;
  group.add(outerRing);

  return {
    group,
    worldPosition: solWorldPos,
    kpcPosition: solKpc,
    update: (elapsed: number) => {
      const pulse = 1.0 + Math.sin(elapsed * 2.2) * 0.1;
      beaconSprite.scale.set(22 * unit * pulse, 22 * unit * pulse, 1);
      outerRing.scale.setScalar(1.0 + Math.sin(elapsed * 1.6) * 0.08);
    },
    setVisible: (visible: boolean) => {
      group.visible = visible;
    }
  };
}

export function getGalacticViewPresets(scaleFactor = 300.0): GalacticViewPresetsCollection {
  const solPos = new THREE.Vector3(
    GALACTIC_CONSTANTS.SOLAR_POSITION.x * scaleFactor,
    GALACTIC_CONSTANTS.SOLAR_POSITION.y * scaleFactor,
    GALACTIC_CONSTANTS.SOLAR_POSITION.z * scaleFactor
  );
  const unit = scaleFactor / 50.0;

  // Elevated 3/4 view showing tight rocky inner system, asteroid belt, huge Jupiter/Saturn gap, and distant outer giants
  const solFrameTarget = new THREE.Vector3(solPos.x - 16, solPos.y + 2, solPos.z);

  return {
    galaxyOverview: {
      name: "Milky Way Overview",
      cameraPosition: new THREE.Vector3(0, 1280 * unit, 980 * unit),
      targetPosition: new THREE.Vector3(0, 0, 20 * unit),
      description: "Full macroscopic perspective of the Milky Way disc and spiral arms."
    },
    solSystem: {
      name: "Solar System (Orion Spur)",
      cameraPosition: new THREE.Vector3(solPos.x + 28, solPos.y + 92, solPos.z + 255),
      targetPosition: solFrameTarget,
      description: "Heliocentric coordinate frame at 8.2 kpc from Galactic Center."
    },
    sagittariusA: {
      name: "Sagittarius A* (Core)",
      cameraPosition: new THREE.Vector3(12 * (unit * 0.7), 24 * (unit * 0.7), 96 * (unit * 0.7)),
      targetPosition: new THREE.Vector3(0, 0, 0),
      description: "Supermassive black hole at the center of the Milky Way."
    }
  };
}
