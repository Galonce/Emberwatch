import { CellState } from './types';
import type { GridTerrain } from './gridSim';

/** ESA WorldCover classes, with the fuel load each one gets in the model (0..1). */
export const LAND_COVER: Readonly<Record<number, { name: string; fuel: number }>> = {
  10: { name: 'Tree cover', fuel: 0.9 },
  20: { name: 'Shrubland', fuel: 0.8 },
  30: { name: 'Grassland', fuel: 0.55 },
  40: { name: 'Cropland', fuel: 0.3 },
  50: { name: 'Built-up', fuel: 0 },
  60: { name: 'Bare or sparse', fuel: 0 },
  70: { name: 'Snow and ice', fuel: 0 },
  80: { name: 'Water', fuel: 0 },
  90: { name: 'Wetland', fuel: 0.2 },
  95: { name: 'Mangroves', fuel: 0.2 },
  100: { name: 'Moss and lichen', fuel: 0.15 },
};

/**
 * Turns mapped land cover into simulation terrain.
 *
 * Fuel is the vegetation type scaled by how much of the cell can burn (0..255), so a road
 * or a few houses thin the fuel out. Cells with nothing to burn are barriers.
 */
export function terrainFromLandCover(cover: Uint8Array, burnableShare: Uint8Array, elevation: Float32Array): GridTerrain {
  const n = cover.length;
  const fuel = new Float32Array(n);
  const state = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    fuel[i] = (LAND_COVER[cover[i]!]?.fuel ?? 0) * (burnableShare[i]! / 255);
    if (fuel[i] === 0) state[i] = CellState.Barrier;
  }
  return { fuel, elevation, state };
}
