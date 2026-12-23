import { describe, expect, it } from 'vitest';
import { AIRFRAME, Drone } from './drone';
import type { FlightContext } from './drone';
import { createRng } from '../util/rng';

const W = 200, H = 200, CS = 30;
const terrain = { width: W, height: H, cellSize: CS, elevation: new Float32Array(W * H) };

function ctx(seed = 1): FlightContext {
  return { terrain, wind: { direction: 0, speed: 4 }, rng: createRng(seed), reportedFire: null, staleness: () => 0.5 };
}

describe('Drone', () => {
  it('orbits around the center rather than flying a fixed square', () => {
    const d = new Drone('D1', { kind: 'orbit', center: { x: 100, y: 100 }, radius: 15, clockwise: true, followFire: false },
      { x: 100, y: 130 }, 150, 1, terrain, createRng(3));
    const c = ctx();
    d.update(300, c); // get on station
    const dists: number[] = [];
    for (let i = 0; i < 120; i++) {
      d.update(5, c);
      dists.push(Math.hypot(d.x - 100, d.y - 100));
    }
    const mean = dists.reduce((a, b) => a + b, 0) / dists.length;
    expect(mean).toBeGreaterThan(11);
    expect(mean).toBeLessThan(19);
    // Imperfect: the distance from the center varies.
    expect(Math.max(...dists) - Math.min(...dists)).toBeGreaterThan(0.5);
  });

  it('flies home and swaps batteries when low, then relaunches', () => {
    const d = new Drone('D1', { kind: 'scout', waypoints: [{ x: 20, y: 20 }, { x: 180, y: 180 }] },
      { x: 100, y: 100 }, 150, 0.2, terrain, createRng(4));
    const c = ctx(2);
    const phases = new Set<string>();
    for (let t = 0; t < AIRFRAME.endurance; t += 5) {
      d.update(5, c);
      phases.add(d.phase);
    }
    expect(phases.has('returning')).toBe(true);
    expect(phases.has('swapping')).toBe(true);
    expect(d.battery).toBeGreaterThan(0);
  });
});
