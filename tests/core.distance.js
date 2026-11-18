import { section, check, num } from './runner.js';
import { shrinkLinear, meanDeltaE, apparentPx, mergeDistance, SCREEN_M, CSS_MM } from '../src/core/distance.js';
import { toEncoded } from '../src/core/color.js';

export function run() {
  section('core.distance', 'The Distance view shrinks the mosaic to the size it subtends from D meters, averaging in linear light. Predictions: a black/white checker averages to linear 0.5 (encoded 188, not 128); a flat image is unchanged; the apparent size scales as 1/D; identical images differ by ΔE 0.');

  const w = 64, h = 64;
  const check8 = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = 4 * (y * w + x), v = (x + y) % 2 ? 255 : 0;
    check8[p] = check8[p + 1] = check8[p + 2] = v; check8[p + 3] = 255;
  }
  const s = shrinkLinear(check8, w, h, 8, 8);
  const want = Math.round(255 * toEncoded(0.5));
  check('a black/white checker averages to linear 0.5 (encoded ' + want + ', not 128)', s.every((v, i) => (i % 4 === 3 ? v === 255 : Math.abs(v - want) <= 1)), `got ${s[0]}`);
  const odd = shrinkLinear(check8, w, h, 7, 5);
  check('a non-integer factor averages exactly too', odd.every((v, i) => i % 4 === 3 || Math.abs(v - want) <= 2), `got ${odd[0]}`);
  const flat = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : 97));
  check('a flat image is unchanged by shrinking', shrinkLinear(flat, w, h, 9, 13).every((v, i) => i % 4 === 3 || v === 97));
  check('identical images: ΔE 0; black against white: 100', meanDeltaE(flat, flat) === 0 &&
    Math.abs(meanDeltaE(new Uint8ClampedArray([0, 0, 0, 255]), new Uint8ClampedArray([255, 255, 255, 255])) - 100) < 0.01);
  check('apparent size: a 600 mm piece from 3 m is 600 × 0.6 / 3 mm on screen', Math.abs(apparentPx(600, 3) * CSS_MM - 600 * SCREEN_M / 3) < 1e-9 &&
    Math.abs(apparentPx(600, 6) - apparentPx(600, 3) / 2) < 1e-9, `${num(apparentPx(600, 3), 1)} CSS px`);
  check('a 12 mm pitch merges into color where it shrinks to one CSS pixel', Math.abs(apparentPx(12, mergeDistance(12)) - 1) < 1e-9, `${num(mergeDistance(12), 1)} m`);
}
