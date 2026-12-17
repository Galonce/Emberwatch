import { CellState, type SimConfig, type SimSnapshot } from './sim/types';
import type { Drone } from './sensors/types';

/** The default Stage 1 scenario: a 4.8 x 3 km area, one ignition, three patrolling drones. */
export const SCENARIO_CONFIG: SimConfig = {
  width: 160,
  height: 100,
  cellSize: 30,
  stepSeconds: 30,
  seed: 20261217,
  wind: { direction: Math.PI * 0.15, speed: 6 },
};

export const IGNITION = { x: 48, y: 46 };

/** Drone speed: 15 m/s converted to cells per second. */
const SPEED = 15 / SCENARIO_CONFIG.cellSize;

export function createDrones(): Drone[] {
  const loop = (pts: Array<[number, number]>) => pts.map(([x, y]) => ({ x, y }));
  return [
    {
      id: 'D1', x: 40, y: 40, speed: SPEED, sensorRadius: 7, routeIndex: 0,
      route: loop([[40, 40], [70, 34], [80, 58], [50, 62]]),
    },
    {
      id: 'D2', x: 90, y: 30, speed: SPEED, sensorRadius: 7, routeIndex: 0,
      route: loop([[90, 30], [130, 22], [140, 55], [100, 60]]),
    },
    {
      id: 'D3', x: 20, y: 80, speed: SPEED, sensorRadius: 7, routeIndex: 0,
      route: loop([[20, 80], [70, 88], [120, 82], [70, 72]]),
    },
  ];
}

/** Nearest cell to (x, y) that can actually carry fire, so the scenario never starts on a lake. */
export function findIgnitionCell(snap: SimSnapshot, x: number, y: number, minFuel = 0.5): { x: number; y: number } {
  for (let r = 0; r < Math.max(snap.width, snap.height); r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = x + dx;
        const cy = y + dy;
        if (cx < 0 || cy < 0 || cx >= snap.width || cy >= snap.height) continue;
        const i = cy * snap.width + cx;
        if (snap.state[i] === CellState.Unburned && snap.fuel[i]! >= minFuel) return { x: cx, y: cy };
      }
    }
  }
  return { x, y };
}
