import { CellState, type SimSnapshot, type Wind } from '../sim/types';
import { createRng, type Rng } from '../util/rng';
import { capture, THERMAL_CAMERA, type Terrain } from './camera';
import type { Drone, ReportedFire } from './drone';
import type { OperatorPicture } from './operatorPicture';
import { Knowledge, type Observation, type Point } from './types';

/** Seconds between processed camera frames, per drone. */
const FRAME_INTERVAL = 2;
/** How often the crews re-read the picture to decide where the fire is. */
const REPLAN_INTERVAL = 30;
/** Seconds from camera frame to the operator's screen: video downlink, georeferencing, network. */
const LINK_DELAY = { min: 4, max: 15 };

/**
 * Runs the drones and turns what their cameras see into reports on the operator picture.
 *
 * This is the only place that touches both the simulation (through the cameras, which is what
 * sensing is) and the picture. Crew decisions, such as where to orbit or where to scout next,
 * read only the picture, never the simulation.
 */
export class Fleet {
  readonly drones: Drone[];
  private readonly rng: Rng;
  private frameClock: number[];
  private replanClock = 0;
  private reportedFire: ReportedFire | null;
  /** Frames captured but not yet delivered, oldest first. */
  private inFlight: Array<{ deliverAt: number; observations: Observation[]; drone: Drone }> = [];
  /** Time and drone of the newest delivered hot-spot report. */
  lastHeat: { time: number; droneId: string } | null = null;

  constructor(drones: Drone[], initialFire: Point, seed: number) {
    this.drones = drones;
    this.rng = createRng(seed ^ 0x5eed);
    // Stagger frames so drones don't all report on the same tick.
    this.frameClock = drones.map((_, i) => (i * FRAME_INTERVAL) / Math.max(1, drones.length));
    this.reportedFire = { center: { ...initialFire }, radius: 6 };
  }

  update(dt: number, truth: SimSnapshot, cellSize: number, wind: Wind, picture: OperatorPicture): void {
    const terrain: Terrain = { width: truth.width, height: truth.height, cellSize, elevation: truth.elevation };
    this.replanClock -= dt;
    if (this.replanClock <= 0) {
      this.replanClock = REPLAN_INTERVAL;
      this.reportedFire = locateReportedFire(picture, truth.time) ?? this.reportedFire;
    }
    const staleness = (p: Point) => stalenessAround(picture, p, truth.time);
    const ctx = { terrain, wind, rng: this.rng, reportedFire: this.reportedFire, staleness };

    // Fly in short slices so a long frame at high sim speed still yields a camera frame every
    // FRAME_INTERVAL seconds along the track, not one at the end.
    for (let t = 0; t < dt; t += FRAME_INTERVAL) {
      const h = Math.min(FRAME_INTERVAL, dt - t);
      this.drones.forEach((drone, i) => {
        drone.update(h, ctx);
        this.frameClock[i]! -= h;
        if (this.frameClock[i]! > 0) return;
        this.frameClock[i] = FRAME_INTERVAL;
        if (!drone.cameraOn) {
          drone.footprint = [];
          return;
        }
        const pass = capture(drone.pose(), THERMAL_CAMERA, truth, cellSize, drone.id, this.rng);
        drone.footprint = pass.polygon;
        const delay = LINK_DELAY.min + this.rng() * (LINK_DELAY.max - LINK_DELAY.min);
        this.inFlight.push({ deliverAt: truth.time + t + h + delay, observations: pass.observations, drone });
      });
    }
    this.deliver(truth.time + dt, truth.width, picture);
  }

  /** Hand frames to the picture once their link delay has passed. */
  private deliver(now: number, width: number, picture: OperatorPicture): void {
    this.inFlight.sort((a, b) => a.deliverAt - b.deliverAt);
    while (this.inFlight[0] && this.inFlight[0].deliverAt <= now) {
      const { observations, drone } = this.inFlight.shift()!;
      let newHeat: Point | null = null;
      for (const o of observations) {
        if (o.state === CellState.Burning) {
          if (picture.reportedState[o.index] !== CellState.Burning) {
            newHeat ??= { x: (o.index % width) + 0.5, y: Math.floor(o.index / width) + 0.5 };
          }
          if (!this.lastHeat || o.time >= this.lastHeat.time) this.lastHeat = { time: o.time, droneId: o.droneId };
        }
        picture.apply(o);
      }
      // A crew that spots heat nobody has reported often stops to take a closer look.
      if (newHeat && this.rng() < 0.3) drone.requestInspect(newHeat, this.rng);
    }
  }
}

/** Center and extent of the fire as the picture reports it, ignoring the farthest tenth of reports. */
export function locateReportedFire(picture: OperatorPicture, now: number): ReportedFire | null {
  const { width, reportedState } = picture;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < reportedState.length; i++) {
    const s = reportedState[i];
    if (s !== CellState.Burning && s !== CellState.Burned) continue;
    if (picture.knowledgeAt(i, now) === Knowledge.Unknown) continue;
    xs.push((i % width) + 0.5);
    ys.push(Math.floor(i / width) + 0.5);
  }
  if (xs.length === 0) return null;
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
  const d = xs.map((x, i) => Math.hypot(x - cx, ys[i]! - cy)).sort((a, b) => a - b);
  return { center: { x: cx, y: cy }, radius: d[Math.floor(d.length * 0.9)] ?? 0 };
}

/** 0..1: how much of a small patch is unknown or stale. */
function stalenessAround(picture: OperatorPicture, p: Point, now: number): number {
  const { width, height } = picture;
  let score = 0, n = 0;
  for (let dy = -6; dy <= 6; dy += 3) {
    for (let dx = -6; dx <= 6; dx += 3) {
      const x = Math.round(p.x + dx), y = Math.round(p.y + dy);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const k = picture.knowledgeAt(y * width + x, now);
      score += k === Knowledge.Unknown ? 1 : k === Knowledge.Estimated ? 0.7 : 0;
      n++;
    }
  }
  return n ? score / n : 0;
}
