import * as THREE from "three";

export interface LabelAnchor {
  key: string;
  text: string;
  subtext?: string;
  worldPos: THREE.Vector3;
  stemHeight?: number;
  stemDx?: number;
  stemDy?: number;
  dotColor?: string;
  style: "vertical" | "arm-left" | "arm-right" | "core" | "sol-beacon" | "earth-rim" | "system-beacon";
  interactive?: boolean;
}

export interface SceneLabelsOptions {
  container: HTMLElement;
  onLabelClick: (key: string) => void;
}

/**
 * Projects 3D world positions onto 2D screen space for ultra-crisp hairline
 * planet stems, Milky Way spiral arm leader lines, and the 4-corner selection reticle.
 */
export class SceneLabels {
  private container: HTMLElement;
  private svgLayer: SVGSVGElement;
  private labelsLayer: HTMLDivElement;
  private reticleEl: HTMLDivElement;
  private labelPool: Map<string, HTMLButtonElement> = new Map();
  private lastSvgMarkup = "";
  private onLabelClick: (key: string) => void;
  private tempVec = new THREE.Vector3();

  constructor(options: SceneLabelsOptions) {
    this.container = options.container;
    this.onLabelClick = options.onLabelClick;

    this.svgLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svgLayer.setAttribute("class", "scene-labels-svg");
    this.container.appendChild(this.svgLayer);

    this.labelsLayer = document.createElement("div");
    this.labelsLayer.className = "scene-labels-html";
    this.container.appendChild(this.labelsLayer);

    this.reticleEl = document.createElement("div");
    this.reticleEl.className = "target-reticle hud-hidden";
    this.reticleEl.innerHTML =
      '<span class="ret-c ret-tl"></span><span class="ret-c ret-tr"></span><span class="ret-c ret-bl"></span><span class="ret-c ret-br"></span>';
    this.container.appendChild(this.reticleEl);
  }

  private getOrCreateLabel(anchor: LabelAnchor): HTMLButtonElement {
    let el = this.labelPool.get(anchor.key);
    if (!el) {
      el = document.createElement("button");
      el.type = "button";
      el.className = "scene-label-btn";
      el.dataset.key = anchor.key;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onLabelClick(anchor.key);
      });
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        this.onLabelClick(anchor.key);
      });
      this.labelPool.set(anchor.key, el);
      this.labelsLayer.appendChild(el);
    }
    return el;
  }

  public update(
    anchors: LabelAnchor[],
    camera: THREE.PerspectiveCamera,
    selectedKey: string | null,
    reticleWorldPos: THREE.Vector3 | null,
    reticleRadiusWorld: number,
    viewportW: number,
    viewportH: number
  ): void {
    const activeKeys = new Set<string>();
    const svgParts: string[] = [];

    for (const anchor of anchors) {
      this.tempVec.copy(anchor.worldPos).project(camera);
      if (this.tempVec.z < -1 || this.tempVec.z > 1) {
        continue;
      }

      const sx = (this.tempVec.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.tempVec.y * 0.5 + 0.5) * viewportH;
      if (sx < -60 || sx > viewportW + 60 || sy < -60 || sy > viewportH + 60) {
        continue;
      }

      activeKeys.add(anchor.key);
      const el = this.getOrCreateLabel(anchor);
      el.style.display = "block";
      el.classList.toggle("selected", anchor.key === selectedKey);
      el.classList.toggle("is-sol-beacon", anchor.style === "sol-beacon");
      el.style.pointerEvents = anchor.interactive ? "auto" : "none";

      if (anchor.subtext) {
        el.innerHTML = `<span class="lbl-main">${anchor.text}</span><span class="lbl-sub">${anchor.subtext}</span>`;
      } else {
        el.innerHTML = `<span class="lbl-main">${anchor.text}</span>`;
      }

      if (anchor.style === "vertical") {
        const stem = anchor.stemHeight ?? 28;
        const endY = sy - stem;
        svgParts.push(
          `<line x1="${sx.toFixed(1)}" y1="${(sy - 3).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${endY.toFixed(1)}" stroke="rgba(255,255,255,0.72)" stroke-width="1"/>`
        );
        el.style.left = `${(sx + 6).toFixed(1)}px`;
        el.style.top = `${(endY - 4).toFixed(1)}px`;
        el.style.transform = "translate(0, -100%)";
      } else if (anchor.style === "earth-rim") {
        svgParts.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.2" fill="#ffffff"/>`,
          `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${(sx + 10).toFixed(1)}" y2="${(sy - 18).toFixed(1)}" stroke="rgba(255,255,255,0.8)" stroke-width="1"/>`
        );
        el.style.left = `${(sx + 16).toFixed(1)}px`;
        el.style.top = `${(sy - 20).toFixed(1)}px`;
        el.style.transform = "translate(0, -50%)";
      } else if (anchor.style === "arm-left") {
        const kx = sx - 32;
        const ky = sy - 26;
        const tx = kx - 36;
        svgParts.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3" fill="#ffffff"/>`,
          `<polyline points="${sx.toFixed(1)},${sy.toFixed(1)} ${kx.toFixed(1)},${ky.toFixed(1)} ${tx.toFixed(1)},${ky.toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1"/>`
        );
        el.style.left = `${(tx - 8).toFixed(1)}px`;
        el.style.top = `${ky.toFixed(1)}px`;
        el.style.transform = "translate(-100%, -50%)";
      } else if (anchor.style === "arm-right" || anchor.style === "core") {
        const dx = anchor.style === "core" ? 36 : 38;
        const dy = anchor.style === "core" ? -24 : -30;
        const kx = sx + dx;
        const ky = sy + dy;
        const tx = kx + (anchor.style === "core" ? 28 : 42);
        svgParts.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${anchor.style === "core" ? 3.5 : 3}" fill="${anchor.style === "core" ? "#111" : "#fff"}" stroke="#fff" stroke-width="1.2"/>`,
          `<polyline points="${sx.toFixed(1)},${sy.toFixed(1)} ${kx.toFixed(1)},${ky.toFixed(1)} ${tx.toFixed(1)},${ky.toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1"/>`
        );
        el.style.left = `${(tx + 8).toFixed(1)}px`;
        el.style.top = `${ky.toFixed(1)}px`;
        el.style.transform = "translate(0, -50%)";
      } else if (anchor.style === "sol-beacon") {
        const tx = sx + 38;
        const ty = sy + 18;
        svgParts.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="12" fill="rgba(255,208,128,0.16)" stroke="#ffd382" stroke-width="1.6"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.2" fill="#ffffff"/>`,
          `<line x1="${(sx + 10).toFixed(1)}" y1="${(sy + 5).toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="rgba(255,215,140,0.85)" stroke-width="1"/>`
        );
        el.style.left = `${(tx + 6).toFixed(1)}px`;
        el.style.top = `${ty.toFixed(1)}px`;
        el.style.transform = "translate(0, -50%)";
      } else if (anchor.style === "system-beacon") {
        const dx = anchor.stemDx ?? 0;
        const dy = anchor.stemDy ?? -36;
        const tx = sx + dx;
        const ty = sy + dy;
        const col = anchor.dotColor ?? "#d8e6ff";
        svgParts.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="6.5" fill="rgba(255,255,255,0.08)" stroke="${col}" stroke-width="1.15" stroke-opacity="0.88"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.2" fill="${col}"/>`,
          `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="rgba(235,240,250,0.72)" stroke-width="1"/>`
        );
        el.style.left = `${(tx + (dx < -4 ? -6 : 6)).toFixed(1)}px`;
        el.style.top = `${ty.toFixed(1)}px`;
        el.style.transform = dx < -4 ? "translate(-100%, -50%)" : Math.abs(dx) <= 4 ? "translate(-50%, -100%)" : "translate(0, -50%)";
      }
    }

    const nextSvg = svgParts.join("");
    if (nextSvg !== this.lastSvgMarkup) {
      this.svgLayer.innerHTML = nextSvg;
      this.lastSvgMarkup = nextSvg;
    }

    this.labelPool.forEach((el, key) => {
      if (!activeKeys.has(key)) {
        el.style.display = "none";
      }
    });

    // Update 4-corner white selection reticle around selected planet
    if (reticleWorldPos && reticleRadiusWorld > 0) {
      this.tempVec.copy(reticleWorldPos).project(camera);
      if (this.tempVec.z >= -1 && this.tempVec.z <= 1) {
        const cx = (this.tempVec.x * 0.5 + 0.5) * viewportW;
        const cy = (-this.tempVec.y * 0.5 + 0.5) * viewportH;
        const camDist = Math.max(1, camera.position.distanceTo(reticleWorldPos));
        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        const pxRadius = (reticleRadiusWorld / (2 * camDist * Math.tan(fovRad * 0.5))) * viewportH;
        const boxW = Math.max(54, Math.min(240, pxRadius * 3.1));
        const boxH = Math.max(44, Math.min(180, pxRadius * 2.15));

        this.reticleEl.classList.remove("hud-hidden");
        this.reticleEl.style.left = `${cx.toFixed(1)}px`;
        this.reticleEl.style.top = `${cy.toFixed(1)}px`;
        this.reticleEl.style.width = `${boxW.toFixed(1)}px`;
        this.reticleEl.style.height = `${boxH.toFixed(1)}px`;
        return;
      }
    }
    this.reticleEl.classList.add("hud-hidden");
  }
}
