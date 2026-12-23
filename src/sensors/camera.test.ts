import { describe, expect, it } from 'vitest';
import { capture, footprint, THERMAL_CAMERA, type Terrain } from './camera';
import { CellState, type SimSnapshot } from '../sim/types';
import { createRng } from '../util/rng';

const DEG = Math.PI / 180;
const W = 120, H = 120, CS = 30;

function flat(): Terrain {
  return { width: W, height: H, cellSize: CS, elevation: new Float32Array(W * H) };
}

function snapshot(elevation: Float32Array, state = new Uint8Array(W * H)): SimSnapshot {
  return { time: 0, width: W, height: H, state, fuel: new Float32Array(W * H), elevation, wind: { direction: 0, speed: 0 } };
}

const span = (pts: Array<{ x: number; y: number }>, axis: 'x' | 'y') =>
  Math.max(...pts.map((p) => p[axis])) - Math.min(...pts.map((p) => p[axis]));

describe('camera footprint', () => {
  it('is a trapezoid when tilted: wider at the far edge than the near edge', () => {
    // Facing east (yaw 0), 40° below the horizon, 150 m up.
    const pts = footprint({ x: 20, y: 60, z: 150, yaw: 0, pitch: 40 * DEG }, THERMAL_CAMERA, flat(), 4);
    const near = pts.slice(0, 5); // bottom edge of the frame
    const far = pts.slice(8, 13); // top edge
    expect(Math.min(...far.map((p) => p.x))).toBeGreaterThan(Math.max(...near.map((p) => p.x)));
    expect(span(far, 'y')).toBeGreaterThan(span(near, 'y') * 1.5);
  });

  it('is close to a rectangle centered under the drone when looking straight down', () => {
    const pts = footprint({ x: 60, y: 60, z: 300, yaw: 0, pitch: 90 * DEG }, THERMAL_CAMERA, flat(), 4);
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    expect(cx).toBeCloseTo(60, 0);
    // 300 m up with a 32° vertical field of view covers about 172 m along track.
    expect(span(pts, 'x') * CS).toBeGreaterThan(150);
    expect(span(pts, 'x') * CS).toBeLessThan(200);
  });

  it('does not report ground hidden behind a ridge', () => {
    const elevation = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 40; x < 44; x++) elevation[y * W + x] = 200; // a wall
    const rng = createRng(1);
    // Low drone west of the wall, looking east over it at a shallow angle.
    const pass = capture({ x: 20, y: 60, z: 120, yaw: 0, pitch: 8 * DEG }, THERMAL_CAMERA, snapshot(elevation), CS, 'D1', rng);
    const behind = pass.observations.filter((o) => o.index % W > 50 && o.index % W < 60);
    expect(behind.length).toBe(0);
  });

  it('reports fire it can see, sometimes a cell off', () => {
    const state = new Uint8Array(W * H);
    for (let y = 55; y < 65; y++) for (let x = 55; x < 65; x++) state[y * W + x] = CellState.Burning;
    const pass = capture({ x: 60, y: 60, z: 300, yaw: 0, pitch: 90 * DEG }, THERMAL_CAMERA, snapshot(new Float32Array(W * H), state), CS, 'D1', createRng(2));
    const hot = pass.observations.filter((o) => o.state === CellState.Burning);
    expect(hot.length).toBeGreaterThan(10);
  });
});
