import { CellState, type SimSnapshot } from '../sim/types';
import { Knowledge, type Drone, type Observation } from './types';

/**
 * The operator's picture of the world: built ONLY from drone observations.
 * The UI renders this, never the simulation snapshot.
 */
export class OperatorPicture {
  readonly width: number;
  readonly height: number;
  /** Simulated seconds after which an observation counts as estimated rather than known. */
  staleAfter: number;
  /** Last reported state per cell. Only meaningful where lastSeen >= 0. */
  readonly reportedState: Uint8Array;
  /** Simulated time of the last observation per cell, or -1 if never seen. */
  readonly lastSeen: Float64Array;

  constructor(width: number, height: number, staleAfter = 2 * 60) {
    this.width = width;
    this.height = height;
    this.staleAfter = staleAfter;
    this.reportedState = new Uint8Array(width * height);
    this.lastSeen = new Float64Array(width * height).fill(-1);
  }

  apply(obs: Observation): void {
    if (obs.time < this.lastSeen[obs.index]!) return; // ignore out-of-order reports
    this.reportedState[obs.index] = obs.state;
    this.lastSeen[obs.index] = obs.time;
  }

  knowledgeAt(index: number, now: number): Knowledge {
    const seen = this.lastSeen[index]!;
    if (seen < 0) return Knowledge.Unknown;
    return now - seen <= this.staleAfter ? Knowledge.Known : Knowledge.Estimated;
  }
}

/** Move a drone along its route for dt simulated seconds. */
export function advanceDrone(drone: Drone, dt: number): void {
  let budget = drone.speed * dt;
  while (budget > 0 && drone.route.length > 0) {
    const target = drone.route[drone.routeIndex]!;
    const dx = target.x - drone.x;
    const dy = target.y - drone.y;
    const d = Math.hypot(dx, dy);
    if (d <= budget) {
      drone.x = target.x;
      drone.y = target.y;
      budget -= d;
      drone.routeIndex = (drone.routeIndex + 1) % drone.route.length;
      if (d === 0 && drone.route.length === 1) break;
    } else {
      drone.x += (dx / d) * budget;
      drone.y += (dy / d) * budget;
      budget = 0;
    }
  }
}

/**
 * Everything a drone sees from its current position.
 * Stage 1 sensors are perfect inside the footprint; noise and missed detections come later.
 */
export function observe(drone: Drone, truth: SimSnapshot): Observation[] {
  const out: Observation[] = [];
  const r = drone.sensorRadius;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(drone.x - r));
  const x1 = Math.min(truth.width - 1, Math.ceil(drone.x + r));
  const y0 = Math.max(0, Math.floor(drone.y - r));
  const y1 = Math.min(truth.height - 1, Math.ceil(drone.y + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - drone.x;
      const dy = y + 0.5 - drone.y;
      if (dx * dx + dy * dy > r2) continue;
      const index = y * truth.width + x;
      out.push({ index, state: truth.state[index] as CellState, time: truth.time, droneId: drone.id });
    }
  }
  return out;
}
