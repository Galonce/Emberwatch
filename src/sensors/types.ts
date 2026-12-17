import type { CellState } from '../sim/types';

/**
 * How much the operator can trust what the map shows for a cell.
 *  - Known: a drone observed it recently.
 *  - Estimated: observed before, but long enough ago that it may have changed.
 *  - Unknown: never observed.
 */
export const enum Knowledge {
  Unknown = 0,
  Estimated = 1,
  Known = 2,
}

export interface Drone {
  id: string;
  /** Position in cell coordinates (fractional). */
  x: number;
  y: number;
  /** Cells per simulated second. */
  speed: number;
  /** Observation footprint radius, in cells. */
  sensorRadius: number;
  /** Patrol route in cell coordinates; the drone loops through it. */
  route: Array<{ x: number; y: number }>;
  routeIndex: number;
}

/** What one drone reported for one cell at one time. */
export interface Observation {
  index: number;
  state: CellState;
  time: number;
  droneId: string;
}
