// Courses as level lines of the distance from a set of guide pixels: shared by
// Andamento (guides = outlines; courses at ½, 1½, 2½ ... pitches) and Flow lines'
// compact courses (guides = chosen flow lines; courses at 1, 2, 3 ... pitches,
// the guides themselves being course 0).
//
// The distance is exact (core/edt.js), in mm, then lightly blurred (a quarter
// pitch) so courses round inside corners instead of kinking where the
// distances from two guides meet. Level lines come from marching squares
// (core/contour.js) and are simplified at 0.3 px.

import { edt } from './edt.js';
import { traceLoops, simplifyLoop } from './contour.js';
import { blurGaussian } from '../shim/image.js';

/**
 * @param {Uint8Array} mask  guide pixels on a w × h raster at k px per mm
 * @param {number} P  pitch, mm
 * @returns {{field: {w, h, data}, maxD: number, any: boolean,
 *            levels: (d: number) => number[][],   flat [x, y, ...] loops in mm at distance d
 *            dirAt: (x, y) => number}}             the level lines' tangent angle there
 */
export function distanceLevels(mask, w, h, k, P) {
  let any = false;
  for (const v of mask) if (v) { any = true; break; }
  const d = edt(mask, w, h);
  const raw = { w, h, data: new Float32Array(w * h) };
  for (let i = 0; i < w * h; i++) raw.data[i] = any ? d[i] / k : 1e6;
  const field = any ? blurGaussian(raw, Math.max(3, Math.round(0.75 * P * k)), Math.max(0.5, 0.25 * P * k)) : raw;
  let maxD = 0;
  for (const v of field.data) if (v < 1e5 && v > maxD) maxD = v;
  const levels = (level) => traceLoops(field.data, w, h, level).map((loop) => {
    const q = simplifyLoop(loop.xs, loop.ys, 0.3);
    const pts = [];
    for (let i = 0; i < q.xs.length; i++) pts.push(q.xs[i] / k, q.ys[i] / k);
    return pts;
  });
  const dirAt = (x, y) => {
    const px = Math.min(w - 2, Math.max(1, Math.round(x * k))), py = Math.min(h - 2, Math.max(1, Math.round(y * k)));
    const i = py * w + px;
    const gx = field.data[i + 1] - field.data[i - 1], gy = field.data[i + w] - field.data[i - w];
    return gx || gy ? Math.atan2(gy, gx) + Math.PI / 2 : 0;
  };
  return { field, maxD, any, levels, dirAt };
}
