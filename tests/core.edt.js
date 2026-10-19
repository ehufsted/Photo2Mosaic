import { check, section, num, mkRand } from './runner.js';
import { edt, dilate, erode, components } from '../src/core/edt.js';

export function run() {
  section('core.edt', 'Exact Euclidean distance to the nearest set pixel, in pixels between centres. Predictions: a single pixel gives the true distance at every angle; brute force agrees on random masks; growing by r and shrinking by r are discs; components count separate blobs.');

  const w = 41, h = 31;
  const one = new Uint8Array(w * h);
  one[15 * w + 20] = 1;
  const d = edt(one, w, h);
  let worst = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) worst = Math.max(worst, Math.abs(d[y * w + x] - Math.hypot(x - 20, y - 15)));
  check('a single pixel: every distance is the true Euclidean one', worst < 1e-4, `worst error ${num(worst, 6)} px`);

  const rand = mkRand(4);
  const m = new Uint8Array(w * h).map(() => (rand() < 0.03 ? 1 : 0));
  const dm = edt(m, w, h);
  let bad = 0;
  for (let i = 0; i < w * h; i += 7) {
    let best = Infinity;
    for (let j = 0; j < w * h; j++) if (m[j]) best = Math.min(best, Math.hypot((i % w) - (j % w), Math.floor(i / w) - Math.floor(j / w)));
    if (Math.abs(best - dm[i]) > 1e-4) bad++;
  }
  check('random mask: matches brute force', bad === 0, `${bad} mismatches`);
  check('an empty mask is far from everything', edt(new Uint8Array(w * h), w, h)[0] > 1e9);

  const g = dilate(one, w, h, 5);
  const area = g.reduce((a, v) => a + v, 0);
  check('growing a pixel by 5 is a disc of about π·25 pixels', Math.abs(area - Math.PI * 25) < 12, `${area} px`);
  check('shrinking that disc by 5 leaves just its centre', erode(g, w, h, 4.99).reduce((a, v) => a + v, 0) === 1);
  const two = Uint8Array.from(g);
  two[2 * w + 2] = 1;
  check('components: the disc and a stray pixel are 2', components(two, w, h).sizes.length === 2);
}
