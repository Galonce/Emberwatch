import { describe, expect, it } from 'vitest';
import { OperatorPicture } from './operatorPicture';
import { Knowledge } from './types';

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
});
