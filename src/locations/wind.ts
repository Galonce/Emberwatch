import type { Wind } from '../sim/types';

/** One wind reading. `fromDeg` is the usual weather convention: where the wind comes FROM, clockwise from north. */
export interface WindRecord {
  /** Seconds after the scenario starts. */
  t: number;
  fromDeg: number;
  /** Meters per second. */
  speed: number;
}

/** Converts a weather-style bearing to the simulation's "blows toward" angle (canvas y grows downward). */
export function windFromBearing(fromDeg: number, speed: number): Wind {
  const toward = ((fromDeg + 180) * Math.PI) / 180;
  return { direction: Math.atan2(-Math.cos(toward), Math.sin(toward)), speed };
}

/** The bearing the wind comes from, 0..360, for display. */
export function bearingOf(wind: Wind): number {
  const toward = (Math.atan2(Math.cos(wind.direction), -Math.sin(wind.direction)) * 180) / Math.PI;
  return (toward + 180 + 360) % 360;
}

/**
 * Wind at a moment, interpolated between readings. Interpolating the vector rather than the
 * angle keeps a shift from 350° to 10° from swinging the long way round.
 */
export function windAt(records: readonly WindRecord[], t: number): Wind {
  if (records.length === 0) return { direction: 0, speed: 0 };
  const next = records.findIndex((r) => r.t > t);
  if (next === 0) return windFromBearing(records[0]!.fromDeg, records[0]!.speed);
  if (next === -1) {
    const last = records[records.length - 1]!;
    return windFromBearing(last.fromDeg, last.speed);
  }
  const a = records[next - 1]!;
  const b = records[next]!;
  const k = (t - a.t) / (b.t - a.t);
  const wa = windFromBearing(a.fromDeg, a.speed);
  const wb = windFromBearing(b.fromDeg, b.speed);
  const x = wa.speed * Math.cos(wa.direction) * (1 - k) + wb.speed * Math.cos(wb.direction) * k;
  const y = wa.speed * Math.sin(wa.direction) * (1 - k) + wb.speed * Math.sin(wb.direction) * k;
  return { direction: Math.atan2(y, x), speed: Math.hypot(x, y) };
}
