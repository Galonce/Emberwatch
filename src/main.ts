import './style.css';
import { GridFireSim } from './sim/gridSim';
import { advanceDrone, observe, OperatorPicture } from './sensors/operatorPicture';
import { Knowledge } from './sensors/types';
import { CellState } from './sim/types';
import { MapRenderer, type ViewMode } from './render/mapRenderer';
import { createDrones, findIgnitionCell, IGNITION, SCENARIO_CONFIG } from './scenario';

const CELL_PX = 6;
const SPEEDS = [15, 30, 60, 120, 240];

const sim = new GridFireSim(SCENARIO_CONFIG);
const ignition = findIgnitionCell(sim.snapshot(), IGNITION.x, IGNITION.y);
sim.ignite(ignition.x, ignition.y);
const picture = new OperatorPicture(SCENARIO_CONFIG.width, SCENARIO_CONFIG.height);
const drones = createDrones();

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
canvas.width = SCENARIO_CONFIG.width * CELL_PX;
canvas.height = SCENARIO_CONFIG.height * CELL_PX;
const renderer = new MapRenderer(canvas, SCENARIO_CONFIG.width, SCENARIO_CONFIG.height, sim.snapshot());

const hud = {
  time: document.querySelector<HTMLElement>('#hud-time')!,
  wind: document.querySelector<HTMLElement>('#hud-wind')!,
  speed: document.querySelector<HTMLElement>('#hud-speed')!,
  known: document.querySelector<HTMLElement>('#hud-known')!,
  estimated: document.querySelector<HTMLElement>('#hud-estimated')!,
  unknown: document.querySelector<HTMLElement>('#hud-unknown')!,
  fire: document.querySelector<HTMLElement>('#hud-fire')!,
  mode: document.querySelector<HTMLElement>('#mode-banner')!,
};

let mode: ViewMode = 'operator';
let paused = false;
let speedIndex = 2;
/** Simulated seconds not yet consumed by a sim step. */
let pending = 0;
let last = performance.now();

function tick(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!paused) {
    const simDt = realDt * SPEEDS[speedIndex]!;
    pending += simDt;
    // Drones move continuously; the fire advances in fixed steps.
    for (const d of drones) advanceDrone(d, simDt);
    while (pending >= SCENARIO_CONFIG.stepSeconds) {
      sim.step();
      pending -= SCENARIO_CONFIG.stepSeconds;
    }
    const truth = sim.snapshot();
    for (const d of drones) for (const o of observe(d, truth)) picture.apply(o);
  }
  const truth = sim.snapshot();
  renderer.draw(mode, truth, picture, drones);
  updateHud();
  requestAnimationFrame(tick);
}

function updateHud(): void {
  const truth = sim.snapshot();
  const n = truth.width * truth.height;
  let known = 0, estimated = 0, unknown = 0, reportedBurning = 0;
  for (let i = 0; i < n; i++) {
    const k = picture.knowledgeAt(i, truth.time);
    if (k === Knowledge.Known) known++;
    else if (k === Knowledge.Estimated) estimated++;
    else unknown++;
    if (k !== Knowledge.Unknown && picture.reportedState[i] === CellState.Burning) reportedBurning++;
  }
  const pct = (v: number) => `${Math.round((v / n) * 100)}%`;
  hud.time.textContent = formatTime(truth.time);
  const deg = Math.round(((truth.wind.direction * 180) / Math.PI + 360) % 360);
  hud.wind.textContent = `${truth.wind.speed.toFixed(0)} m/s toward ${compass(deg)}`;
  hud.speed.textContent = paused ? 'Paused' : `${SPEEDS[speedIndex]}×`;
  hud.known.textContent = pct(known);
  hud.estimated.textContent = pct(estimated);
  hud.unknown.textContent = pct(unknown);
  hud.fire.textContent = mode === 'truth'
    ? `${sim.burningCount} cells burning (truth)`
    : `${reportedBurning} cells reported burning`;
  hud.mode.hidden = mode !== 'truth';
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `T+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function compass(deg: number): string {
  // Canvas y points down, so 90° is south.
  const names = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
  return names[Math.round(deg / 45) % 8]!;
}

window.addEventListener('keydown', (e) => {
  if (e.key === ' ') {
    paused = !paused;
    e.preventDefault();
  } else if (e.key === 't' || e.key === 'T') {
    mode = mode === 'operator' ? 'truth' : 'operator';
  } else if (e.key === '+' || e.key === '=') {
    speedIndex = Math.min(SPEEDS.length - 1, speedIndex + 1);
  } else if (e.key === '-') {
    speedIndex = Math.max(0, speedIndex - 1);
  }
});

requestAnimationFrame(tick);
