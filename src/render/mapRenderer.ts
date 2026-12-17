import { CellState, type SimSnapshot } from '../sim/types';
import { Knowledge, type Drone } from '../sensors/types';
import type { OperatorPicture } from '../sensors/operatorPicture';
import { COLORS, type RGB } from './palette';

export type ViewMode = 'operator' | 'truth';

/**
 * Draws the map. In 'operator' mode it reads only the OperatorPicture.
 * 'truth' mode is a developer view of the simulation, clearly labeled in the UI.
 */
export class MapRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly buffer: OffscreenCanvas;
  private readonly bufferCtx: OffscreenCanvasRenderingContext2D;
  private readonly image: ImageData;
  /** Static terrain color (fuel + hillshade) per cell, computed once. */
  private readonly terrain: Uint8ClampedArray;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly width: number,
    private readonly height: number,
    snapshot: SimSnapshot,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
    this.buffer = new OffscreenCanvas(width, height);
    const bctx = this.buffer.getContext('2d');
    if (!bctx) throw new Error('OffscreenCanvas 2D not supported');
    this.bufferCtx = bctx;
    this.image = bctx.createImageData(width, height);
    this.terrain = buildTerrain(snapshot);
  }

  get cellPixels(): number {
    return this.canvas.width / this.width;
  }

  draw(mode: ViewMode, truth: SimSnapshot, picture: OperatorPicture, drones: readonly Drone[]): void {
    const px = this.image.data;
    const n = this.width * this.height;
    const now = truth.time;
    const pulse = 0.75 + 0.25 * Math.sin(now / 20);

    for (let i = 0; i < n; i++) {
      const o = i * 4;
      let state: number;
      let knowledge: Knowledge;
      if (mode === 'truth') {
        state = truth.state[i]!;
        knowledge = Knowledge.Known;
      } else {
        knowledge = picture.knowledgeAt(i, now);
        state = picture.reportedState[i]!;
      }

      if (knowledge === Knowledge.Unknown) {
        // Subtle checker so "unknown" reads as a texture, not as dark terrain.
        const x = i % this.width;
        const y = (i - x) / this.width;
        const c = COLORS.unknown;
        const k = ((x >> 1) + (y >> 1)) % 2 === 0 ? 0 : 6;
        px[o] = c[0] + k;
        px[o + 1] = c[1] + k;
        px[o + 2] = c[2] + k;
        px[o + 3] = 255;
        continue;
      }

      let r: number, g: number, b: number;
      switch (state) {
        case CellState.Burning: {
          const c = COLORS.burning;
          r = c[0]; g = c[1] * pulse; b = c[2];
          break;
        }
        case CellState.Burned:
          [r, g, b] = COLORS.burned;
          break;
        case CellState.Barrier:
          [r, g, b] = COLORS.barrier;
          break;
        default:
          r = this.terrain[i * 3]!;
          g = this.terrain[i * 3 + 1]!;
          b = this.terrain[i * 3 + 2]!;
      }

      if (knowledge === Knowledge.Estimated) {
        // Stale information: desaturate and dim toward the unknown color.
        const grey = (r + g + b) / 3;
        const u = COLORS.unknown;
        r = mix(mix(r, grey, 0.6), u[0], 0.35);
        g = mix(mix(g, grey, 0.6), u[1], 0.35);
        b = mix(mix(b, grey, 0.6), u[2], 0.35);
      }
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = 255;
    }

    this.bufferCtx.putImageData(this.image, 0, 0);
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.buffer, 0, 0, this.canvas.width, this.canvas.height);

    const s = this.cellPixels;
    for (const d of drones) {
      ctx.beginPath();
      ctx.arc(d.x * s, d.y * s, d.sensorRadius * s, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.droneFootprint;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(d.x * s, d.y * s, 4, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.drone;
      ctx.fill();
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(d.id, d.x * s + 7, d.y * s - 7);
    }
  }
}

function buildTerrain(snap: SimSnapshot): Uint8ClampedArray {
  const { width, height, fuel, elevation } = snap;
  const out = new Uint8ClampedArray(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const left = elevation[y * width + Math.max(0, x - 1)]!;
      const up = elevation[Math.max(0, y - 1) * width + x]!;
      const e = elevation[i]!;
      // Light from the northwest.
      const shade = 1 + Math.max(-0.25, Math.min(0.25, ((e - left) + (e - up)) * 0.02));
      const c = mixRgb(COLORS.lowFuel, COLORS.highFuel, fuel[i]!);
      out[i * 3] = c[0] * shade;
      out[i * 3 + 1] = c[1] * shade;
      out[i * 3 + 2] = c[2] * shade;
    }
  }
  return out;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRgb = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
