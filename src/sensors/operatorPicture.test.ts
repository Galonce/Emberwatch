import { describe, expect, it } from 'vitest';
import { advanceDrone, observe, OperatorPicture } from './operatorPicture';
import { Knowledge, type Drone } from './types';
import { GridFireSim } from '../sim/gridSim';

describe('OperatorPicture', () => {
  it('moves cells from unknown to known to estimated', () => {
    const p = new OperatorPicture(10, 10, 300);
    expect(p.knowledgeAt(5, 0)).toBe(Knowledge.Unknown);
    p.apply({ index: 5, state: 1, time: 100, droneId: 'D1' });
    expect(p.knowledgeAt(5, 200)).toBe(Knowledge.Known);
    expect(p.knowledgeAt(5, 401)).toBe(Knowledge.Estimated);
  });

  it('ignores out-of-order reports', () => {
    const p = new OperatorPicture(10, 10);
    p.apply({ index: 0, state: 2, time: 200, droneId: 'D1' });
    p.apply({ index: 0, state: 1, time: 100, droneId: 'D2' });
    expect(p.reportedState[0]).toBe(2);
  });

  it('only observes cells inside the drone footprint', () => {
    const sim = new GridFireSim({ width: 40, height: 40, cellSize: 30, stepSeconds: 30, seed: 1, wind: { direction: 0, speed: 0 } });
    const drone: Drone = { id: 'D1', x: 20, y: 20, speed: 1, sensorRadius: 3, route: [{ x: 20, y: 20 }], routeIndex: 0 };
    const obs = observe(drone, sim.snapshot());
    expect(obs.length).toBeGreaterThan(20);
    expect(obs.length).toBeLessThan(40);
    for (const o of obs) {
      const x = o.index % 40, y = Math.floor(o.index / 40);
      expect(Math.hypot(x + 0.5 - 20, y + 0.5 - 20)).toBeLessThanOrEqual(3);
    }
  });

  it('drones loop through their route', () => {
    const d: Drone = { id: 'D1', x: 0, y: 0, speed: 1, sensorRadius: 1, routeIndex: 0, route: [{ x: 0, y: 0 }, { x: 10, y: 0 }] };
    advanceDrone(d, 15);
    expect(d.x).toBeCloseTo(5);
    expect(d.routeIndex).toBe(0);
  });
});
