import { describe, expect, it } from 'vitest';
import { GridFireSim } from './gridSim';
import { CellState, type SimConfig } from './types';

const config: SimConfig = {
  width: 60, height: 60, cellSize: 30, stepSeconds: 30, seed: 42,
  wind: { direction: 0, speed: 8 },
};

function burnedOrBurning(sim: GridFireSim): number {
  let n = 0;
  for (const s of sim.snapshot().state) if (s === CellState.Burning || s === CellState.Burned) n++;
  return n;
}

function flatSim(cfg: SimConfig): GridFireSim {
  const n = cfg.width * cfg.height;
  return new GridFireSim(cfg, {
    time: 0, state: new Uint8Array(n), fuel: new Float32Array(n).fill(0.8),
    elevation: new Float32Array(n), burnLeft: new Uint16Array(n),
    wind: { ...cfg.wind }, rngState: 1,
  });
}

describe('GridFireSim', () => {
  it('is deterministic for the same seed', () => {
    const a = new GridFireSim(config);
    const b = new GridFireSim(config);
    a.ignite(30, 30); b.ignite(30, 30);
    for (let i = 0; i < 60; i++) { a.step(); b.step(); }
    expect(Array.from(a.snapshot().state)).toEqual(Array.from(b.snapshot().state));
  });

  it('spreads further downwind than upwind', () => {
    const sim = flatSim(config); // wind blows toward +x
    sim.ignite(30, 30);
    for (let i = 0; i < 40; i++) sim.step();
    const { state, width } = sim.snapshot();
    let east = 0, west = 0;
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
      if (state[y * width + x] === CellState.Unburned) continue;
      if (x > 30) east++; else if (x < 30) west++;
    }
    expect(east).toBeGreaterThan(west * 1.5);
  });

  it('does not burn through barriers', () => {
    const sim = flatSim(config);
    for (let y = 0; y < 60; y++) sim.setBarrier(40, y);
    sim.ignite(30, 30);
    for (let i = 0; i < 200; i++) sim.step();
    const { state, width } = sim.snapshot();
    for (let y = 0; y < 60; y++) for (let x = 41; x < 60; x++) {
      expect(state[y * width + x]).toBe(CellState.Unburned);
    }
  });

  it('clones independently', () => {
    const sim = new GridFireSim(config);
    sim.ignite(30, 30);
    for (let i = 0; i < 10; i++) sim.step();
    const before = burnedOrBurning(sim);
    const copy = sim.clone();
    for (let i = 0; i < 30; i++) copy.step();
    expect(burnedOrBurning(sim)).toBe(before);
  });

  it('runs uphill faster than downhill, and survives cliffs', () => {
    const cfg: SimConfig = { ...config, wind: { direction: 0, speed: 0 } };
    const n = cfg.width * cfg.height;
    const run = (risePerCell: number) => {
      const elevation = Float32Array.from({ length: n }, (_, i) => (i % cfg.width) * risePerCell);
      const sim = GridFireSim.fromTerrain(cfg, { fuel: new Float32Array(n).fill(0.8), elevation, state: new Uint8Array(n) });
      sim.ignite(30, 30);
      for (let i = 0; i < 25; i++) sim.step();
      let up = 0, down = 0;
      sim.snapshot().state.forEach((s, i) => {
        if (s === CellState.Unburned) return;
        if (i % cfg.width > 30) up++; else if (i % cfg.width < 30) down++;
      });
      return { up, down };
    };
    const hill = run(10);
    expect(hill.up).toBeGreaterThan(hill.down * 1.5);
    const cliff = run(300);
    expect(cliff.up).toBeGreaterThan(cliff.down);
  });
});
