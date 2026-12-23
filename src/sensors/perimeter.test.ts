import { describe, expect, it } from 'vitest';
import { buildPerimeter, Heat, MAPPING, PerimeterDesk } from './perimeter';
import { OperatorPicture } from './operatorPicture';
import { CellState } from '../sim/types';
import { createRng } from '../util/rng';

const W = 40, H = 40;

function pictureWithFire(time: number): OperatorPicture {
  const p = new OperatorPicture(W, H);
  for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) {
    p.apply({ index: y * W + x, state: x < 16 ? CellState.Burned : CellState.Burning, time, droneId: 'D1' });
  }
  p.apply({ index: 30 * W + 30, state: CellState.Burning, time, droneId: 'D2' }); // a lone spot fire
  return p;
}

describe('buildPerimeter', () => {
  it('outlines reported fire and classes heat by density', () => {
    const prod = buildPerimeter(pictureWithFire(100), 200, 1200, 'D3 crew', 1)!;
    expect(prod.inside[15 * W + 15]).toBe(1);
    expect(prod.inside[5 * W + 5]).toBe(0);
    expect(prod.heat[15 * W + 18]).toBe(Heat.Intense);
    expect(prod.heat[30 * W + 30]).toBe(Heat.Isolated);
    expect(prod.heat[15 * W + 12]).toBe(Heat.None); // burned, not hot
  });

  it('ignores reports older than the mapping window', () => {
    expect(buildPerimeter(pictureWithFire(0), MAPPING.window + 10, 0, 'D3 crew', 1)).toBeNull();
  });
});

describe('PerimeterDesk', () => {
  it('publishes a product only after processing, describing the earlier pass', () => {
    const desk = new PerimeterDesk('D3 crew', 600);
    const picture = pictureWithFire(550);
    const rng = createRng(1);
    desk.update(600, picture, rng);
    expect(desk.latest).toBeNull();
    expect(desk.expectedAt).toBeGreaterThanOrEqual(600 + MAPPING.minDelay);
    desk.update(600 + MAPPING.maxDelay, picture, rng);
    expect(desk.latest?.dataAsOf).toBe(600);
  });
});
