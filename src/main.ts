import './style.css';
import { Knowledge } from './sensors/types';
import { CellState, type Wind } from './sim/types';
import { LAND_COVER } from './sim/fuel';
import { MapRenderer, type LayerToggles, type ViewMode } from './render/mapRenderer';
import type { PerimeterProduct } from './sensors/perimeter';
import { createRng } from './util/rng';
import { attachMapGestures } from './ui/mapGestures';
import { SharePopup } from './ui/sharePopup';
import { cellToLatLon } from './locations/geo';
import { LOCATIONS } from './locations/catalog';
import { loadLocation, type LoadedLocation } from './locations/load';
import { bearingOf, windAt, windFromBearing } from './locations/wind';
import { createScenario, type Scenario } from './scenario';

/** Sim seconds per real second. 1× is real time; the default is slow enough to follow drones and reports. */
const SPEEDS = [1, 5, 10, 30, 60, 120, 240];
const DEFAULT_SPEED = 10;

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const canvas = el<HTMLCanvasElement>('map');
const placeSelect = el<HTMLSelectElement>('place');
const windMode = el<HTMLSelectElement>('wind-mode');
const windSpeed = el<HTMLInputElement>('wind-speed');
const windFrom = el<HTMLInputElement>('wind-from');
const igniteButton = el<HTMLButtonElement>('ignite');

interface Session extends Scenario {
  location: LoadedLocation;
  renderer: MapRenderer;
  ignition: { x: number; y: number };
}

let session: Session | null = null;
/** Counts location changes, so a slow download can't replace a newer choice. */
let loadId = 0;
let mode: ViewMode = 'operator';
const layers: LayerToggles = { live: true, perimeter: true };
const deskRng = createRng(7);
let paused = false;
let placingFire = false;
let speedIndex = SPEEDS.indexOf(DEFAULT_SPEED);
let hovered: number | null = null;
/** Simulated seconds not yet consumed by a sim step. */
let pending = 0;
let last = performance.now();

function currentWind(location: LoadedLocation, time: number): Wind {
  return windMode.value === 'manual'
    ? windFromBearing(windFrom.valueAsNumber, windSpeed.valueAsNumber)
    : windAt(location.wind, time);
}

function start(location: LoadedLocation, renderer: MapRenderer, ignition: { x: number; y: number }): void {
  session = {
    location, renderer, ignition,
    ...createScenario(location.map, location, currentWind(location, 0), ignition),
  };
  pending = 0;
}

async function openLocation(id: string): Promise<void> {
  const info = LOCATIONS.find((l) => l.id === id) ?? LOCATIONS[0]!;
  const request = ++loadId;
  sharePopup.close();
  placeSelect.value = info.id;
  setPlacing(false);
  el('status').textContent = `Loading ${info.name}…`;
  el('status').hidden = false;
  try {
    const location = await loadLocation(info);
    if (request !== loadId) return;
    hovered = null;
    start(location, new MapRenderer(canvas, location.basemap, location.map), location.map.ignition);
    history.replaceState(null, '', `#${info.id}`);
    el('event').textContent = info.event;
    el('note').textContent = info.note;
    el('status').hidden = true;
  } catch (error) {
    if (request !== loadId) return;
    console.error(error);
    el('status').textContent = `Could not load ${info.name}. Check your connection and choose it again.`;
    // Keep the selector honest about which map is still on screen.
    placeSelect.value = session?.location.info.id ?? '';
  }
}

function tick(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (session) {
    if (!paused) advance(session, realDt * SPEEDS[speedIndex]!);
    session.renderer.draw(mode, session.sim.snapshot(), session.picture, session.fleet.drones, layers, session.desk.latest, (p, now, short) => perimeterLabel(session!, p, now, short));
    updateHud(session);
  }
  requestAnimationFrame(tick);
}

function advance({ sim, fleet, picture, location, desk }: Session, simDt: number): void {
  pending += simDt;
  // Drones fly continuously; the fire advances in fixed steps.
  const wind = currentWind(location, sim.snapshot().time);
  fleet.update(simDt, sim.snapshot(), sim.config.cellSize, wind, picture);
  while (pending >= sim.config.stepSeconds) {
    sim.setWind(currentWind(location, sim.snapshot().time));
    sim.step();
    pending -= sim.config.stepSeconds;
  }
  desk.update(sim.snapshot().time, picture, deskRng);
}

function perimeterLabel({ location }: Session, p: PerimeterProduct, now: number, short: boolean): string {
  if (short) return `Perimeter · ${minutesAgo(now - p.dataAsOf)}`;
  return `Approved perimeter · data ${formatClock(location.info.startLocal, p.dataAsOf)} · ${minutesAgo(now - p.dataAsOf)}`;
}

function minutesAgo(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return m < 1 ? 'just now' : `${m} min old`;
}

/** Site wall-clock time, hours and minutes only. */
function formatClock(startLocal: string, seconds: number): string {
  const date = new Date(Date.parse(`${startLocal}:00Z`) + seconds * 1000);
  return date.toLocaleString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
}

function updateHud({ sim, picture, location }: Session): void {
  const truth = sim.snapshot();
  const n = truth.width * truth.height;
  let known = 0, estimated = 0, reportedBurning = 0;
  for (let i = 0; i < n; i++) {
    const k = picture.knowledgeAt(i, truth.time);
    if (k === Knowledge.Unknown) continue;
    if (k === Knowledge.Known) known++;
    else estimated++;
    if (picture.reportedState[i] === CellState.Burning) reportedBurning++;
  }
  const pct = (v: number) => `${Math.round((v / n) * 100)}%`;
  el('hud-time').textContent = formatTime(truth.time);
  el('hud-local').textContent = formatLocal(location.info.startLocal, truth.time);
  el('hud-speed').textContent = paused ? 'Paused' : `${SPEEDS[speedIndex]}×`;

  const wind = currentWind(location, truth.time);
  const from = bearingOf(wind);
  el('hud-wind').textContent = wind.speed < 0.3 ? 'Calm' : `${wind.speed.toFixed(1)} m/s from ${compass(from)}`;
  el('wind-arrow').style.transform = `rotate(${from + 180}deg)`;
  el('wind-arrow').style.opacity = wind.speed < 0.3 ? '0.2' : '1';
  const manual = windMode.value === 'manual';
  el('wind-manual').hidden = !manual;
  el('wind-source').textContent = manual ? 'Set by hand' : location.info.windSource;

  el('hud-known').textContent = pct(known);
  el('hud-estimated').textContent = pct(estimated);
  el('hud-unknown').textContent = pct(n - known - estimated);
  const cells = mode === 'truth' ? sim.burningCount : reportedBurning;
  const hectares = Math.round((cells * sim.config.cellSize ** 2) / 10_000);
  el('hud-fire').textContent = mode === 'truth'
    ? `${hectares} ha burning (truth)`
    : `${hectares} ha reported burning`;
  el('mode-banner').hidden = mode !== 'truth';
  updateReports(session!, truth.time);
  updateControls();
  positionShare();

  el('probe').textContent = hovered === null
    ? (matchMedia('(hover: none)').matches
      ? 'Tap the map to read the ground. Press and hold to share a spot.'
      : 'Point at the map to read the ground. Right-click to share a spot.')
    : describeCell(hovered, session!);
}

function updateReports({ fleet, desk, location, sim }: Session, now: number): void {
  const heat = fleet.lastHeat;
  el('hud-live').textContent = !layers.live ? 'Hidden' : heat
    ? `Last hot spot ${secondsAgo(now - heat.time)}, ${heat.droneId}`
    : 'No heat reported yet';
  const p = desk.latest;
  const expected = desk.expectedAt;
  el('hud-perimeter').textContent = !layers.perimeter ? 'Hidden' : p
    ? `Data from ${formatClock(location.info.startLocal, p.dataAsOf)} (${minutesAgo(now - p.dataAsOf)}), ${Math.round((p.cells * sim.config.cellSize ** 2) / 10_000)} ha`
    : 'None yet';
  el('hud-perimeter-next').textContent = expected === null
    ? ''
    : `Next one in processing, due around ${formatClock(location.info.startLocal, expected)}`;
  el('hud-perimeter-by').textContent = p ? `Approved by ${p.approvedBy}, published ${minutesAgo(now - p.publishedAt).replace(' old', ' ago')}` : '';
}

function secondsAgo(s: number): string {
  return s < 60 ? 'under a minute ago' : `${Math.floor(s / 60)} min ago`;
}

/** Terrain comes from the base map, which any operator would have. Fire status comes only from drone reports. */
function describeCell(i: number, { location, picture, sim }: Session): string {
  const { width, cellSize } = location.map;
  const e = location.elevation;
  const x = i % width;
  const left = e[x > 0 ? i - 1 : i]!;
  const right = e[x < width - 1 ? i + 1 : i]!;
  const up = e[i >= width ? i - width : i]!;
  const down = e[i + width < e.length ? i + width : i]!;
  const slope = Math.round((Math.atan(Math.hypot(right - left, down - up) / (2 * cellSize)) * 180) / Math.PI);
  const ground = `${LAND_COVER[location.cover[i]!]?.name ?? 'Unmapped'}, ${e[i]} m, ${slope}° slope.`;
  const seen = picture.lastSeen[i]!;
  if (seen < 0) return `${ground} Never seen by a drone.`;
  const age = Math.floor((sim.snapshot().time - seen) / 60);
  const states = ['no fire', 'burning', 'burned', 'nothing to burn'];
  return `${ground} Reported ${states[picture.reportedState[i]!]}, ${age < 1 ? 'just now' : `${age} min ago`}.`;
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = Math.floor(seconds % 60);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `T+${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/** Wall-clock time at the site. UTC is used only to keep the viewer's own time zone out of it. */
function formatLocal(startLocal: string, seconds: number): string {
  const date = new Date(Date.parse(`${startLocal}:00Z`) + seconds * 1000);
  return date.toLocaleString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function compass(deg: number): string {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8]!;
}

function setPlacing(on: boolean): void {
  placingFire = on;
  canvas.classList.toggle('placing', on);
  igniteButton.textContent = on ? 'Tap the map…' : 'Move the fire';
}

for (const l of LOCATIONS) placeSelect.add(new Option(l.name, l.id));
placeSelect.addEventListener('change', () => void openLocation(placeSelect.value));
igniteButton.addEventListener('click', () => setPlacing(!placingFire));
el('restart').addEventListener('click', () => {
  if (session) start(session.location, session.renderer, session.ignition);
});
const showWindInputs = () => {
  el('wind-speed-value').textContent = `${windSpeed.value} m/s`;
  el('wind-from-value').textContent = `${windFrom.value}° (${compass(windFrom.valueAsNumber)})`;
};
windSpeed.addEventListener('input', showWindInputs);
windFrom.addEventListener('input', showWindInputs);
windMode.addEventListener('change', () => {
  // Start manual control from the wind that is blowing now, so switching changes nothing by itself.
  if (windMode.value !== 'manual' || !session) return;
  const wind = windAt(session.location.wind, session.sim.snapshot().time);
  windSpeed.value = String(wind.speed);
  windFrom.value = String(Math.round(bearingOf(wind)));
  showWindInputs();
});

const sharePopup = new SharePopup(el('map-wrap'), () => {
  if (session) session.renderer.marker = null;
});

/** Opens the share pop-up for the exact point under (clientX, clientY). */
function openShare(clientX: number, clientY: number): void {
  if (!session) return;
  const point = session.renderer.pointAtClient(clientX, clientY);
  if (!point) return;
  const cell = { x: Math.floor(point.x), y: Math.floor(point.y) };
  const index = cell.y * session.location.map.width + cell.x;
  session.renderer.marker = point;
  sharePopup.show({
    cell: point,
    ...cellToLatLon(session.location.map, point.x, point.y),
    place: session.location.info.name,
    detail: describeCell(index, session),
  });
  positionShare();
}

function positionShare(): void {
  const spot = sharePopup.open;
  if (!spot || !session) return;
  sharePopup.place(session.renderer.cssOf(spot.cell.x, spot.cell.y), { width: canvas.clientWidth, height: canvas.clientHeight });
}

attachMapGestures(canvas, () => session?.renderer ?? null, {
  onLongPress: openShare,
  onHover(x, y) {
    const cell = session?.renderer.cellAtClient(x, y);
    hovered = cell && session ? cell.y * session.location.map.width + cell.x : null;
  },
  onLeave() { hovered = null; },
  onTap(x, y) {
    if (!session) return;
    // A tap elsewhere on the map closes the pop-up first.
    if (sharePopup.open) return sharePopup.close();
    const cell = session.renderer.cellAtClient(x, y);
    if (!cell) return;
    if (placingFire) {
      start(session.location, session.renderer, cell);
      setPlacing(false);
      return;
    }
    // On touch there is no hover, so a tap reads the ground under the finger, and stays.
    hovered = cell.y * session.location.map.width + cell.x;
  },
});

/** On-screen controls: the same actions as the keyboard shortcuts, for touch screens. */
const actions: Record<string, () => void> = {
  pause: () => { paused = !paused; },
  slower: () => { speedIndex = Math.max(0, speedIndex - 1); },
  faster: () => { speedIndex = Math.min(SPEEDS.length - 1, speedIndex + 1); },
  live: () => { layers.live = !layers.live; },
  perimeter: () => { layers.perimeter = !layers.perimeter; },
  truth: () => { mode = mode === 'operator' ? 'truth' : 'operator'; },
  'zoom-in': () => zoomCenter(1.6),
  'zoom-out': () => zoomCenter(1 / 1.6),
  'reset-view': () => session?.renderer.resetView(),
};
function zoomCenter(factor: number): void {
  const box = canvas.getBoundingClientRect();
  session?.renderer.zoomAt(box.left + box.width / 2, box.top + box.height / 2, factor);
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action]')) {
  button.addEventListener('click', () => {
    actions[button.dataset.action!]?.();
    button.blur();
  });
}

function updateControls(): void {
  const set = (action: string, pressed: boolean) =>
    document.querySelector(`[data-action="${action}"]`)?.setAttribute('aria-pressed', String(pressed));
  set('pause', paused);
  set('live', layers.live);
  set('perimeter', layers.perimeter);
  set('truth', mode === 'truth');
  el('ctl-pause-label').textContent = paused ? 'Play' : 'Pause';
  el('ctl-speed').textContent = `${SPEEDS[speedIndex]}×`;
  el('reset-view-btn').hidden = !session?.renderer.zoomed;
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return setPlacing(false);
  // Leave keys alone while a form control has focus: Space and letters mean something there.
  if (e.target instanceof HTMLElement && e.target.closest('select, input, button')) return;
  if (e.key === ' ') {
    paused = !paused;
    e.preventDefault();
  } else if (e.key === 'l' || e.key === 'L') {
    layers.live = !layers.live;
  } else if (e.key === 'p' || e.key === 'P') {
    layers.perimeter = !layers.perimeter;
  } else if (e.key === 't' || e.key === 'T') {
    mode = mode === 'operator' ? 'truth' : 'operator';
  } else if (e.key === '+' || e.key === '=') {
    speedIndex = Math.min(SPEEDS.length - 1, speedIndex + 1);
  } else if (e.key === '-') {
    speedIndex = Math.max(0, speedIndex - 1);
  } else if (e.key === '0') {
    session?.renderer.resetView();
  }
});
// Hand the keyboard back to the map after a choice, so the shortcuts keep working.
for (const control of [placeSelect, windMode, windSpeed, windFrom]) control.addEventListener('change', () => control.blur());
for (const button of [igniteButton, el('restart')]) button.addEventListener('click', () => button.blur());

void openLocation(location.hash.slice(1));
requestAnimationFrame(tick);
