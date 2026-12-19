import * as THREE from "three";
import type { EarthTextureBundle, PlanetTextureBundle } from "./planet-textures.ts";
import {
  createAtmosphereMaterial,
  createEarthCloudsMaterial,
  createEarthMaterial,
  createPlanetRingMaterial,
  createSunMaterial
} from "./planet-shaders.ts";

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
  private activeKey = "saturn";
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

    // Sgr A* portrait
    this.buildBody("sgrA", () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.SphereGeometry(0.46, 36, 36), new THREE.MeshBasicMaterial({ color: 0x000000 })));
      const ringGeo = new THREE.RingGeometry(0.48, 0.56, 64);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd078, side: THREE.DoubleSide });
      g.add(new THREE.Mesh(ringGeo, ringMat));
      const diskGeo = new THREE.RingGeometry(0.50, 1.38, 96);
      const diskMat = new THREE.MeshBasicMaterial({
        map: textures.coronaSprite,
        color: 0xffaa42,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const disk = new THREE.Mesh(diskGeo, diskMat);
      disk.rotation.x = Math.PI * 0.42;
      g.add(disk);
      return g;
    });

    this.setTarget("saturn");
  }

  private buildBody(key: string, builder: () => THREE.Group): void {
    const group = builder();
    group.visible = false;
    this.bodies.set(key, group);
    this.scene.add(group);
  }

  public setTarget(key: string): void {
    this.activeKey = this.bodies.has(key) ? key : "saturn";
    this.bodies.forEach((group, k) => {
      group.visible = k === this.activeKey;
    });
    // Slightly tighter camera for non-ringed bodies
    if (this.activeKey === "saturn" || this.activeKey.startsWith("belt-") || this.activeKey.startsWith("comet-")) {
      this.camera.position.set(0, 0.14, 3.95);
    } else if (this.activeKey === "uranus") {
      this.camera.position.set(0, 0.12, 3.55);
    } else if (this.activeKey === "sun") {
      this.camera.position.set(0, 0, 3.35);
    } else {
      this.camera.position.set(0, 0.08, 3.15);
    }
  }

  public render(elapsed: number, delta: number): void {
    const active = this.bodies.get(this.activeKey);
    if (!active) return;

    if (this.activeKey === "sun" && this.sunMat) {
      this.sunMat.uniforms.uTime.value = elapsed;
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
