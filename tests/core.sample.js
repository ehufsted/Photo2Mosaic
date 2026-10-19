import { section, check, num, flatRGBA, makeRGBA } from './runner.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry, toMm, fromMm } from '../src/core/units.js';
import { rect, regular } from '../src/core/geom.js';
import { toLinear } from '../src/core/color.js';

export function run() {
  section('core.sample', 'The image\'s mean over a cell, in linear light. Predictions: a flat image gives its own color over any cell; a cell straddling a black/white split by half reads linear 0.5 (not encoded 0.5); a fixed height crops the image to cover the piece, never stretches it.');

  const geo = pieceGeometry({ width: 100, height: 50 }, { widthMm: 200, heightMm: 0 });
  check('auto height follows the aspect: 200 × 100 mm', geo.W === 200 && geo.H === 100 && geo.imageRect.x === 0 && geo.imageRect.w === 200);
  const crop = pieceGeometry({ width: 200, height: 100 }, { widthMm: 100, heightMm: 100 });
  check('fixed square height on a 2:1 image covers it: 200 mm wide, 50 mm cut each side', Math.abs(crop.imageRect.w - 200) < 1e-9 &&
    Math.abs(crop.imageRect.x + 50) < 1e-9 && crop.imageRect.y === 0, JSON.stringify(crop.imageRect));
  check('inches convert both ways', toMm(2, 'in') === 50.8 && fromMm(50.8, 'in') === 2 && toMm(5, 'mm') === 5);

  const flat = flatRGBA(64, 48, [200, 100, 50]);
  const S = makeSampler(flat, pieceGeometry(flat, { widthMm: 160 }), 8);
  const want = [200, 100, 50].map((v) => toLinear(v / 255));
  let worst = 0;
  for (const P of [rect(10, 10, 30, 30), regular(80, 60, 7, 6, 0.3), [5, 5, 20, 5, 12, 18]]) {
    const m = S.mean(P);
    worst = Math.max(worst, ...m.map((v, i) => Math.abs(v - want[i])));
  }
  check('flat image: every cell\'s mean is the image color', worst < 1e-6, `worst ${num(worst, 8)}`);

  const split = makeRGBA(200, 100, (x) => (x < 100 ? [0, 0, 0] : [255, 255, 255]));
  const Sp = makeSampler(split, pieceGeometry(split, { widthMm: 200 }), 10);
  const m = Sp.mean(rect(90, 40, 110, 60));
  check('a cell half on black, half on white reads linear 0.5', Math.abs(m[0] - 0.5) < 0.02, num(m[0], 4));
  const tiny = Sp.mean(rect(150.01, 50.01, 150.02, 50.02));
  check('a cell too small for a pixel centre is read at its centroid', Math.abs(tiny[0] - 1) < 1e-6, num(tiny[0], 4));

  // a big photo is binned, not decoded whole: same mean as a small one of the same picture
  const bigFlat = flatRGBA(3000, 2000, [30, 160, 220]);
  const Sb = makeSampler(bigFlat, pieceGeometry(bigFlat, { widthMm: 300 }), 20);
  const mb = Sb.mean(rect(100, 50, 140, 90));
  const wb = [30, 160, 220].map((v) => toLinear(v / 255));
  check('a 6-megapixel image is binned to the work raster with the right mean', mb.every((v, i) => Math.abs(v - wb[i]) < 1e-5) && Sb.w < 3000,
    `work raster ${Sb.w} × ${Sb.h}`);
}
