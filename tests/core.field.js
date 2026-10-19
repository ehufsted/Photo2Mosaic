import { check, section, num } from './runner.js';
import { structureTensorField, meanOrientation } from '../src/core/field.js';
import { makeImage } from '../src/shim/image.js';

/** The angle between two orientations (mod π), in degrees, 0..90. */
const orientDiff = (a, b) => {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
};

export function run() {
  section('core.field', 'The structure tensor gives each pixel the direction the image runs (the edge tangent, mod π) and how sure it is. Predictions: on vertical stripes the tangent is vertical and coherence is near 1; on rings the tangent goes round the centre; orientations near 0 and near π average to 0, not π/2.');

  const w = 64, h = 64;
  const stripes = makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) stripes.data[y * w + x] = 0.5 + 0.5 * Math.sin(x / 2);
  const f = structureTensorField(stripes, 1, 3);
  const c = 32 * w + 32;
  check('vertical stripes: the tangent is vertical', orientDiff(f.theta[c], Math.PI / 2) < 2, `${num((f.theta[c] * 180) / Math.PI, 1)}°`);
  check('and coherence is near 1', f.coherence[c] > 0.95, num(f.coherence[c], 3));

  const rings = makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rings.data[y * w + x] = 0.5 + 0.5 * Math.sin(Math.hypot(x - 32, y - 32) / 1.5);
  const g = structureTensorField(rings, 1, 2);
  let worst = 0;
  for (const [x, y] of [[50, 32], [32, 50], [14, 32], [45, 45], [20, 44], [40, 19], [23, 50], [51, 39]]) {
    const tangent = Math.atan2(y - 32, x - 32) + Math.PI / 2;
    worst = Math.max(worst, orientDiff(g.theta[y * w + x], tangent));
  }
  check('rings: the tangent goes round the centre', worst < 5, `worst ${num(worst, 1)}°`);

  check('mean of orientations near 0 and near π is 0, not π/2', orientDiff(meanOrientation([0.05, Math.PI - 0.05]), 0) < 1e-9);
}
