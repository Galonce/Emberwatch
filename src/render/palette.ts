/** RGB colors for map rendering. Kept in one place so the visual language stays consistent. */
export type RGB = readonly [number, number, number];

export const COLORS = {
  unknown: [22, 26, 32] as RGB,
  stale: [70, 75, 82] as RGB,
  burning: [255, 110, 30] as RGB,
  burned: [28, 20, 18] as RGB,
  drone: '#7fd4ff',
  droneFootprint: 'rgba(127, 212, 255, 0.7)',
  droneFootprintFill: 'rgba(127, 212, 255, 0.10)',
  droneGrounded: '#5d7380',
  droneLow: '#ffc65c',
  perimeter: '#e879f9',
  heatIntense: 'rgba(220, 30, 45, 0.55)',
  heatScattered: 'rgba(255, 190, 60, 0.45)',
  heatIsolated: '#ff4d5e',
  marker: '#ffffff',
  road: 'rgba(255, 255, 255, 0.45)',
  label: '#f2f5f8',
  labelHalo: 'rgba(10, 13, 17, 0.85)',
};
