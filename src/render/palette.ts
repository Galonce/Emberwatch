/** RGB colors for map rendering. Kept in one place so the visual language stays consistent. */
export type RGB = readonly [number, number, number];

export const COLORS = {
  unknown: [22, 26, 32] as RGB,
  lowFuel: [138, 128, 96] as RGB,
  highFuel: [52, 92, 54] as RGB,
  barrier: [58, 86, 112] as RGB,
  burning: [255, 110, 30] as RGB,
  burned: [48, 40, 38] as RGB,
  drone: '#7fd4ff',
  droneFootprint: 'rgba(127, 212, 255, 0.35)',
};
