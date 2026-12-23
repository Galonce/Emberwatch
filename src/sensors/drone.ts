import type { Wind } from '../sim/types';
import { gaussian, type Rng } from '../util/rng';
import { groundAt, type CameraPose, type Terrain } from './camera';
import type { DronePhase, Point, Task } from './types';

const DEG = Math.PI / 180;

/** Flight numbers for a small multirotor of the kind fire agencies fly (DJI M30T class). */
export const AIRFRAME = {
  cruise: 12, // m/s
  maxTurnRate: 30 * DEG, // rad/s
  accel: 2.5, // m/s^2
  climbTime: 6, // s to close most of an altitude gap
  endurance: 38 * 60, // s of flight per battery
  swapTime: 4 * 60, // s on the ground to land, swap batteries and relaunch
  reserve: 3 * 60, // s of extra flight kept back when deciding to return
};

/** What a drone knows about the fire, from the operator picture only. */
export interface ReportedFire {
  center: Point;
  /** Cells from the center that cover most reported fire. */
  radius: number;
}

export interface FlightContext {
  terrain: Terrain;
  wind: Wind;
  rng: Rng;
  reportedFire: ReportedFire | null;
  /** Scores a candidate scouting point: higher means "worth a look" (old or missing information). */
  staleness: (p: Point) => number;
}

/**
 * One drone and its crew. The crew flies the task by hand: headings wander, speed varies,
 * wind pushes the aircraft off line, altitude lags behind the terrain, and the crew stops to
 * look when something interesting shows up. Batteries run out, and the drone flies home to swap.
 */
export class Drone {
  readonly id: string;
  task: Task;
  readonly home: Point;
  /** Meters above ground the crew aims to hold on this task. */
  agl: number;
  x: number;
  y: number;
  /** Meters above sea level. */
  z = 0;
  /** Direction of travel, radians. */
  heading = 0;
  /** Ground speed, m/s. */
  speed = 0;
  /** Camera direction and angle below the horizon, radians. */
  yaw = 0;
  pitch = 30 * DEG;
  /** Seconds of flight left on the current battery. */
  battery: number;
  phase: DronePhase = 'launching';
  /** Recent positions, oldest first, for drawing the track. */
  readonly trail: Point[] = [];
  /** Last ground footprint, for drawing. Empty while the camera isn't working. */
  footprint: Point[] = [];

  private swapLeft = 0;
  private wobble = 0;
  private pace = 0;
  private trailClock = 0;
  private panClock: number;
  private lane = 0;
  private waypoint: Point | null = null;
  private inspect: { target: Point; left: number } | null = null;
  private inspectCooldown = 0;

  constructor(id: string, task: Task, home: Point, agl: number, batteryShare: number, terrain: Terrain, rng: Rng) {
    this.id = id;
    this.task = task;
    this.home = { ...home };
    this.agl = agl;
    this.x = home.x;
    this.y = home.y;
    this.z = groundAt(terrain, home.x, home.y);
    this.battery = AIRFRAME.endurance * batteryShare;
    this.panClock = rng() * 100;
  }

  get flying(): boolean {
    return this.phase !== 'swapping';
  }

  /** The camera is only useful once the drone is up and on station or on its way. */
  get cameraOn(): boolean {
    return this.phase === 'onTask' || this.phase === 'returning';
  }

  get batteryShare(): number {
    return Math.max(0, this.battery / AIRFRAME.endurance);
  }

  pose(): CameraPose {
    return { x: this.x, y: this.y, z: this.z, yaw: this.yaw, pitch: this.pitch };
  }

  /** Ask the crew to stop and look at a point for a while. Ignored if they looked recently. */
  requestInspect(target: Point, rng: Rng): void {
    if (this.inspect || this.inspectCooldown > 0 || this.phase !== 'onTask' || this.task.kind === 'orbit') return;
    this.inspect = { target: { ...target }, left: 30 + rng() * 60 };
  }

  update(dt: number, ctx: FlightContext): void {
    let left = dt;
    while (left > 0) {
      const h = Math.min(1, left);
      this.substep(h, ctx);
      left -= h;
    }
  }

  private substep(dt: number, ctx: FlightContext): void {
    const { terrain, rng } = ctx;
    const cs = terrain.cellSize;
    const ground = groundAt(terrain, this.x, this.y);

    if (this.phase === 'swapping') {
      this.swapLeft -= dt;
      this.speed = 0;
      this.z = ground;
      this.footprint = [];
      if (this.swapLeft <= 0) {
        this.battery = AIRFRAME.endurance;
        this.phase = 'launching';
      }
      return;
    }

    this.battery -= dt;
    this.inspectCooldown = Math.max(0, this.inspectCooldown - dt);
    this.panClock += dt;

    if (this.phase === 'launching') {
      this.climb(ground, dt);
      this.yaw = this.heading;
      if (this.z - ground > this.agl * 0.8) this.phase = 'onTask';
      return;
    }

    if (this.phase === 'onTask') {
      const homeDist = Math.hypot(this.home.x - this.x, this.home.y - this.y) * cs;
      if (this.battery < homeDist / AIRFRAME.cruise + AIRFRAME.reserve) {
        this.phase = 'returning';
        this.inspect = null;
      }
    }

    let target: Point;
    let targetSpeed = AIRFRAME.cruise;
    if (this.phase === 'returning') {
      target = this.home;
      this.yaw = this.heading;
      this.pitch = 25 * DEG;
      if (Math.hypot(this.home.x - this.x, this.home.y - this.y) < 1) {
        this.phase = 'swapping';
        this.swapLeft = AIRFRAME.swapTime;
        this.x = this.home.x;
        this.y = this.home.y;
        this.trail.length = 0;
        return;
      }
    } else if (this.inspect) {
      // Hover and point the camera at what caught the crew's eye.
      target = { x: this.x, y: this.y };
      targetSpeed = 0;
      this.aimAt(this.inspect.target, terrain, dt);
      this.inspect.left -= dt;
      if (this.inspect.left <= 0) {
        this.inspect = null;
        this.inspectCooldown = 5 * 60;
      }
    } else {
      target = this.flyTask(ctx, dt);
    }

    // Steering: the crew points at the target, but not precisely, and turns at a limited rate.
    this.wobble += (-this.wobble / 20) * dt + 0.05 * Math.sqrt(dt) * gaussian(rng);
    this.pace += (-this.pace / 30) * dt + 0.04 * Math.sqrt(dt) * gaussian(rng);
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const dist = Math.hypot(dx, dy) * cs;
    if (dist > 1) {
      const want = Math.atan2(dy, dx) + this.wobble;
      const turn = wrapAngle(want - this.heading);
      const maxTurn = AIRFRAME.maxTurnRate * dt;
      this.heading = wrapAngle(this.heading + Math.max(-maxTurn, Math.min(maxTurn, turn)));
      // Slow down for sharp turns and near the target.
      targetSpeed *= Math.min(1, dist / 60) * (0.6 + 0.4 * Math.cos(Math.min(Math.PI / 2, Math.abs(turn))));
    } else {
      targetSpeed = 0;
    }
    targetSpeed *= 1 + this.pace;
    const dv = targetSpeed - this.speed;
    this.speed += Math.sign(dv) * Math.min(Math.abs(dv), AIRFRAME.accel * dt);

    // Wind drift: the autopilot holds position in a hover, but in forward flight the crew only
    // partly corrects for crosswind, so tracks bend downwind.
    const drift = this.speed > 1 ? 0.25 : 0.05;
    const vx = Math.cos(this.heading) * this.speed + Math.cos(ctx.wind.direction) * ctx.wind.speed * drift;
    const vy = Math.sin(this.heading) * this.speed + Math.sin(ctx.wind.direction) * ctx.wind.speed * drift;
    this.x = clamp(this.x + (vx * dt) / cs, 0.5, terrain.width - 0.5);
    this.y = clamp(this.y + (vy * dt) / cs, 0.5, terrain.height - 0.5);
    this.climb(groundAt(terrain, this.x, this.y), dt);

    this.trailClock += dt;
    if (this.trailClock >= 4) {
      this.trailClock = 0;
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > 150) this.trail.shift();
    }
  }

  /** Altitude follows the terrain with a lag, and never closer than 30 m to the ground. */
  private climb(ground: number, dt: number): void {
    const want = ground + this.agl;
    this.z += (want - this.z) * Math.min(1, dt / AIRFRAME.climbTime);
    this.z = Math.max(this.z, ground + 30);
  }

  private aimAt(p: Point, terrain: Terrain, dt: number): void {
    const wantYaw = Math.atan2(p.y - this.y, p.x - this.x);
    // Gimbal moves fast but not instantly.
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(wantYaw - this.yaw), -60 * DEG * dt, 60 * DEG * dt));
    const horiz = Math.max(1, Math.hypot(p.x - this.x, p.y - this.y) * terrain.cellSize);
    const wantPitch = clamp(Math.atan2(this.z - groundAt(terrain, p.x, p.y), horiz), 10 * DEG, 90 * DEG);
    this.pitch += clamp(wantPitch - this.pitch, -30 * DEG * dt, 30 * DEG * dt);
  }

  private flyTask(ctx: FlightContext, dt: number): Point {
    const { terrain } = ctx;
    const task = this.task;
    switch (task.kind) {
      case 'orbit': {
        if (task.followFire && ctx.reportedFire) {
          // The crew widens and re-centers the orbit as the reported fire grows, gradually.
          const f = ctx.reportedFire;
          const k = Math.min(1, dt / 60);
          task.center.x += (f.center.x - task.center.x) * k;
          task.center.y += (f.center.y - task.center.y) * k;
          task.radius += (Math.max(12, f.radius + 8) - task.radius) * k;
        }
        const angle = Math.atan2(this.y - task.center.y, this.x - task.center.x);
        const ahead = angle + (task.clockwise ? 1 : -1) * 0.35;
        // Camera turned inward toward the fire, tilted to look just past its center.
        this.aimAt(task.center, terrain, dt);
        return { x: task.center.x + Math.cos(ahead) * task.radius, y: task.center.y + Math.sin(ahead) * task.radius };
      }
      case 'survey': {
        const lanes = Math.max(1, Math.floor(Math.abs(task.to.y - task.from.y) / task.spacing) + 1);
        const laneY = task.from.y + Math.sign(task.to.y - task.from.y) * (this.lane % lanes) * task.spacing;
        // Even lanes run one way, odd lanes the other (a lawnmower pattern).
        const endX = this.lane % 2 === 0 ? task.to.x : task.from.x;
        const target = { x: endX, y: laneY };
        if (Math.hypot(target.x - this.x, target.y - this.y) < 1.5) this.lane = (this.lane + 1) % (lanes * 2);
        this.yaw = this.heading;
        this.pitch += clamp(85 * DEG - this.pitch, -30 * DEG * dt, 30 * DEG * dt);
        return target;
      }
      case 'scout': {
        if (!this.waypoint || Math.hypot(this.waypoint.x - this.x, this.waypoint.y - this.y) < 2) {
          this.waypoint = this.pickScoutPoint(task.waypoints, ctx);
        }
        // Camera forward and oblique, panned side to side as the crew searches.
        this.yaw = wrapAngle(this.heading + Math.sin(this.panClock * 0.12) * 0.6);
        this.pitch += clamp(28 * DEG - this.pitch, -30 * DEG * dt, 30 * DEG * dt);
        return this.waypoint;
      }
    }
  }

  /**
   * Scouting crews don't fly fixed loops: they go where the picture is oldest. Of a few random
   * spots in the assigned area (the polygon of `area`), pick the one most worth a look,
   * with a mild preference for nearby spots.
   */
  private pickScoutPoint(area: Point[], ctx: FlightContext): Point {
    let best: Point | null = null;
    let bestScore = -Infinity;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of area) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    for (let i = 0; i < 8; i++) {
      const p = { x: x0 + ctx.rng() * (x1 - x0), y: y0 + ctx.rng() * (y1 - y0) };
      const far = Math.hypot(p.x - this.x, p.y - this.y) / Math.max(1, x1 - x0 + y1 - y0);
      const score = ctx.staleness(p) - far * 0.5 + ctx.rng() * 0.1;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best!;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

