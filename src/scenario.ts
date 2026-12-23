import { GridFireSim } from './sim/gridSim';
import { terrainFromLandCover } from './sim/fuel';
import { CellState, type SimConfig, type SimSnapshot, type Wind } from './sim/types';
import { OperatorPicture } from './sensors/operatorPicture';
import type { Drone } from './sensors/types';
import type { Layers, MapData } from './locations/load';

const STEP_SECONDS = 30;
const SEED = 20261217;
const DRONE_SPEED_MPS = 15;
const SENSOR_RADIUS_M = 300;

export interface Scenario {
  sim: GridFireSim;
  picture: OperatorPicture;
  drones: Drone[];
}

/** A fresh run at a real location: the fire starts at the burnable cell nearest to `ignition`. */
export function createScenario(map: MapData, layers: Layers, wind: Wind, ignition: { x: number; y: number }, seed = SEED): Scenario {
  const { width, height, cellSize } = map;
  const config: SimConfig = { width, height, cellSize, stepSeconds: STEP_SECONDS, seed, wind };
  const sim = GridFireSim.fromTerrain(config, terrainFromLandCover(layers.cover, layers.burnableShare, layers.elevation));
  const start = findIgnitionCell(sim.snapshot(), ignition.x, ignition.y);
  // Begin with a small established fire (under a hectare). One lone cell on patchy ground often just dies out.
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const i = (start.y + dy) * width + start.x + dx;
    if (sim.snapshot().state[i] === CellState.Unburned) sim.ignite(start.x + dx, start.y + dy);
  }
  return { sim, picture: new OperatorPicture(width, height), drones: createDrones(map, start, wind) };
}

/** Two drones work the reported fire (one around it, one downwind); two patrol the wider area. */
function createDrones(map: MapData, fire: { x: number; y: number }, wind: Wind): Drone[] {
  const { width, height, cellSize } = map;
  const clampX = (x: number) => Math.min(width - 8, Math.max(8, x));
  const clampY = (y: number) => Math.min(height - 8, Math.max(8, y));
  const box = (cx: number, cy: number, rx: number, ry: number) =>
    [[cx - rx, cy - ry], [cx + rx, cy - ry], [cx + rx, cy + ry], [cx - rx, cy + ry]]
      .map(([x, y]) => ({ x: clampX(x!), y: clampY(y!) }));
  const drone = (id: string, route: Drone['route']): Drone => ({
    id, x: route[0]!.x, y: route[0]!.y, route, routeIndex: 0,
    speed: DRONE_SPEED_MPS / cellSize,
    sensorRadius: SENSOR_RADIUS_M / cellSize,
  });
  const ahead = 45;
  return [
    drone('D1', box(fire.x, fire.y, 14, 14)),
    drone('D2', box(fire.x + Math.cos(wind.direction) * ahead, fire.y + Math.sin(wind.direction) * ahead, 24, 20)),
    drone('D3', box(width * 0.27, height * 0.5, width * 0.18, height * 0.3)),
    drone('D4', box(width * 0.73, height * 0.5, width * 0.18, height * 0.3)),
  ];
}

/**
 * Nearest cell to (x, y) with enough vegetation around it to carry a fire. Checking the
 * neighborhood, not just the cell, keeps a start point in a town from landing on a lone garden.
 */
export function findIgnitionCell(snap: SimSnapshot, x: number, y: number, minFuel = 0.45): { x: number; y: number } {
  const { width, height, fuel, state } = snap;
  const meanFuel = (cx: number, cy: number) => {
    let sum = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += fuel[(cy + dy) * width + cx + dx]!;
    return sum / 25;
  };
  for (let r = 0; r < Math.max(width, height); r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = x + dx;
        const cy = y + dy;
        if (cx < 2 || cy < 2 || cx >= width - 2 || cy >= height - 2) continue;
        if (state[cy * width + cx] === CellState.Unburned && meanFuel(cx, cy) >= minFuel) return { x: cx, y: cy };
      }
    }
  }
  return { x, y };
}
