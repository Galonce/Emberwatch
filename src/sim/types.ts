/**
 * The simulation contract.
 *
 * The simulation is GROUND TRUTH. Nothing in the operator interface may read it directly:
 * the UI only sees what sensors report (see src/sensors). Keeping the sim behind this
 * interface also means the CPU grid model can later be swapped for a WebGPU one, or run
 * many times in a Web Worker for the forecast, without touching the rest of the app.
 */

export const enum CellState {
  Unburned = 0,
  Burning = 1,
  Burned = 2,
  /** Non-burnable: water, rock, cleared firebreak. */
  Barrier = 3,
}

export interface Wind {
  /** Direction the wind blows TOWARD, in radians. 0 = east, PI/2 = south (canvas y grows downward). */
  direction: number;
  /** Meters per second. */
  speed: number;
}

export interface SimConfig {
  width: number;
  height: number;
  /** Real-world size of one cell, in meters. */
  cellSize: number;
  /** Simulated seconds per step. */
  stepSeconds: number;
  seed: number;
  wind: Wind;
}

/** Read-only view of the world at one moment. Arrays are indexed y * width + x. */
export interface SimSnapshot {
  readonly time: number;
  readonly width: number;
  readonly height: number;
  readonly state: Readonly<Uint8Array>;
  /** Fuel load per cell, 0..1. */
  readonly fuel: Readonly<Float32Array>;
  /** Elevation per cell, in meters. */
  readonly elevation: Readonly<Float32Array>;
  readonly wind: Readonly<Wind>;
}

export interface FireSimulation {
  readonly config: Readonly<SimConfig>;
  /** Advance the world by one step. */
  step(): void;
  /** Start a fire at a cell. */
  ignite(x: number, y: number): void;
  setWind(wind: Wind): void;
  /** Make a cell non-burnable (for example, a cut firebreak). */
  setBarrier(x: number, y: number): void;
  snapshot(): SimSnapshot;
  /** Deep copy, used by the forecast to run "what if" futures without touching the real world. */
  clone(): FireSimulation;
}
