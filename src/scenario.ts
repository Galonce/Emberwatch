import { GridFireSim } from './sim/gridSim';
import { terrainFromLandCover } from './sim/fuel';
import { CellState, type SimConfig, type SimSnapshot, type Wind } from './sim/types';
import { OperatorPicture } from './sensors/operatorPicture';
import { Drone } from './sensors/drone';
import { Fleet } from './sensors/fleet';
import { PerimeterDesk } from './sensors/perimeter';
import type { Point } from './sensors/types';
import { createRng } from './util/rng';
import type { Layers, MapData } from './locations/load';

const STEP_SECONDS = 30;
const SEED = 20261217;

export interface Scenario {
  sim: GridFireSim;
  picture: OperatorPicture;
  fleet: Fleet;
  /** Turns drone reports into approved perimeters on a schedule. */
  desk: PerimeterDesk;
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
  return { sim, picture: new OperatorPicture(width, height), fleet: createFleet(map, layers.elevation, start, wind, seed), desk: new PerimeterDesk('D3 crew') };
}

/**
 * One UAS team, launching from a spot upwind of the reported start (the safe side), flying four
 * drones with different jobs. Batteries are staggered, as a real team would, so the drones
 * don't all fly home at once.
 */
function createFleet(map: MapData, elevation: Float32Array, fire: Point, wind: Wind, seed: number): Fleet {
  const { width, height, cellSize } = map;
  const terrain = { width, height, cellSize, elevation };
  const rng = createRng(seed ^ 0xd20e);
  const clampX = (x: number) => Math.min(width - 6, Math.max(6, x));
  const clampY = (y: number) => Math.min(height - 6, Math.max(6, y));
  const at = (dist: number, angle: number): Point => ({
    x: clampX(fire.x + Math.cos(angle) * dist), y: clampY(fire.y + Math.sin(angle) * dist),
  });
  const cells = (m: number) => m / cellSize;
  const home = at(cells(1500), wind.direction + Math.PI);
  const downwind = at(cells(1800), wind.direction);
  const box = (c: Point, rx: number, ry: number): Point[] => [
    { x: clampX(c.x - rx), y: clampY(c.y - ry) }, { x: clampX(c.x + rx), y: clampY(c.y + ry) },
  ];
  const drones = [
    // Watches the fire itself, orbiting with the camera turned inward.
    new Drone('D1', { kind: 'orbit', center: { ...fire }, radius: cells(450), clockwise: true, followFire: true },
      home, 150, 1.0, terrain, rng),
    // Searches ahead of the fire for spot fires and the head's progress.
    new Drone('D2', { kind: 'scout', waypoints: box(downwind, cells(1500), cells(1200)) }, home, 180, 0.8, terrain, rng),
    // Flies mapping lanes over the fire area, camera straight down.
    new Drone('D3', {
      kind: 'survey',
      from: { x: clampX(fire.x - cells(900)), y: clampY(fire.y - cells(700)) },
      to: { x: clampX(fire.x + cells(900)), y: clampY(fire.y + cells(700)) },
      spacing: cells(160),
    }, home, 300, 0.6, terrain, rng),
    // Checks the wider area: the flanks and anything the others aren't covering.
    new Drone('D4', { kind: 'scout', waypoints: box({ x: width / 2, y: height / 2 }, width * 0.45, height * 0.45) },
      home, 200, 0.4, terrain, rng),
  ];
  return new Fleet(drones, fire, seed);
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
