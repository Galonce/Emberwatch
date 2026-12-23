import { CellState, type SimSnapshot } from '../sim/types';
import { Knowledge } from '../sensors/types';
import type { Drone } from '../sensors/drone';
import { Heat, type PerimeterProduct } from '../sensors/perimeter';
import type { OperatorPicture } from '../sensors/operatorPicture';
import type { MapData } from '../locations/load';
import { COLORS, type RGB } from './palette';

export type ViewMode = 'operator' | 'truth';

/** Which report layers the operator has switched on. */
export interface LayerToggles {
  live: boolean;
  perimeter: boolean;
}

/** Formats a product's age for its map label. */
export type AgeLabel = (product: PerimeterProduct, now: number) => string;

/**
 * Draws the map: satellite basemap, then a per-cell overlay, then roads, names and drones.
 *
 * The basemap is prior knowledge, like a paper map, so it stays faintly visible in unknown
 * areas. Everything about the FIRE comes from the overlay, and in 'operator' mode the overlay
 * reads only the OperatorPicture. 'truth' mode is a developer view, clearly labeled in the UI.
 */
export class MapRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly overlay: OffscreenCanvas;
  private readonly overlayCtx: OffscreenCanvasRenderingContext2D;
  private readonly image: ImageData;
  /** Roads, place names and scale bar never change, so they are drawn once. */
  private readonly reference: OffscreenCanvas;
  private readonly scale: number;
  private readonly mapWidth: number;
  private readonly mapHeight: number;
  /** The drawn perimeter of the latest product, redrawn only when a new one arrives. */
  private perimeterLayer: { id: number; canvas: OffscreenCanvas; top: { x: number; y: number } } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly basemap: ImageBitmap, map: MapData) {
    canvas.width = basemap.width;
    canvas.height = basemap.height;
    this.scale = basemap.width / map.width;
    this.mapWidth = map.width;
    this.mapHeight = map.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
    this.overlay = new OffscreenCanvas(map.width, map.height);
    const octx = this.overlay.getContext('2d');
    if (!octx) throw new Error('OffscreenCanvas 2D not supported');
    this.overlayCtx = octx;
    this.image = octx.createImageData(map.width, map.height);
    this.reference = drawReference(map, basemap.width, basemap.height, this.scale);
  }

  draw(
    mode: ViewMode, truth: SimSnapshot, picture: OperatorPicture, drones: readonly Drone[],
    layers: LayerToggles, product: PerimeterProduct | null, ageLabel: AgeLabel,
  ): void {
    const px = this.image.data;
    const { width, height } = this.image;
    const now = truth.time;
    const pulse = 0.75 + 0.25 * Math.sin(now / 20);
    const put = (o: number, c: RGB, alpha: number) => {
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
      px[o + 3] = alpha * 255;
    };

    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      const knowledge = mode === 'truth' ? Knowledge.Known : picture.knowledgeAt(i, now);
      const state = mode === 'truth' ? truth.state[i]! : picture.reportedState[i]!;

      if (knowledge === Knowledge.Unknown) {
        // Checker so "unknown" reads as a texture, not as dark terrain.
        const x = i % width;
        const y = (i - x) / width;
        put(o, COLORS.unknown, ((x >> 1) + (y >> 1)) % 2 === 0 ? 0.8 : 0.7);
        continue;
      }
      const stale = knowledge === Knowledge.Estimated;
      if (state === CellState.Burning) {
        const c = COLORS.burning;
        // Old reports of fire stop pulsing and fade, but stay unmistakably fire.
        put(o, stale ? [200, 116, 70] : [c[0], c[1] * pulse, c[2]], stale ? 0.8 : 0.95);
      } else if (state === CellState.Burned) {
        put(o, stale ? COLORS.stale : COLORS.burned, stale ? 0.85 : 0.78);
      } else {
        put(o, COLORS.stale, stale ? 0.5 : 0);
      }
    }
    this.overlayCtx.putImageData(this.image, 0, 0);

    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.basemap, 0, 0);
    if (layers.live || mode === 'truth') ctx.drawImage(this.overlay, 0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.reference, 0, 0);
    if (layers.perimeter && product) this.drawPerimeter(product, ageLabel(product, now));

    const s = this.scale;
    for (const d of drones) drawDrone(ctx, d, s);
  }

  private drawPerimeter(product: PerimeterProduct, label: string): void {
    if (this.perimeterLayer?.id !== product.id) {
      this.perimeterLayer = { id: product.id, ...renderPerimeter(product, this.mapWidth, this.mapHeight, this.scale, this.canvas) };
    }
    const { canvas, top } = this.perimeterLayer;
    this.ctx.drawImage(canvas, 0, 0);
    this.ctx.font = '600 11px system-ui, sans-serif';
    const w = this.ctx.measureText(label).width;
    const x = Math.min(this.canvas.width - w - 6, Math.max(6, top.x - w / 2));
    const y = Math.max(14, top.y - 8);
    haloText(this.ctx, label, x, y, COLORS.perimeter);
  }
}

/**
 * Draws a product the way IR maps show it: a heat perimeter line around the fire, filled
 * intense and scattered heat, and isolated heat sources as rings.
 */
function renderPerimeter(
  product: PerimeterProduct, width: number, height: number, s: number, target: HTMLCanvasElement,
): { canvas: OffscreenCanvas; top: { x: number; y: number } } {
  const canvas = new OffscreenCanvas(target.width, target.height);
  const ctx = canvas.getContext('2d')!;
  const { inside, heat } = product;
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && inside[y * width + x] === 1;

  const isolated: Array<[number, number]> = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h = heat[y * width + x];
      if (h === Heat.Intense) ctx.fillStyle = COLORS.heatIntense;
      else if (h === Heat.Scattered) ctx.fillStyle = COLORS.heatScattered;
      else {
        if (h === Heat.Isolated) isolated.push([x, y]);
        continue;
      }
      ctx.fillRect(x * s, y * s, s, s);
    }
  }

  // The perimeter: every cell edge between inside and outside.
  let top = { x: 0, y: Infinity };
  ctx.beginPath();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isIn(x, y)) continue;
      if (y * s < top.y) top = { x: (x + 0.5) * s, y: y * s };
      if (!isIn(x, y - 1)) { ctx.moveTo(x * s, y * s); ctx.lineTo((x + 1) * s, y * s); }
      if (!isIn(x, y + 1)) { ctx.moveTo(x * s, (y + 1) * s); ctx.lineTo((x + 1) * s, (y + 1) * s); }
      if (!isIn(x - 1, y)) { ctx.moveTo(x * s, y * s); ctx.lineTo(x * s, (y + 1) * s); }
      if (!isIn(x + 1, y)) { ctx.moveTo((x + 1) * s, y * s); ctx.lineTo((x + 1) * s, (y + 1) * s); }
    }
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.labelHalo;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = COLORS.perimeter;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = COLORS.heatIsolated;
  ctx.lineWidth = 1.5;
  for (const [x, y] of isolated) {
    ctx.beginPath();
    ctx.arc((x + 0.5) * s, (y + 0.5) * s, Math.max(3, s * 0.6), 0, Math.PI * 2);
    ctx.stroke();
  }
  return { canvas, top };
}

const PHASE_LABEL = { onTask: '', returning: ' · returning', swapping: ' · battery swap', launching: ' · launching' };

function drawDrone(ctx: CanvasRenderingContext2D, d: Drone, s: number): void {
  // What the camera sees right now: a trapezoid on flat ground, bent by hills.
  if (d.footprint.length > 2) {
    ctx.beginPath();
    for (const p of d.footprint) ctx.lineTo(p.x * s, p.y * s);
    ctx.closePath();
    ctx.fillStyle = COLORS.droneFootprintFill;
    ctx.fill();
    ctx.strokeStyle = COLORS.droneFootprint;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
  // Recent track, fading with age.
  const n = d.trail.length;
  ctx.lineWidth = 1.5;
  for (let i = 1; i < n; i++) {
    ctx.strokeStyle = `rgba(127, 212, 255, ${(0.5 * i) / n})`;
    ctx.beginPath();
    ctx.moveTo(d.trail[i - 1]!.x * s, d.trail[i - 1]!.y * s);
    ctx.lineTo(d.trail[i]!.x * s, d.trail[i]!.y * s);
    ctx.stroke();
  }
  if (n > 0) {
    ctx.beginPath();
    ctx.moveTo(d.trail[n - 1]!.x * s, d.trail[n - 1]!.y * s);
    ctx.lineTo(d.x * s, d.y * s);
    ctx.stroke();
  }
  // The aircraft, pointing where it flies.
  const x = d.x * s, y = d.y * s;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(d.heading);
  ctx.beginPath();
  ctx.moveTo(7, 0);
  ctx.lineTo(-5, 4.5);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-5, -4.5);
  ctx.closePath();
  ctx.fillStyle = d.flying ? COLORS.drone : COLORS.droneGrounded;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.labelHalo;
  ctx.stroke();
  ctx.restore();
  ctx.font = '600 11px system-ui, sans-serif';
  const label = `${d.id} ${Math.round(d.batteryShare * 100)}%${PHASE_LABEL[d.phase]}`;
  haloText(ctx, label, x + 8, y - 8, d.batteryShare < 0.25 && d.flying ? COLORS.droneLow : COLORS.drone);
}

function drawReference(map: MapData, width: number, height: number, scale: number): OffscreenCanvas {
  const layer = new OffscreenCanvas(width, height);
  const ctx = layer.getContext('2d')!;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLORS.road;
  for (const road of map.roads) {
    ctx.lineWidth = road.rank === 2 ? 2 : 1;
    ctx.beginPath();
    for (const [x, y] of road.points) ctx.lineTo(x * scale, y * scale);
    ctx.stroke();
  }

  ctx.font = '600 12px system-ui, sans-serif';
  for (const p of map.places) {
    const w = ctx.measureText(p.name).width;
    const x = Math.min(width - w - 6, Math.max(6, p.x * scale - w / 2));
    haloText(ctx, p.name, x, Math.min(height - 8, Math.max(16, p.y * scale)), COLORS.label);
  }

  const km = 1000 / map.cellSize * scale;
  const y = height - 14;
  ctx.fillStyle = COLORS.labelHalo;
  ctx.fillRect(10, y - 20, km + 14, 28);
  ctx.strokeStyle = COLORS.label;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(17, y - 5);
  ctx.lineTo(17, y);
  ctx.lineTo(17 + km, y);
  ctx.lineTo(17 + km, y - 5);
  ctx.stroke();
  haloText(ctx, '1 km', 17 + km / 2 - 12, y - 5, COLORS.label);
  return layer;
}

function haloText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, color: string,
): void {
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.labelHalo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
