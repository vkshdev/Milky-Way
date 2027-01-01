import { BODY_ORDER, CELESTIAL_DATABASE, type CelestialBodyData } from "../planets/planet-data.ts";

export interface TargetInspectorOptions {
  cardElement: HTMLElement;
  onSelectBody: (key: string) => void;
  onFocusBody: (key: string) => void;
}

function makeMiniOrbStyle(key: string): string {
  const data = CELESTIAL_DATABASE[key];
  return data ? data.dotGradient : "radial-gradient(circle, #fff, #888)";
}

export class TargetInspector {
  private cardEl: HTMLElement;
  private titleEl: HTMLElement | null;
  private subtitleEl: HTMLElement | null;
  private portraitBtn: HTMLElement | null;
  private compareLeftOrb: HTMLElement | null;
  private compareLeftLabel: HTMLElement | null;
  private compareRightOrb: HTMLElement | null;
  private compareRightWrap: HTMLElement | null;
  private compareRightLabel: HTMLElement | null;
  private metricsGrid: HTMLElement | null;
  private barSegA: HTMLElement | null;
  private barSegB: HTMLElement | null;
  private barLabelA: HTMLElement | null;
  private barLabelB: HTMLElement | null;
  private captionEl: HTMLElement | null;
  private orbRowEl: HTMLElement | null;
  private toggleBtn: HTMLButtonElement | null;
  private collapsed = false;
  private activeKey = "earth";
  private onSelectBody: (key: string) => void;
  private onFocusBody: (key: string) => void;
  private orbButtons: Map<string, HTMLButtonElement> = new Map();

  constructor(options: TargetInspectorOptions) {
    this.cardEl = options.cardElement;
    this.onSelectBody = options.onSelectBody;
    this.onFocusBody = options.onFocusBody;

    this.titleEl = this.cardEl.querySelector("#inspector-title");
    this.subtitleEl = this.cardEl.querySelector("#inspector-subtitle");
    this.portraitBtn = this.cardEl.querySelector("#inspector-portrait-btn");
    this.compareLeftOrb = this.cardEl.querySelector("#compare-left-orb");
    this.compareLeftLabel = this.cardEl.querySelector("#compare-left-label");
    this.compareRightOrb = this.cardEl.querySelector("#compare-right-orb");
    this.compareRightWrap = this.cardEl.querySelector("#compare-right-wrap");
    this.compareRightLabel = this.cardEl.querySelector("#compare-right-label");
    this.metricsGrid = this.cardEl.querySelector("#inspector-metrics");
    this.barSegA = this.cardEl.querySelector("#comp-seg-a");
    this.barSegB = this.cardEl.querySelector("#comp-seg-b");
    this.barLabelA = this.cardEl.querySelector("#comp-label-a");
    this.barLabelB = this.cardEl.querySelector("#comp-label-b");
    this.captionEl = this.cardEl.querySelector("#inspector-caption");
    this.orbRowEl = this.cardEl.querySelector("#inspector-orb-row");
    this.toggleBtn = this.cardEl.querySelector("#inspector-toggle-btn");

    this.buildOrbSelector();

    this.portraitBtn?.addEventListener("click", () => {
      this.onFocusBody(this.activeKey);
    });

    this.toggleBtn?.addEventListener("click", () => {
      this.collapsed = !this.collapsed;
      this.cardEl.classList.toggle("inspector-collapsed", this.collapsed);
      if (this.toggleBtn) {
        this.toggleBtn.textContent = this.collapsed ? "+" : "−";
        this.toggleBtn.setAttribute("aria-expanded", String(!this.collapsed));
        this.toggleBtn.setAttribute("aria-label", this.collapsed ? "Expand inspector panel" : "Minimize inspector panel");
      }
    });
  }

  private buildOrbSelector(): void {
    if (!this.orbRowEl) return;
    this.orbRowEl.innerHTML = "";

    BODY_ORDER.forEach((key) => {
      const data = CELESTIAL_DATABASE[key];
      if (!data) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "planet-orb-btn";
      btn.title = `${data.title} (click to inspect, double-click to zoom)`;
      btn.setAttribute("aria-label", `Inspect ${data.title}`);
      btn.dataset.bodyKey = key;

      const orb = document.createElement("span");
      orb.className = "planet-orb-sphere";
      orb.style.background = data.dotGradient;

      if (data.hasRing) {
        const ring = document.createElement("span");
        ring.className = "planet-orb-ring";
        ring.style.borderColor = data.ringColor ?? "rgba(235, 220, 185, 0.8)";
        orb.appendChild(ring);
      }

      btn.appendChild(orb);

      btn.addEventListener("click", () => {
        this.onSelectBody(key);
      });
      btn.addEventListener("dblclick", () => {
        this.onFocusBody(key);
      });

      this.orbButtons.set(key, btn);
      this.orbRowEl!.appendChild(btn);
    });
  }

  public setTarget(targetKey: string): CelestialBodyData {
    const key = CELESTIAL_DATABASE[targetKey] ? targetKey : "saturn";
    const data = CELESTIAL_DATABASE[key];
    this.activeKey = key;

    if (this.titleEl) this.titleEl.textContent = data.title;
    if (this.subtitleEl) this.subtitleEl.textContent = data.subtitle;

    // Scale comparison graphic
    if (this.compareLeftOrb) {
      const px = Math.round(data.compareLeftRatio * 56);
      this.compareLeftOrb.style.width = `${px}px`;
      this.compareLeftOrb.style.height = `${px}px`;
      this.compareLeftOrb.style.background = makeMiniOrbStyle(data.compareLeftKey);
    }
    if (this.compareLeftLabel) {
      this.compareLeftLabel.textContent = data.compareLeftLabel;
    }

    if (this.compareRightOrb && this.compareRightWrap) {
      const px = Math.round(data.compareRightRatio * 58);
      this.compareRightOrb.style.width = `${px}px`;
      this.compareRightOrb.style.height = `${px}px`;
      if (data.compareRightKey === "moon") {
        this.compareRightOrb.style.background =
          "radial-gradient(circle at 30% 35%, #d6d9df 0%, #868b94 46%, #2c2f36 82%, #131519 100%)";
      } else {
        this.compareRightOrb.style.background = makeMiniOrbStyle(data.compareRightKey);
      }

      const existingRing = this.compareRightWrap.querySelector(".compare-ring");
      existingRing?.remove();
      if (data.hasRing && data.compareRightKey === key) {
        const ring = document.createElement("span");
        ring.className = "compare-ring";
        ring.style.width = `${Math.round(px * 1.95)}px`;
        ring.style.height = `${Math.round(px * 0.42)}px`;
        ring.style.borderColor = data.ringColor ?? "rgba(235, 217, 178, 0.85)";
        this.compareRightWrap.appendChild(ring);
      }
    }
    if (this.compareRightLabel) {
      this.compareRightLabel.textContent = data.compareRightLabel;
    }

    // 2x2 metrics grid
    if (this.metricsGrid) {
      this.metricsGrid.innerHTML = "";
      data.metrics.forEach((m) => {
        const cell = document.createElement("div");
        cell.className = "metric-cell";
        const lbl = document.createElement("span");
        lbl.className = "metric-label";
        lbl.textContent = m.label;
        const val = document.createElement("span");
        val.className = "metric-value";
        val.textContent = m.value;
        cell.appendChild(lbl);
        cell.appendChild(val);
        this.metricsGrid!.appendChild(cell);
      });
    }

    // Composition bar
    const [segA, segB] = data.composition;
    const total = Math.max(1, segA.percent + segB.percent);
    if (this.barSegA) {
      this.barSegA.style.width = `${((segA.percent / total) * 100).toFixed(1)}%`;
      this.barSegA.style.background = segA.color;
    }
    if (this.barSegB) {
      this.barSegB.style.width = `${((segB.percent / total) * 100).toFixed(1)}%`;
      this.barSegB.style.background = segB.color;
    }
    if (this.barLabelA) this.barLabelA.textContent = segA.label;
    if (this.barLabelB) this.barLabelB.textContent = segB.label;

    if (this.captionEl) this.captionEl.textContent = data.caption;

    this.orbButtons.forEach((btn, orbKey) => {
      btn.classList.toggle("active", orbKey === key);
    });

    return data;
  }

  public setVisible(visible: boolean): void {
    this.cardEl.classList.toggle("hud-hidden", !visible);
  }
}
