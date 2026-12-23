import { createRng, type Rng } from '../util/rng';
import { valueNoise } from '../util/noise';
import { CellState, type FireSimulation, type SimConfig, type SimSnapshot, type Wind } from './types';

/**
 * Stochastic cellular-automaton fire model on a square grid.
 *
 * Each step, every burning cell may ignite each of its 8 neighbors with a probability
 * shaped by the neighbor's fuel, the wind (along vs. against), and slope (fire runs uphill).
 * A cell burns for a time proportional to its fuel, then burns out.
 *
 * This is a deliberately simple model. It is a believable ground truth for an operator
 * interface study, not a validated fire-behavior model.
 */

const NEIGHBORS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** Tuning constants. Kept together so they're easy to find and adjust. */
const TUNING = {
  baseSpreadChance: 0.06,
  windStrength: 0.2, // per m/s
  slopeStrength: 3.0,
  minBurnSteps: 4,
  burnStepsPerFuel: 10,
  /** Fuel below this does not carry fire. */
  fuelThreshold: 0.12,
  /** Steepest slope the model responds to (1 = 45°). Real terrain has cliffs; the exponential doesn't. */
  maxSlope: 1,
  /** No single step is a certainty, even uphill in a gale. */
  maxSpreadChance: 0.95,
};

/** The parts of the world that come from a map rather than from the fire. */
export interface GridTerrain {
  fuel: Float32Array;
  elevation: Float32Array;
  /** Starting state per cell: Unburned or Barrier. */
  state: Uint8Array;
}

export interface GridSimState {
  time: number;
  state: Uint8Array;
  fuel: Float32Array;
  elevation: Float32Array;
  /** Steps left before a burning cell burns out. */
  burnLeft: Uint16Array;
  wind: Wind;
  rngState: number;
}

export class GridFireSim implements FireSimulation {
  readonly config: Readonly<SimConfig>;
  private s: GridSimState;
  private rng: Rng;
  /** Cells currently burning, so a step only visits the fire front, not the whole grid. */
  private active: Set<number>;

  constructor(config: SimConfig, state?: GridSimState) {
    this.config = { ...config, wind: { ...config.wind } };
    this.s = state ?? GridFireSim.generateTerrain(config);
    this.rng = createRng(this.s.rngState);
    this.active = new Set();
    for (let i = 0; i < this.s.state.length; i++) {
      if (this.s.state[i] === CellState.Burning) this.active.add(i);
    }
  }

  /** A world with terrain from real map data. */
  static fromTerrain(config: SimConfig, terrain: GridTerrain): GridFireSim {
    const n = config.width * config.height;
    if (terrain.fuel.length !== n || terrain.elevation.length !== n || terrain.state.length !== n) {
      throw new Error('Terrain does not match the grid size');
    }
    return new GridFireSim(config, {
      time: 0,
      ...terrain,
      burnLeft: new Uint16Array(n),
      wind: { ...config.wind },
      rngState: config.seed ^ 0x9e3779b9,
    });
  }

  /** A synthetic world from noise. Used by tests. */
  static generateTerrain(config: SimConfig): GridSimState {
    const { width, height, seed } = config;
    const n = width * height;
    const fuelNoise = valueNoise(width, height, seed, 4, 24);
    const elevNoise = valueNoise(width, height, seed + 101, 3, 48);
    const fuel = new Float32Array(n);
    const elevation = new Float32Array(n);
    const state = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      elevation[i] = elevNoise[i]! * 300; // 0..300 m of relief
      const f = fuelNoise[i]!;
      fuel[i] = Math.min(1, Math.max(0, (f - 0.25) * 1.6));
      // A few low basins become lakes, which act as natural barriers.
      if (elevNoise[i]! < 0.28) state[i] = CellState.Barrier;
    }
    return {
      time: 0,
      state,
      fuel,
      elevation,
      burnLeft: new Uint16Array(n),
      wind: { ...config.wind },
      rngState: seed ^ 0x9e3779b9,
    };
  }

  step(): void {
    const { width, height, cellSize, stepSeconds } = this.config;
    const { state, fuel, elevation, burnLeft, wind } = this.s;
    const ignitions: number[] = [];
    const burnouts: number[] = [];
    // Scale per-step chances so behavior doesn't depend on stepSeconds (reference: 30 s).
    const timeScale = stepSeconds / 30;

    for (const i of this.active) {
      const x = i % width;
      const y = (i - x) / width;
      for (const [dx, dy] of NEIGHBORS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (state[j] !== CellState.Unburned) continue;
        const f = fuel[j]!;
        if (f < TUNING.fuelThreshold) continue;

        const dist = Math.hypot(dx, dy);
        const alignment = (dx * Math.cos(wind.direction) + dy * Math.sin(wind.direction)) / dist;
        const windFactor = Math.exp(TUNING.windStrength * wind.speed * alignment);
        const rise = (elevation[j]! - elevation[i]!) / (dist * cellSize);
        const slope = Math.max(-TUNING.maxSlope, Math.min(TUNING.maxSlope, rise));
        const slopeFactor = Math.exp(TUNING.slopeStrength * slope);
        const chance = Math.min(TUNING.maxSpreadChance, TUNING.baseSpreadChance * f * windFactor * slopeFactor / dist);
        const p = 1 - Math.pow(1 - chance, timeScale);
        if (this.rng() < p) ignitions.push(j);
      }
      burnLeft[i] = burnLeft[i]! - 1;
      if (burnLeft[i]! <= 0) burnouts.push(i);
    }

    for (const i of burnouts) {
      state[i] = CellState.Burned;
      this.active.delete(i);
    }
    for (const j of ignitions) this.igniteIndex(j);
    this.s.time += stepSeconds;
  }

  ignite(x: number, y: number): void {
    const { width, height } = this.config;
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    this.igniteIndex(y * width + x);
  }

  private igniteIndex(i: number): void {
    const { state, fuel, burnLeft } = this.s;
    if (state[i] !== CellState.Unburned) return;
    state[i] = CellState.Burning;
    const steps = (TUNING.minBurnSteps + fuel[i]! * TUNING.burnStepsPerFuel) * (30 / this.config.stepSeconds);
    burnLeft[i] = Math.max(1, Math.round(steps));
    this.active.add(i);
  }

  setWind(wind: Wind): void {
    this.s.wind = { ...wind };
  }

  setBarrier(x: number, y: number): void {
    const { width, height } = this.config;
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (this.s.state[i] === CellState.Unburned) this.s.state[i] = CellState.Barrier;
  }

  snapshot(): SimSnapshot {
    return {
      time: this.s.time,
      width: this.config.width,
      height: this.config.height,
      state: this.s.state,
      fuel: this.s.fuel,
      elevation: this.s.elevation,
      wind: this.s.wind,
    };
  }

  /** Number of cells currently burning. */
  get burningCount(): number {
    return this.active.size;
  }

  clone(): GridFireSim {
    const s = this.s;
    return new GridFireSim(this.config, {
      time: s.time,
      state: s.state.slice(),
      fuel: s.fuel, // fuel is never mutated, so it can be shared
      elevation: s.elevation, // same for elevation
      burnLeft: s.burnLeft.slice(),
      wind: { ...s.wind },
      // Draw a fresh seed so each clone explores its own future.
      rngState: Math.floor(this.rng() * 2 ** 32),
    });
  }
}
