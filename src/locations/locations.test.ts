/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createScenario } from '../scenario';
import { CellState } from '../sim/types';
import { LOCATIONS } from './catalog';
import { decodeLayers, type MapData } from './load';
import { bearingOf, windAt, windFromBearing } from './wind';

describe('wind', () => {
  it('converts weather bearings to the direction the wind blows toward', () => {
    const fromWest = windFromBearing(270, 5);
    expect(Math.cos(fromWest.direction)).toBeCloseTo(1); // toward east, +x
    const fromNorth = windFromBearing(0, 5);
    expect(Math.sin(fromNorth.direction)).toBeCloseTo(1); // toward south, +y
    for (const deg of [10, 90, 200, 350]) expect(bearingOf(windFromBearing(deg, 3))).toBeCloseTo(deg);
  });

  it('interpolates through north and holds the ends', () => {
    const records = [{ t: 0, fromDeg: 350, speed: 4 }, { t: 100, fromDeg: 10, speed: 4 }];
    const mid = windAt(records, 50);
    expect(Math.abs(((bearingOf(mid) + 180) % 360) - 180)).toBeLessThan(0.01);
    expect(mid.speed).toBeCloseTo(4, 0);
    expect(bearingOf(windAt(records, 999))).toBeCloseTo(10);
  });
});

describe.each(LOCATIONS)('$name', (info) => {
  const file = (ext: string) => readFileSync(`public/locations/${info.id}.${ext}`);
  const map = JSON.parse(file('json').toString()) as MapData;
  const bytes = file('bin');
  const layers = decodeLayers(new Uint8Array(bytes).buffer, map.width * map.height);
  const wind = info.wind ?? map.wind!;

  it('has usable terrain and wind', () => {
    expect(wind.length).toBeGreaterThan(0);
    let min = Infinity, max = -Infinity;
    for (const e of layers.elevation) { min = Math.min(min, e); max = Math.max(max, e); }
    expect(max - min).toBeGreaterThan(200);
    expect(min).toBeGreaterThan(-10);
  });

  it('carries a fire that spreads without crossing unburnable ground', () => {
    const { sim } = createScenario(map, layers, windAt(wind, 0), map.ignition);
    const before = sim.snapshot().state.slice();
    for (let i = 0; i < 120; i++) { // one hour
      sim.setWind(windAt(wind, sim.snapshot().time));
      sim.step();
    }
    let reached = 0;
    sim.snapshot().state.forEach((s, i) => {
      if (before[i] === CellState.Barrier) expect(s).toBe(CellState.Barrier);
      else if (s !== CellState.Unburned) reached++;
    });
    expect(reached).toBeGreaterThan(100);
  });
});
