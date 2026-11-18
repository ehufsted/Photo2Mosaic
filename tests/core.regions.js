import { section, check, num, makeRGBA, flatRGBA, mkRand } from './runner.js';
import { createMask, inMask, paintStroke, suggestMask, encodeMask, decodeMask, maskShare } from '../src/core/regions.js';
import { pieceGeometry } from '../src/core/units.js';

export function run() {
  section('core.regions', 'The subject region: a mask in image coordinates. Predictions: a painted stroke covers the disc path asked for and erasing removes it; membership survives a crop (cover-fit); the suggestion finds a detailed patch on a flat field; the run-length text round-trips exactly.');

  const img = { width: 400, height: 300 };
  const geo = pieceGeometry(img, { widthMm: 200, heightMm: 0 });
  const m = createMask(img.width, img.height);
  paintStroke(m, geo.imageRect, [50, 75, 150, 75], 10, 1);
  check('a stroke from (50, 75) to (150, 75) mm, radius 10: points on it are in, points 15 mm off are not',
    inMask(m, geo.imageRect, 50, 75) && inMask(m, geo.imageRect, 100, 84) && inMask(m, geo.imageRect, 150, 66) && !inMask(m, geo.imageRect, 100, 90) && !inMask(m, geo.imageRect, 165, 75));
  const share = maskShare(m), want = (100 * 20 + Math.PI * 100) / (200 * 150);
  check('it covers the stroke\'s area (a 100 × 20 mm band with round caps)', Math.abs(share - want) < 0.01, `${num(100 * share, 2)}% of the image, expected ${num(100 * want, 2)}%`);
  paintStroke(m, geo.imageRect, [100, 75], 12, 0);
  check('erasing a disc removes it', !inMask(m, geo.imageRect, 100, 75) && inMask(m, geo.imageRect, 60, 75));
  check('outside the image is never in', !inMask(m, geo.imageRect, -5, 75) && !inMask(m, geo.imageRect, 100, 400));

  // crop: the same mask on a square piece that covers the 4:3 image
  const crop = pieceGeometry(img, { widthMm: 150, heightMm: 150 });
  const cxImage = crop.imageRect.x + crop.imageRect.w * (60 / 200), cyImage = crop.imageRect.y + crop.imageRect.h * 0.5;
  check('membership follows the image through a crop (the same image point is in)', inMask(m, crop.imageRect, cxImage, cyImage));

  // suggestion: a noisy patch on a flat field
  const rand = mkRand(5);
  const patch = makeRGBA(400, 300, (x, y) => (x > 250 && x < 350 && y > 50 && y < 150 ? [rand() * 255, rand() * 255, rand() * 255] : [128, 128, 128]));
  const s = suggestMask(patch, { share: 0.15 });
  const g2 = pieceGeometry(patch, { widthMm: 200 });
  check('suggest: the detailed patch is in, the flat field is not', inMask(s, g2.imageRect, 150, 50) && !inMask(s, g2.imageRect, 40, 120) && !inMask(s, g2.imageRect, 190, 140),
    `${num(100 * maskShare(s), 1)}% suggested`);
  check('suggest on a flat image: nothing', maskShare(suggestMask(flatRGBA(200, 150, [90, 90, 90]))) === 0);
  const big = createMask(4000, 2000);
  check('the mask is at most 1024 px on its longest side', big.w === 1024 && big.h === 512);

  const back = decodeMask(encodeMask(m));
  check('run-length text round-trips exactly', back.w === m.w && back.h === m.h && back.data.every((v, i) => v === m.data[i]), `${encodeMask(m).length} chars for ${m.w} × ${m.h}`);
  let threw = '';
  try { decodeMask('10,10;5,200'); } catch (e) { threw = e.message; }
  check('a malformed mask is refused', /do not fit/.test(threw), threw);
}
