import type { LocationInfo } from './catalog';
import type { WindRecord } from './wind';

export interface MapData {
  width: number;
  height: number;
  cellSize: number;
  /** UTM origin of the grid: cell (x, y) has its corner at (left + x * cellSize, top - y * cellSize). */
  grid: { epsg: number; left: number; top: number };
  ignition: { x: number; y: number };
  roads: Array<{ rank: number; points: Array<[number, number]> }>;
  places: Array<{ name: string; x: number; y: number }>;
  wind: WindRecord[] | null;
}

export interface Layers {
  /** Meters. */
  elevation: Float32Array;
  /** ESA WorldCover class per cell. */
  cover: Uint8Array;
  /** Share of the cell that can burn, 0..255. */
  burnableShare: Uint8Array;
}

export interface LoadedLocation extends Layers {
  info: LocationInfo;
  map: MapData;
  wind: readonly WindRecord[];
  basemap: ImageBitmap;
}

/** Unpacks the .bin layout written by scripts/build_locations.py: int16 LE elevation, class, burnable share. */
export function decodeLayers(buffer: ArrayBuffer, cells: number): Layers {
  if (buffer.byteLength !== cells * 4) throw new Error(`Map layers have ${buffer.byteLength} bytes, expected ${cells * 4}`);
  const view = new DataView(buffer);
  const elevation = new Float32Array(cells);
  for (let i = 0; i < cells; i++) elevation[i] = view.getInt16(i * 2, true);
  return {
    elevation,
    cover: new Uint8Array(buffer, cells * 2, cells),
    burnableShare: new Uint8Array(buffer, cells * 3, cells),
  };
}

export async function loadLocation(info: LocationInfo): Promise<LoadedLocation> {
  const get = async (ext: string) => {
    const res = await fetch(`${import.meta.env.BASE_URL}locations/${info.id}.${ext}`);
    if (!res.ok) throw new Error(`Could not load ${info.id}.${ext} (${res.status})`);
    return res;
  };
  const [map, bin, basemap] = await Promise.all([
    get('json').then((r) => r.json() as Promise<MapData>),
    get('bin').then((r) => r.arrayBuffer()),
    get('jpg').then((r) => r.blob()).then((b) => createImageBitmap(b)),
  ]);
  const wind = info.wind ?? map.wind;
  if (!wind || wind.length === 0) throw new Error(`No wind data for ${info.id}`);
  return { info, map, wind, basemap, ...decodeLayers(bin, map.width * map.height) };
}
