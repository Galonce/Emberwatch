import { CellState } from '../sim/types';
import type { Rng } from '../util/rng';
import type { OperatorPicture } from './operatorPicture';

/**
 * Heat classes used on US wildland fire infrared maps (NWCG / NIROPS):
 * intense heat (dense active fire), scattered heat (patchy), isolated heat (single sources).
 */
export const enum Heat {
  None = 0,
  Isolated = 1,
  Scattered = 2,
  Intense = 3,
}

/**
 * An approved IR mapping product: a heat perimeter plus heat classes, as a pilot or
 * IR interpreter would sign off on. It describes the fire as of `dataAsOf`, and only
 * reaches the operator at `publishedAt`, so it is always older than it looks.
 */
export interface PerimeterProduct {
  id: number;
  /** Simulated time the mapping pass ended: what the product describes. */
  dataAsOf: number;
  /** Simulated time it reached the operator, after stitching, interpretation and approval. */
  publishedAt: number;
  approvedBy: string;
  /** 1 where the cell is inside the heat perimeter. */
  inside: Uint8Array;
  heat: Uint8Array;
  /** Area inside the perimeter, in cells. */
  cells: number;
}

/** How often the team starts a new mapping product, and how long processing takes. */
export const MAPPING = {
  interval: 20 * 60,
  /** Reports older than this at the end of a pass don't count toward it. */
  window: 30 * 60,
  minDelay: 10 * 60,
  maxDelay: 25 * 60,
};

/**
 * Produces approved perimeters from the operator picture on a schedule. It reads only what
 * drones reported, never the simulation, so its mistakes are the picture's mistakes, plus age.
 */
export class PerimeterDesk {
  /** Newest published product first. */
  readonly published: PerimeterProduct[] = [];
  private pending: PerimeterProduct[] = [];
  private nextPass: number;
  private nextId = 1;

  constructor(private readonly approvedBy: string, firstPassAt = 15 * 60) {
    this.nextPass = firstPassAt;
  }

  get latest(): PerimeterProduct | null {
    return this.published[0] ?? null;
  }

  /** When the next product is expected to be published, if one is in processing. */
  get expectedAt(): number | null {
    return this.pending[0]?.publishedAt ?? null;
  }

  update(now: number, picture: OperatorPicture, rng: Rng): PerimeterProduct | null {
    if (now >= this.nextPass) {
      this.nextPass = now + MAPPING.interval;
      const delay = MAPPING.minDelay + rng() * (MAPPING.maxDelay - MAPPING.minDelay);
      const product = buildPerimeter(picture, now, now + delay, this.approvedBy, this.nextId);
      if (product) {
        this.nextId++;
        this.pending.push(product);
      }
    }
    let fresh: PerimeterProduct | null = null;
    while (this.pending[0] && this.pending[0].publishedAt <= now) {
      fresh = this.pending.shift()!;
      this.published.unshift(fresh);
      if (this.published.length > 3) this.published.pop();
    }
    return fresh;
  }
}

/**
 * The heat perimeter is the outline of everything reported burning or burned within the
 * window, with small gaps closed (as an interpreter would join a broken line). Heat classes
 * come from how densely burning reports cluster.
 */
export function buildPerimeter(
  picture: OperatorPicture, dataAsOf: number, publishedAt: number, approvedBy: string, id: number,
): PerimeterProduct | null {
  const { width, height, reportedState, lastSeen } = picture;
  const n = width * height;
  const fire = new Uint8Array(n);
  const hot = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const seen = lastSeen[i]!;
    if (seen < 0 || dataAsOf - seen > MAPPING.window) continue;
    const s = reportedState[i];
    if (s === CellState.Burning) hot[i] = 1;
    if (s === CellState.Burning || s === CellState.Burned) {
      fire[i] = 1;
      any = true;
    }
  }
  if (!any) return null;

  // Close small gaps: dilate twice, then erode twice.
  let inside = morph(fire, width, height, true);
  inside = morph(inside, width, height, true);
  inside = morph(inside, width, height, false);
  inside = morph(inside, width, height, false);
  // Never drop a reported fire cell.
  for (let i = 0; i < n; i++) if (fire[i]) inside[i] = 1;

  const heat = new Uint8Array(n);
  let cells = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (inside[i]) cells++;
      if (!hot[i]) continue;
      let near = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && hot[ny * width + nx]) near++;
      }
      heat[i] = near >= 10 ? Heat.Intense : near >= 3 ? Heat.Scattered : Heat.Isolated;
    }
  }
  return { id, dataAsOf, publishedAt, approvedBy, inside, heat, cells };
}

function morph(src: Uint8Array, width: number, height: number, dilate: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = dilate ? 0 : 1;
      for (let dy = -1; dy <= 1 && v === (dilate ? 0 : 1); dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          const s = nx >= 0 && ny >= 0 && nx < width && ny < height ? src[ny * width + nx]! : 0;
          if (dilate && s) { v = 1; break; }
          if (!dilate && !s) { v = 0; break; }
        }
      }
      out[y * width + x] = v;
    }
  }
  return out;
}
