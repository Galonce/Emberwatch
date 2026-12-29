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
export type AgeLabel = (product: PerimeterProduct, now: number, short: boolean) => string;

/** Where the operator is looking: zoom and pan, in device pixels. */
interface View {
  zoom: number;
  ox: number;
  oy: number;
}

const MAX_ZOOM = 8;

/**
 * Draws the map: satellite basemap, then a per-cell overlay, then roads, names and drones.
 *
 * The basemap is prior knowledge, like a paper map, so it stays faintly visible in unknown
 * areas. Everything about the FIRE comes from the overlay, and in 'operator' mode the overlay
 * reads only the OperatorPicture. 'truth' mode is a developer view, clearly labeled in the UI.
 *
 * The canvas is sized to its on-screen box at the device's pixel ratio, so labels stay sharp
 * and readable on a phone. Map layers zoom and pan; labels, lines and symbols keep their size.
 */
export class MapRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly overlay: OffscreenCanvas;
  private readonly overlayCtx: OffscreenCanvasRenderingContext2D;
  private readonly image: ImageData;
  /** Roads in basemap pixels, built once. */
  private readonly roads: Array<{ path: Path2D; width: number }>;
  private readonly places: MapData['places'];
  /** Basemap pixels per map cell. */
  private readonly scale: number;
  private readonly cellSize: number;
  private readonly mapWidth: number;
  private readonly mapHeight: number;
  private view: View = { zoom: 1, ox: 0, oy: 0 };
  /** Device pixels per CSS pixel. */
  private u = 1;
  /** On a small map, labels get shorter and smaller so they don't pile up. */
  private compact = false;
  private perimeterLayer: PerimeterLayer | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly basemap: ImageBitmap, map: MapData) {
    this.scale = basemap.width / map.width;
    this.cellSize = map.cellSize;
    this.mapWidth = map.width;
    this.mapHeight = map.height;
    canvas.style.aspectRatio = `${basemap.width} / ${basemap.height}`;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
    this.overlay = new OffscreenCanvas(map.width, map.height);
    const octx = this.overlay.getContext('2d');
    if (!octx) throw new Error('OffscreenCanvas 2D not supported');
    this.overlayCtx = octx;
    this.image = octx.createImageData(map.width, map.height);
    this.roads = map.roads.map((road) => {
      const path = new Path2D();
      for (const [x, y] of road.points) path.lineTo(x * this.scale, y * this.scale);
      return { path, width: road.rank === 2 ? 2 : 1 };
    });
    this.places = map.places;
    this.resize();
  }

  /** Match the canvas to its on-screen size. Cheap to call every frame. */
  private resize(): void {
    this.compact = this.canvas.clientWidth < 640 && !this.zoomed;
    const u = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * u));
    const h = Math.max(1, Math.round((w * this.basemap.height) / this.basemap.width));
    if (w === this.canvas.width && h === this.canvas.height && u === this.u) return;
    // Keep the same part of the map in view across a resize.
    const k = w / Math.max(1, this.canvas.width);
    this.view = { zoom: this.view.zoom, ox: this.view.ox * k, oy: this.view.oy * k };
    this.canvas.width = w;
    this.canvas.height = h;
    this.u = u;
    this.clampView();
  }

  /** Label size in device pixels: a little smaller on small maps. */
  private font(css: number): string {
    return `600 ${css * this.u * (this.compact ? 0.85 : 1)}px system-ui, sans-serif`;
  }

  /** Device pixels per basemap pixel at the current zoom. */
  private get k(): number {
    return (this.canvas.width / this.basemap.width) * this.view.zoom;
  }

  /** Map cell coordinates to device pixels. */
  private toScreen(x: number, y: number): { x: number; y: number } {
    const k = this.k * this.scale;
    return { x: x * k + this.view.ox, y: y * k + this.view.oy };
  }

  /** The map cell under a point given in client (CSS) coordinates, or null if off the map. */
  cellAtClient(clientX: number, clientY: number): { x: number; y: number } | null {
    const p = this.pointAtClient(clientX, clientY);
    return p ? { x: Math.floor(p.x), y: Math.floor(p.y) } : null;
  }

  /** Like cellAtClient, but the exact point in fractional cells. */
  pointAtClient(clientX: number, clientY: number): { x: number; y: number } | null {
    const box = this.canvas.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * this.canvas.width;
    const py = ((clientY - box.top) / box.height) * this.canvas.height;
    const k = this.k * this.scale;
    const x = (px - this.view.ox) / k;
    const y = (py - this.view.oy) / k;
    return x >= 0 && y >= 0 && x < this.mapWidth && y < this.mapHeight ? { x, y } : null;
  }

  /** Where a point in map cells is, in CSS pixels relative to the canvas's top-left corner. */
  cssOf(x: number, y: number): { x: number; y: number } {
    const s = this.toScreen(x, y);
    return { x: s.x / this.u, y: s.y / this.u };
  }

  /** A pin on the map, for a location being shared. */
  marker: { x: number; y: number } | null = null;

  get zoomed(): boolean {
    return this.view.zoom > 1.001;
  }

  /** Zoom by `factor` keeping the point under (clientX, clientY) fixed. */
  zoomAt(clientX: number, clientY: number, factor: number): void {
    const box = this.canvas.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * this.canvas.width;
    const py = ((clientY - box.top) / box.height) * this.canvas.height;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, this.view.zoom * factor));
    const f = zoom / this.view.zoom;
    this.view = { zoom, ox: px - (px - this.view.ox) * f, oy: py - (py - this.view.oy) * f };
    this.clampView();
  }

  /** Pan by a distance in client (CSS) pixels. */
  panBy(dx: number, dy: number): void {
    const box = this.canvas.getBoundingClientRect();
    this.view.ox += (dx / box.width) * this.canvas.width;
    this.view.oy += (dy / box.height) * this.canvas.height;
    this.clampView();
  }

  resetView(): void {
    this.view = { zoom: 1, ox: 0, oy: 0 };
  }

  /** Keep the map covering the whole canvas: no panning off the edge. */
  private clampView(): void {
    const w = this.canvas.width, h = this.canvas.height;
    const mw = w * this.view.zoom, mh = h * this.view.zoom;
    this.view.ox = Math.min(0, Math.max(w - mw, this.view.ox));
    this.view.oy = Math.min(0, Math.max(h - mh, this.view.oy));
  }

  draw(
    mode: ViewMode, truth: SimSnapshot, picture: OperatorPicture, drones: readonly Drone[],
    layers: LayerToggles, product: PerimeterProduct | null, ageLabel: AgeLabel,
  ): void {
    this.resize();
    const px = this.image.data;
    const { width, height } = this.image;
    const now = truth.time;
    // Pulse on the real clock, so active fire flickers the same at any sim speed.
    const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 300);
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
    const { u } = this;
    const k = this.k;
    const bw = this.basemap.width, bh = this.basemap.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Map layers, in basemap pixels.
    ctx.setTransform(k, 0, 0, k, this.view.ox, this.view.oy);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.basemap, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if (layers.live || mode === 'truth') ctx.drawImage(this.overlay, 0, 0, bw, bh);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.road;
    for (const road of this.roads) {
      ctx.lineWidth = (road.width * u) / k;
      ctx.stroke(road.path);
    }
    if (layers.perimeter && product) this.drawPerimeterMap(product, k);

    // Symbols and labels, in device pixels, so they keep their size when zoomed.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = this.font(12);
    for (const p of this.places) {
      const s = this.toScreen(p.x, p.y);
      const w = ctx.measureText(p.name).width;
      haloText(ctx, p.name, s.x - w / 2, s.y, COLORS.label, u);
    }
    if (layers.perimeter && product) this.drawPerimeterSymbols(ageLabel(product, now, this.compact));
    for (const d of drones) this.drawDrone(d);
    if (this.marker) this.drawMarker(this.marker);
    this.drawScaleBar();
  }

  private drawPerimeterMap(product: PerimeterProduct, k: number): void {
    if (this.perimeterLayer?.id !== product.id) this.perimeterLayer = buildPerimeterLayer(product, this.mapWidth, this.mapHeight, this.scale);
    const { heat, outline } = this.perimeterLayer;
    const ctx = this.ctx;
    ctx.drawImage(heat, 0, 0, this.basemap.width, this.basemap.height);
    ctx.lineCap = 'round';
    ctx.strokeStyle = COLORS.labelHalo;
    ctx.lineWidth = (4 * this.u) / k;
    ctx.stroke(outline);
    ctx.strokeStyle = COLORS.perimeter;
    ctx.lineWidth = (2 * this.u) / k;
    ctx.stroke(outline);
  }

  private drawPerimeterSymbols(label: string): void {
    const layer = this.perimeterLayer;
    if (!layer) return;
    const ctx = this.ctx;
    const { u } = this;
    ctx.strokeStyle = COLORS.heatIsolated;
    ctx.lineWidth = 1.5 * u;
    const r = Math.max(3 * u, this.k * this.scale * 0.6);
    for (const [x, y] of layer.isolated) {
      const s = this.toScreen(x + 0.5, y + 0.5);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.font = this.font(11);
    const top = this.toScreen(layer.top.x, layer.top.y);
    const w = ctx.measureText(label).width;
    const x = Math.min(this.canvas.width - w - 6 * u, Math.max(6 * u, top.x - w / 2));
    const y = Math.max(14 * u, top.y - 8 * u);
    haloText(ctx, label, x, y, COLORS.perimeter, u);
  }

  private drawMarker(m: { x: number; y: number }): void {
    const ctx = this.ctx;
    const { u } = this;
    const p = this.toScreen(m.x, m.y);
    // A map pin whose point sits exactly on the spot.
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(u, u);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-3, -8, -9, -12, -9, -19);
    ctx.arc(0, -19, 9, Math.PI, 0);
    ctx.bezierCurveTo(9, -12, 3, -8, 0, 0);
    ctx.closePath();
    ctx.fillStyle = COLORS.marker;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = COLORS.labelHalo;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -19, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.labelHalo;
    ctx.fill();
    ctx.restore();
  }

  /** A scale bar that stays a round distance and a sensible length at any zoom. */
  private drawScaleBar(): void {
    const ctx = this.ctx;
    const { u } = this;
    const perMeter = (this.k * this.scale) / this.cellSize;
    const meters = [5000, 2000, 1000, 500, 200, 100, 50].find((m) => m * perMeter <= 140 * u) ?? 50;
    const len = meters * perMeter;
    const x = 10 * u, y = this.canvas.height - 14 * u;
    ctx.fillStyle = COLORS.labelHalo;
    ctx.fillRect(x, y - 20 * u, len + 14 * u, 28 * u);
    ctx.strokeStyle = COLORS.label;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.moveTo(x + 7 * u, y - 5 * u);
    ctx.lineTo(x + 7 * u, y);
    ctx.lineTo(x + 7 * u + len, y);
    ctx.lineTo(x + 7 * u + len, y - 5 * u);
    ctx.stroke();
    ctx.font = this.font(12);
    const text = meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
    const w = ctx.measureText(text).width;
    haloText(ctx, text, x + 7 * u + len / 2 - w / 2, y - 5 * u, COLORS.label, u);
  }

  private drawDrone(d: Drone): void {
    const ctx = this.ctx;
    const { u } = this;
    // What the camera sees right now: a trapezoid on flat ground, bent by hills.
    if (d.footprint.length > 2) {
      ctx.beginPath();
      for (const p of d.footprint) {
        const s = this.toScreen(p.x, p.y);
        ctx.lineTo(s.x, s.y);
      }
      ctx.closePath();
      ctx.fillStyle = COLORS.droneFootprintFill;
      ctx.fill();
      ctx.strokeStyle = COLORS.droneFootprint;
      ctx.lineWidth = 1.25 * u;
      ctx.stroke();
    }
    // Recent track, fading with age.
    const pts = d.trail.map((p) => this.toScreen(p.x, p.y));
    const here = this.toScreen(d.x, d.y);
    pts.push(here);
    ctx.lineWidth = 1.5 * u;
    for (let i = 1; i < pts.length; i++) {
      ctx.strokeStyle = `rgba(127, 212, 255, ${(0.5 * i) / pts.length})`;
      ctx.beginPath();
      ctx.moveTo(pts[i - 1]!.x, pts[i - 1]!.y);
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
      ctx.stroke();
    }
    // The aircraft, pointing where it flies.
    ctx.save();
    ctx.translate(here.x, here.y);
    ctx.rotate(d.heading);
    ctx.scale(u, u);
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
    ctx.font = this.font(11);
    // Compact maps show just the name, plus a marker when the drone is out of action.
    const label = this.compact
      ? `${d.id}${d.phase === 'onTask' ? '' : d.phase === 'swapping' ? ' ⏸' : ' ↩'}`
      : `${d.id} ${Math.round(d.batteryShare * 100)}%${PHASE_LABEL[d.phase]}`;
    haloText(ctx, label, here.x + 8 * u, here.y - 8 * u, d.batteryShare < 0.25 && d.flying ? COLORS.droneLow : COLORS.drone, u);
  }
}

interface PerimeterLayer {
  id: number;
  /** Heat classes, one pixel per map cell. */
  heat: OffscreenCanvas;
  /** Perimeter line in basemap pixels. */
  outline: Path2D;
  isolated: Array<[number, number]>;
  /** Topmost point of the perimeter, in cells, for the label. */
  top: { x: number; y: number };
}

/**
 * Prepares a product to draw the way IR maps show it: a heat perimeter line around the fire,
 * filled intense and scattered heat, and isolated heat sources as rings.
 */
function buildPerimeterLayer(product: PerimeterProduct, width: number, height: number, s: number): PerimeterLayer {
  const heatCanvas = new OffscreenCanvas(width, height);
  const hctx = heatCanvas.getContext('2d')!;
  const { inside, heat } = product;
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && inside[y * width + x] === 1;

  const isolated: Array<[number, number]> = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h = heat[y * width + x];
      if (h === Heat.Intense) hctx.fillStyle = COLORS.heatIntense;
      else if (h === Heat.Scattered) hctx.fillStyle = COLORS.heatScattered;
      else {
        if (h === Heat.Isolated) isolated.push([x, y]);
        continue;
      }
      hctx.fillRect(x, y, 1, 1);
    }
  }

  // The perimeter: every cell edge between inside and outside.
  let top = { x: 0, y: Infinity };
  const outline = new Path2D();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isIn(x, y)) continue;
      if (y < top.y) top = { x: x + 0.5, y };
      if (!isIn(x, y - 1)) { outline.moveTo(x * s, y * s); outline.lineTo((x + 1) * s, y * s); }
      if (!isIn(x, y + 1)) { outline.moveTo(x * s, (y + 1) * s); outline.lineTo((x + 1) * s, (y + 1) * s); }
      if (!isIn(x - 1, y)) { outline.moveTo(x * s, y * s); outline.lineTo(x * s, (y + 1) * s); }
      if (!isIn(x + 1, y)) { outline.moveTo((x + 1) * s, y * s); outline.lineTo((x + 1) * s, (y + 1) * s); }
    }
  }
  return { id: product.id, heat: heatCanvas, outline, isolated, top };
}

const PHASE_LABEL = { onTask: '', returning: ' · returning', swapping: ' · battery swap', launching: ' · launching' };

function haloText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, color: string, u = 1,
): void {
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = COLORS.labelHalo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
