import type { MapData } from './load';
import { utmToLatLon } from './utm';

/** Latitude and longitude of a point given in (fractional) map cells. */
export function cellToLatLon(map: MapData, x: number, y: number): { lat: number; lon: number } {
  const { epsg, left, top } = map.grid;
  return utmToLatLon(epsg, left + x * map.cellSize, top - y * map.cellSize);
}

/** "32.73290, 35.02216": the form most map apps accept when pasted. Five decimals is about 1 m. */
export function formatLatLon({ lat, lon }: { lat: number; lon: number }): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** "32.73290° N, 35.02216° E", for reading. */
export function describeLatLon({ lat, lon }: { lat: number; lon: number }): string {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;
}

/** A Google Maps link that drops a pin at the point (Maps URLs, api=1). */
export function googleMapsUrl({ lat, lon }: { lat: number; lon: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
}
