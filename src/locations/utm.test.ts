import { describe, expect, it } from 'vitest';
import { utmToLatLon } from './utm';

// Reference values from PROJ (pyproj), for cell centers of the three maps.
const CASES: Array<[string, number, number, number, number, number, number, number]> = [
  // name, epsg, left, top, cellX, cellY, lon, lat
  ['carmel corner', 32636, 684670, 3626500, 0.5, 0.5, 34.9715537, 32.7607586],
  ['carmel middle', 32636, 684670, 3626500, 160.5, 100.5, 35.0221562, 32.7328967],
  ['jerusalem far corner', 32636, 691670, 3521480, 319.5, 199.5, 35.1248908, 31.7572596],
  ['concow off-center', 32610, 625080, 4409110, 17.2, 151.9, -121.5333166, 39.7816618],
  ['concow middle', 32610, 625080, 4409110, 160.5, 100.5, -121.482825, 39.7949053],
];

describe('utmToLatLon', () => {
  for (const [name, epsg, left, top, x, y, lon, lat] of CASES) {
    it(`matches PROJ at ${name}`, () => {
      const p = utmToLatLon(epsg, left + x * 30, top - y * 30);
      // 1e-6 degrees is about 10 cm.
      expect(Math.abs(p.lon - lon)).toBeLessThan(1e-6);
      expect(Math.abs(p.lat - lat)).toBeLessThan(1e-6);
    });
  }
});
