/**
 * UTM (WGS84) to latitude/longitude, using Krüger's series as given by Karney (2011).
 * Accurate to well under a millimeter inside a zone, which is far finer than a 30 m cell.
 */
const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const N = F / (2 - F);
const N2 = N * N, N3 = N2 * N;
const A_RECT = (A / (1 + N)) * (1 + N2 / 4 + (N2 * N2) / 64);
const BETA = [
  N / 2 - (2 / 3) * N2 + (37 / 96) * N3,
  N2 / 48 + N3 / 15,
  (17 / 480) * N3,
];
const DELTA = [
  2 * N - (2 / 3) * N2 - 2 * N3,
  (7 / 3) * N2 - (8 / 5) * N3,
  (56 / 15) * N3,
];

export interface UtmZone {
  /** EPSG code: 326xx is zone xx north, 327xx is zone xx south. */
  epsg: number;
}

export function zoneOf(epsg: number): { zone: number; south: boolean } {
  if (epsg >= 32601 && epsg <= 32660) return { zone: epsg - 32600, south: false };
  if (epsg >= 32701 && epsg <= 32760) return { zone: epsg - 32700, south: true };
  throw new Error(`Not a WGS84 UTM zone: EPSG:${epsg}`);
}

/** Easting and northing in meters to degrees. */
export function utmToLatLon(epsg: number, easting: number, northing: number): { lat: number; lon: number } {
  const { zone, south } = zoneOf(epsg);
  const xi = (northing - (south ? 10_000_000 : 0)) / (K0 * A_RECT);
  const eta = (easting - 500_000) / (K0 * A_RECT);
  let xi1 = xi, eta1 = eta;
  for (let j = 1; j <= 3; j++) {
    const b = BETA[j - 1]!;
    xi1 -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += DELTA[j - 1]! * Math.sin(2 * j * chi);
  const lon0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const lambda = lon0 + Math.atan(Math.sinh(eta1) / Math.cos(xi1));
  return { lat: (phi * 180) / Math.PI, lon: (lambda * 180) / Math.PI };
}
