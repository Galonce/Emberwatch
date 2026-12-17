import { createRng } from './rng';

/** Smooth value noise in [0, 1], summed over a few octaves. Used for fuel and terrain maps. */
export function valueNoise(width: number, height: number, seed: number, octaves = 4, baseScale = 16): Float32Array {
  const out = new Float32Array(width * height);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const scale = Math.max(2, baseScale / 2 ** o);
    const gw = Math.ceil(width / scale) + 2;
    const gh = Math.ceil(height / scale) + 2;
    const rng = createRng(seed + o * 7919);
    const grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = rng();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const gx = x / scale;
        const gy = y / scale;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const tx = smooth(gx - x0);
        const ty = smooth(gy - y0);
        const v00 = grid[y0 * gw + x0]!;
        const v10 = grid[y0 * gw + x0 + 1]!;
        const v01 = grid[(y0 + 1) * gw + x0]!;
        const v11 = grid[(y0 + 1) * gw + x0 + 1]!;
        const v = lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
        out[y * width + x]! += v * amplitude;
      }
    }
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
