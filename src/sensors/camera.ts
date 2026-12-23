import { CellState, type SimSnapshot } from '../sim/types';
import { gaussian, type Rng } from '../util/rng';
import type { Observation } from './types';

/**
 * A gimbaled thermal camera, projected onto real terrain.
 *
 * Positions are in map cells (x east, y south), heights in meters above sea level.
 * Angles use the same convention as the wind: 0 = east, PI/2 = south.
 */
export interface CameraPose {
  x: number;
  y: number;
  /** Camera height above sea level, in meters. */
  z: number;
  /** Direction the camera faces, in radians. */
  yaw: number;
  /** Angle below the horizon, in radians. PI/2 looks straight down. */
  pitch: number;
}

export interface CameraSpec {
  /** Full horizontal and vertical field of view, in radians. */
  hfov: number;
  vfov: number;
  /** Beyond this slant range, in meters, the thermal image is too coarse to use. */
  maxRange: number;
  /**
   * Beyond this slant range a hot spot still stands out, but the crew can't confirm that
   * cooler ground is clear of fire, so it isn't reported.
   */
  clearRange: number;
}

/** Roughly a 640 x 512 radiometric thermal core with a ~40° lens, as on common public-safety drones. */
export const THERMAL_CAMERA: CameraSpec = {
  hfov: (40 * Math.PI) / 180,
  vfov: (32 * Math.PI) / 180,
  maxRange: 1400,
  clearRange: 900,
};

export interface Terrain {
  width: number;
  height: number;
  cellSize: number;
  elevation: Readonly<Float32Array>;
}

/** Ground height at a fractional cell position, bilinear. */
export function groundAt(t: Terrain, x: number, y: number): number {
  const cx = Math.min(t.width - 1.001, Math.max(0, x - 0.5));
  const cy = Math.min(t.height - 1.001, Math.max(0, y - 0.5));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const e = t.elevation;
  const i = y0 * t.width + x0;
  const top = e[i]! * (1 - fx) + e[i + 1]! * fx;
  const bottom = e[i + t.width]! * (1 - fx) + e[i + t.width + 1]! * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Where a ray from the camera through image point (a, b) meets the ground, with a and b in
 * -1..1 (b = 1 is the top of the frame). Rays that find no ground within range stop at range.
 */
function castRay(pose: CameraPose, spec: CameraSpec, t: Terrain, a: number, b: number): { x: number; y: number } {
  const { yaw, pitch } = pose;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const ta = Math.tan(spec.hfov / 2) * a;
  const tb = Math.tan(spec.vfov / 2) * b;
  // forward + a * right + b * up, in meters (x east, y south, z up)
  let dx = cp * cy + ta * -sy + tb * sp * cy;
  let dy = cp * sy + ta * cy + tb * sp * sy;
  let dz = -sp + tb * cp;
  const len = Math.hypot(dx, dy, dz);
  dx /= len; dy /= len; dz /= len;

  const step = t.cellSize / 2;
  const cs = t.cellSize;
  let px = pose.x * cs, py = pose.y * cs, pz = pose.z;
  for (let d = 0; d < spec.maxRange; d += step) {
    const nx = px + dx * step, ny = py + dy * step, nz = pz + dz * step;
    const g = groundAt(t, nx / cs, ny / cs);
    if (nz <= g) {
      // Refine between the last point above ground and this one.
      const above = pz - groundAt(t, px / cs, py / cs);
      const below = g - nz;
      const f = above / Math.max(1e-6, above + below);
      return { x: (px + dx * step * f) / cs, y: (py + dy * step * f) / cs };
    }
    px = nx; py = ny; pz = nz;
  }
  return { x: px / cs, y: py / cs };
}

/**
 * The patch of ground the camera sees, as a polygon in cell coordinates. Over flat ground and
 * an oblique gimbal this is a trapezoid; over hills its edges bend with the terrain.
 */
export function footprint(pose: CameraPose, spec: CameraSpec, t: Terrain, samplesPerEdge = 6): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  const n = samplesPerEdge;
  // Walk the frame edge: bottom left to right, right side up, top right to left, left side down.
  for (let i = 0; i < n; i++) pts.push(castRay(pose, spec, t, -1 + (2 * i) / n, -1));
  for (let i = 0; i < n; i++) pts.push(castRay(pose, spec, t, 1, -1 + (2 * i) / n));
  for (let i = 0; i < n; i++) pts.push(castRay(pose, spec, t, 1 - (2 * i) / n, 1));
  for (let i = 0; i < n; i++) pts.push(castRay(pose, spec, t, -1, 1 - (2 * i) / n));
  return pts;
}

function insidePolygon(poly: ReadonlyArray<{ x: number; y: number }>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** True if nothing in the terrain blocks the line from the camera to the ground at a cell center. */
function lineOfSight(pose: CameraPose, t: Terrain, cx: number, cy: number): boolean {
  const tz = groundAt(t, cx, cy) + 2;
  const dist = Math.hypot(cx - pose.x, cy - pose.y);
  const steps = Math.ceil(dist / 0.75);
  // Skip the last stretch, where the line meets its own cell's ground.
  for (let s = 1; s < steps - 1; s++) {
    const f = s / steps;
    const x = pose.x + (cx - pose.x) * f;
    const y = pose.y + (cy - pose.y) * f;
    const z = pose.z + (tz - pose.z) * f;
    if (groundAt(t, x, y) > z) return false;
  }
  return true;
}

export interface SensorPass {
  polygon: Array<{ x: number; y: number }>;
  observations: Observation[];
}

/**
 * Everything the camera reports from one frame.
 *
 * - Ground inside the footprint and in line of sight is reported as it is.
 * - Hidden ground (behind a ridge) is not reported at all.
 * - Active fire is hot, so it stands out, but small or distant fire can be missed, and each
 *   detection is placed with a georeferencing error that grows with range. A hot spot can land
 *   in the next cell over.
 */
export function capture(
  pose: CameraPose, spec: CameraSpec, truth: SimSnapshot, cellSize: number, droneId: string, rng: Rng,
): SensorPass {
  const terrain: Terrain = { width: truth.width, height: truth.height, cellSize, elevation: truth.elevation };
  const polygon = footprint(pose, spec, terrain);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of polygon) {
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const ground: Observation[] = [];
  const hot: Observation[] = [];
  const { width, height, state, time } = truth;
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(height - 1, Math.ceil(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, Math.ceil(x1)); x++) {
      const cx = x + 0.5, cy = y + 0.5;
      if (!insidePolygon(polygon, cx, cy)) continue;
      if (!lineOfSight(pose, terrain, cx, cy)) continue;
      const index = y * width + x;
      const s = state[index] as CellState;
      const range = Math.hypot((cx - pose.x) * cellSize, (cy - pose.y) * cellSize, groundAt(terrain, cx, cy) - pose.z);
      if (s !== CellState.Burning) {
        if (range <= spec.clearRange) ground.push({ index, state: s, time, droneId });
        continue;
      }
      const detectChance = range < 400 ? 0.97 : Math.max(0.35, 0.97 - ((range - 400) / (spec.maxRange - 400)) * 0.62);
      if (rng() > detectChance) continue;
      // GPS, gimbal angle and elevation-model error: about 5 m plus 2% of range, one sigma.
      const sigma = (5 + range * 0.02) / cellSize;
      const rx = Math.round(cx + gaussian(rng) * sigma - 0.5);
      const ry = Math.round(cy + gaussian(rng) * sigma - 0.5);
      if (rx < 0 || ry < 0 || rx >= width || ry >= height) continue;
      hot.push({ index: ry * width + rx, state: CellState.Burning, time, droneId });
    }
  }
  // Hot detections go last, so a misplaced hot spot isn't overwritten by the same frame.
  return { polygon, observations: ground.concat(hot) };
}

