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

/** What one drone reported for one cell at one time. */
export interface Observation {
  index: number;
  state: CellState;
  time: number;
  droneId: string;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * What a drone crew has been asked to do. The crew flies it by hand, imperfectly.
 *  - orbit: circle an area with the camera turned inward and tilted down (the usual way to watch a fire).
 *  - survey: fly parallel lines over an area with the camera near straight down (for mapping).
 *  - scout: fly between waypoints with the camera forward and oblique, panning side to side.
 */
export type Task =
  | { kind: 'orbit'; center: Point; radius: number; clockwise: boolean; followFire: boolean }
  | { kind: 'survey'; from: Point; to: Point; spacing: number }
  | { kind: 'scout'; waypoints: Point[] };

export type DronePhase = 'onTask' | 'returning' | 'swapping' | 'launching';
