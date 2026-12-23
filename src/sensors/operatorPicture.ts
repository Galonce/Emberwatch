import { Knowledge, type Observation } from './types';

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
