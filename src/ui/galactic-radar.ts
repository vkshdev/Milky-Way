import * as THREE from "three";
import { GALACTIC_CONSTANTS } from "../galaxy/galaxy-math.ts";

export interface GalacticRadarOptions {
  canvas: HTMLCanvasElement;
  scaleFactor?: number;
  backgroundImage?: HTMLCanvasElement;
  onRadarClick?: (galacticCoords: { x: number; z: number }) => void;
}

/**
 * Photorealistic top-down Milky Way Galactic Radar matching all 4 reference images:
 * - Lush spiral galaxy bitmap background generated from the same procedural renderer
 * - Crisp Sgr A* core callout & Sol bright dot + callout
 * - Live translucent white camera viewing-cone wedge
 */
export class GalacticRadar {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scaleFactor: number;
  private maxRadiusKpc = 17.5;
  private backgroundImage?: HTMLCanvasElement;
  private cachedBaseCanvas?: HTMLCanvasElement;

  constructor(options: GalacticRadarOptions) {
    this.canvas = options.canvas;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not acquire 2D rendering context for galactic radar");
    }
    this.ctx = ctx;
    this.scaleFactor = options.scaleFactor ?? 50.0;
    if (options.backgroundImage) {
      this.setBackgroundImage(options.backgroundImage);
    }

    if (options.onRadarClick) {
      this.canvas.addEventListener("click", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const clientX = ((e.clientX - rect.left) / rect.width) * this.canvas.width;
        const clientY = ((e.clientY - rect.top) / rect.height) * this.canvas.height;
        const cx = this.canvas.width * 0.5;
        const cy = this.canvas.height * 0.5;
        const pxPerKpc = (this.canvas.width * 0.44) / this.maxRadiusKpc;
        const xKpc = (clientX - cx) / pxPerKpc;
        const zKpc = (clientY - cy) / pxPerKpc;
        options.onRadarClick?.({ x: xKpc * this.scaleFactor, z: zKpc * this.scaleFactor });
      });
    }
  }

  public setBackgroundImage(img: HTMLCanvasElement): void {
    this.backgroundImage = img;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const base = document.createElement("canvas");
    base.width = w;
    base.height = h;
    const bctx = base.getContext("2d");
    if (bctx) {
      bctx.drawImage(img, 0, 0, w, h);
      const vig = bctx.createRadialGradient(cx, cy, w * 0.25, cx, cy, w * 0.58);
      vig.addColorStop(0, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, "rgba(4, 7, 14, 0.85)");
      bctx.fillStyle = vig;
      bctx.fillRect(0, 0, w, h);
      bctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
      bctx.lineWidth = 1.2;
      bctx.beginPath();
      bctx.moveTo(cx, 6);
      bctx.lineTo(cx, h - 6);
      bctx.moveTo(6, cy);
      bctx.lineTo(w - 6, cy);
      bctx.stroke();
    }
    this.cachedBaseCanvas = base;
  }

  public render(camera: THREE.Camera, _controlsTarget: THREE.Vector3, elapsed: number): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const pxPerKpc = (w * 0.44) / this.maxRadiusKpc;

    if (this.cachedBaseCanvas) {
      ctx.drawImage(this.cachedBaseCanvas, 0, 0);
    } else if (this.backgroundImage) {
      ctx.drawImage(this.backgroundImage, 0, 0, w, h);
    } else {
      ctx.fillStyle = "#040814";
      ctx.fillRect(0, 0, w, h);
    }

    // Sol marker on Orion Spur
    const solKpc = GALACTIC_CONSTANTS.SOLAR_POSITION;
    const solPxX = cx + solKpc.x * pxPerKpc;
    const solPxY = cy + solKpc.z * pxPerKpc;

    // Live camera FOV cone anchored neatly near camera position (clamped inside radar bounds)
    const camKpcX = THREE.MathUtils.clamp(camera.position.x / this.scaleFactor, -15, 15);
    const camKpcZ = THREE.MathUtils.clamp(camera.position.z / this.scaleFactor, -15, 15);
    const camPxX = cx + camKpcX * pxPerKpc;
    const camPxY = cy + camKpcZ * pxPerKpc;

    const viewVector = new THREE.Vector3();
    camera.getWorldDirection(viewVector);
    const viewAngle = Math.atan2(viewVector.z, viewVector.x);

    ctx.save();
    const coneLen = 28;
    const coneHalf = 0.36;
    const coneGrad = ctx.createRadialGradient(camPxX, camPxY, 2, camPxX, camPxY, coneLen);
    coneGrad.addColorStop(0, "rgba(255, 255, 255, 0.36)");
    coneGrad.addColorStop(1, "rgba(255, 255, 255, 0.04)");
    ctx.fillStyle = coneGrad;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(camPxX, camPxY);
    ctx.arc(camPxX, camPxY, coneLen, viewAngle - coneHalf, viewAngle + coneHalf);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Sgr A* core dot & hairline leader callout
    const corePulse = 1 + Math.sin(elapsed * 2.4) * 0.14;
    ctx.fillStyle = "#fff5d8";
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2 * corePulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + 3, cy - 3);
    ctx.lineTo(cx + 22, cy - 26);
    ctx.stroke();

    ctx.font = '600 18px "Share Tech Mono", monospace';
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.fillText("Sgr A*", cx + 25, cy - 23);

    // Sol bright dot + halo + hairline leader callout
    ctx.strokeStyle = "rgba(255, 215, 135, 0.72)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(solPxX, solPxY, 6.8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(solPxX, solPxY, 3.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
    ctx.beginPath();
    ctx.moveTo(solPxX + 5, solPxY + 5);
    ctx.lineTo(solPxX + 18, solPxY + 19);
    ctx.stroke();
    ctx.fillStyle = "#f4f4f6";
    ctx.fillText("Sol", solPxX + 21, solPxY + 23);
  }
}
